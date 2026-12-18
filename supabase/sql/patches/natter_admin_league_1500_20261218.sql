-- League / admin Natter posts: 1500 characters, same as an admin posting as their club.
-- Club posts stay at 1000.
-- Discord gets the full league post, instead of the first 900 characters.
-- Safe re-run. Open fresh from disk.
-- Must be run in the Supabase SQL editor. A commit alone does not apply it.
-- Run after natter_admin_gap_posts_20261218.sql if that patch is not already applied.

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

  IF to_regprocedure('public.natter_admin_post_window()') IS NULL THEN
    RAISE EXCEPTION 'Run supabase/sql/patches/natter_admin_gap_posts_20261218.sql first';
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
  IF char_length(v_body) > 1500 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'too_long', 'max_chars', 1500);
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
      coalesce(v_month_label, initcap(v_month)) || E'\n\n' || v_body,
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

SELECT
  position('char_length(v_body) > 1500' IN pg_get_functiondef('public.natter_admin_create_league_post(text,text,text)'::regprocedure)) > 0 AS league_cap_1500,
  position('left(v_body, 900)' IN pg_get_functiondef('public.natter_admin_create_league_post(text,text,text)'::regprocedure)) = 0 AS discord_full_body;
