-- Natter: GPSL admin can still post as the league between GPSL months.
-- Club posting stays closed until the next month unlocks.
-- A gap post is filed on the month that just locked (March, while April is waiting).
-- Playoffs week uses the same rule and files the post on May.
-- Safe re-run. Open fresh from disk.
-- Must be run in the Supabase SQL editor. A commit alone does not apply it.

CREATE OR REPLACE FUNCTION public.natter_admin_post_window()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_ctx jsonb;
  v_season_id bigint;
  v_month text;
  v_between boolean := false;
BEGIN
  v_ctx := public.natter_active_month_context();
  v_season_id := nullif(v_ctx->>'season_id', '')::bigint;
  v_month := nullif(v_ctx->>'gpsl_month', '');

  IF v_season_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_season');
  END IF;

  IF v_month IS NULL THEN
    SELECT lower(btrim(c.gpsl_month))
    INTO v_month
    FROM public.competition_season_calendar c
    WHERE c.season_id = v_season_id
      AND c.lock_at <= now()
      AND lower(btrim(c.gpsl_month)) IN (
        'june', 'july', 'august', 'september', 'october', 'november', 'december',
        'january', 'february', 'march', 'april', 'may'
      )
    ORDER BY c.lock_at DESC
    LIMIT 1;

    IF v_month IS NULL THEN
      v_month := 'preseason';
    END IF;
    v_between := true;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'season_id', v_season_id,
    'gpsl_month', v_month,
    'month_label', public.competition_gpsl_month_label(v_month),
    'between_months', v_between
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.natter_admin_post_window() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.natter_admin_post_window() TO authenticated;

CREATE OR REPLACE FUNCTION public.natter_get_compose_state()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_club text;
  v_club_name text;
  v_ctx jsonb;
  v_month text;
  v_used int := 0;
  v_limit int := 1;
  v_post jsonb;
  v_admin jsonb;
  v_admin_ok boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_authenticated');
  END IF;

  SELECT c."ShortName", c."Club"
  INTO v_club, v_club_name
  FROM public."Clubs" c
  WHERE c.owner_id = auth.uid()
  LIMIT 1;

  v_ctx := public.natter_active_month_context();
  v_month := nullif(v_ctx->>'gpsl_month', '');
  v_limit := public.natter_post_limit(v_month);
  IF public.is_gpsl_admin() THEN
    v_limit := greatest(v_limit, 2);
    v_admin := public.natter_admin_post_window();
    v_admin_ok := coalesce((v_admin->>'ok')::boolean, false)
      AND nullif(v_admin->>'gpsl_month', '') IS NOT NULL;
  END IF;

  IF v_club IS NOT NULL
    AND coalesce((v_ctx->>'ok')::boolean, false)
    AND v_month IS NOT NULL THEN
    SELECT count(*)::int INTO v_used
    FROM public.natter_posts p
    WHERE p.season_id = (v_ctx->>'season_id')::bigint
      AND p.gpsl_month = v_month
      AND p.club_short_name = v_club;

    SELECT jsonb_build_object(
             'id', p.id,
             'body', p.body,
             'image_path', p.image_path,
             'created_at', p.created_at
           )
    INTO v_post
    FROM public.natter_posts p
    WHERE p.season_id = (v_ctx->>'season_id')::bigint
      AND p.gpsl_month = v_month
      AND p.club_short_name = v_club
    ORDER BY p.created_at DESC
    LIMIT 1;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'club_short_name', v_club,
    'club_name', coalesce(v_club_name, v_club),
    'context', v_ctx,
    'posts_used', v_used,
    'post_limit', v_limit,
    'posts_remaining', greatest(v_limit - v_used, 0),
    'already_posted', v_used >= v_limit,
    'my_post', v_post,
    'max_chars', CASE WHEN public.is_gpsl_admin() THEN 1500 ELSE 1000 END,
    'can_compose', (
      v_club IS NOT NULL
      AND coalesce((v_ctx->>'compose_open')::boolean, false)
      AND v_used < v_limit
    ),
    'admin_can_compose', v_admin_ok,
    'admin_gpsl_month', CASE WHEN v_admin_ok THEN v_admin->>'gpsl_month' ELSE NULL END,
    'admin_month_label', CASE WHEN v_admin_ok THEN v_admin->>'month_label' ELSE NULL END,
    'admin_between_months', CASE WHEN v_admin_ok THEN coalesce((v_admin->>'between_months')::boolean, false) ELSE false END
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.natter_admin_create_league_post(
  p_author_kind text,
  p_body text,
  p_image_path text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_kind text := upper(btrim(coalesce(p_author_kind, '')));
  v_label text;
  v_win jsonb;
  v_month text;
  v_season_id bigint;
  v_body text;
  v_image text;
  v_id bigint;
  v_month_label text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_authenticated');
  END IF;
  IF NOT public.is_gpsl_admin() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'admin_only');
  END IF;

  v_label := public.natter_author_label(v_kind);
  IF v_label IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'bad_author');
  END IF;

  v_win := public.natter_admin_post_window();
  v_month := nullif(v_win->>'gpsl_month', '');
  v_season_id := nullif(v_win->>'season_id', '')::bigint;
  IF NOT coalesce((v_win->>'ok')::boolean, false) OR v_month IS NULL OR v_season_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_active_month');
  END IF;

  v_body := nullif(btrim(coalesce(p_body, '')), '');
  IF v_body IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'empty');
  END IF;
  IF char_length(v_body) > 1000 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'too_long', 'max_chars', 1000);
  END IF;

  v_image := nullif(btrim(coalesce(p_image_path, '')), '');

  INSERT INTO public.natter_posts (
    season_id, gpsl_month, club_short_name, author_kind, owner_id, owner_tag, body, image_path
  )
  VALUES (
    v_season_id, v_month, NULL, v_kind, v_uid, '', v_body, v_image
  )
  RETURNING id INTO v_id;

  BEGIN
    v_month_label := public.competition_gpsl_month_label(v_month);
  EXCEPTION WHEN OTHERS THEN
    v_month_label := initcap(v_month);
  END;

  BEGIN
    PERFORM public.gpsl_discord_feed_enqueue(
      'natter',
      format('📣 NATTER — %s', v_label),
      coalesce(v_month_label, initcap(v_month)) || E'\n\n' || left(v_body, 900),
      5763839,
      'natter:' || v_id::text,
      jsonb_build_object('post_id', v_id, 'author_kind', v_kind, 'image_path', v_image)
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'natter league post % discord enqueue failed: %', v_id, SQLERRM;
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_id,
    'author_kind', v_kind,
    'author_label', v_label,
    'gpsl_month', v_month
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.natter_admin_create_league_post(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.natter_admin_create_league_post(text, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

SELECT public.natter_admin_post_window() AS admin_window;
