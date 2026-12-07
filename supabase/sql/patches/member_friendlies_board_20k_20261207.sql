-- =============================================================================
-- Members Friendlies follow-up (2026-12-07)
-- 1) Season owner board: opening balance map (650m + friendlies gate)
-- 2) Clubs earn ₿20,000 per confirmed friendly vs a clubless member
-- Safe re-run.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.gpsl_friendlies_member_opponent_payout_amount()
RETURNS numeric
LANGUAGE sql
IMMUTABLE
AS $$ SELECT 20000::numeric; $$;

COMMENT ON FUNCTION public.gpsl_friendlies_member_opponent_payout_amount() IS
  'Club gate when the opponent is a clubless GPSL member (incentive).';

-- Club pay vs member — flat ₿20k, still counts against month/season caps
CREATE OR REPLACE FUNCTION public.gpsl_friendlies_pay_club_vs_member(
  p_season_id bigint,
  p_gpsl_month text,
  p_club text,
  p_friendly_id bigint,
  p_scoreline text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_owner uuid;
  v_amount numeric := public.gpsl_friendlies_member_opponent_payout_amount();
  v_month_cap int := public.gpsl_friendlies_month_cap();
  v_season_cap numeric;
  v_month_count int;
  v_season_total numeric;
  v_desc text;
  v_supporter boolean := false;
BEGIN
  v_owner := public.club_owner_id_for_short(p_club);
  IF v_owner IS NOT NULL THEN
    v_supporter := public.owner_is_supporter_active(v_owner);
  END IF;

  v_month_count := public.gpsl_friendlies_month_paid_count(
    p_season_id, p_gpsl_month, p_club
  );
  IF v_month_count >= v_month_cap THEN
    RETURN jsonb_build_object(
      'paid', 0,
      'skipped', format('Month cap reached (%s friendlies)', v_month_cap)
    );
  END IF;

  v_season_cap := CASE
    WHEN v_supporter THEN public.gpsl_friendlies_supporter_season_cap()
    ELSE public.gpsl_friendlies_season_cap()
  END;

  v_season_total := public.gpsl_friendlies_season_paid_total(p_season_id, p_club);
  IF v_season_total + v_amount > v_season_cap THEN
    RETURN jsonb_build_object(
      'paid', 0,
      'skipped', format('Season cap reached (₿%s)', to_char(v_season_cap, 'FM999,999,999'))
    );
  END IF;

  v_desc := format(
    'Friendly gate vs member — %s · %s',
    p_scoreline,
    public.competition_gpsl_month_label(p_gpsl_month)
  );

  PERFORM public.competition_credit_club_balance(p_club, v_amount);

  INSERT INTO public.competition_finance_ledger (
    season_id, club_short_name, entry_type, amount, description, metadata
  )
  VALUES (
    p_season_id,
    p_club,
    'gate_friendlies',
    v_amount,
    v_desc,
    jsonb_build_object(
      'friendly_id', p_friendly_id,
      'gpsl_month', p_gpsl_month,
      'scoreline', p_scoreline,
      'vs_member', true,
      'owner_id', v_owner
    )
  );

  RETURN jsonb_build_object(
    'paid', v_amount,
    'skipped', NULL,
    'vs_member', true
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.gpsl_friendlies_pay_club_vs_member(bigint, text, text, bigint, text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gpsl_friendlies_pay_club_vs_member(bigint, text, text, bigint, text)
  TO service_role, authenticated;

-- Point member ingest club-side pay at the ₿20k helper
CREATE OR REPLACE FUNCTION public.gpsl_friendlies_ingest_member_post(
  p_discord_message_id text,
  p_discord_user_id text,
  p_posted_at timestamptz,
  p_content text,
  p_club_short text,
  p_club_score int,
  p_member_owner_id uuid,
  p_member_tag text,
  p_member_score int,
  p_club_on_left boolean,
  p_reporter_kind text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_msg_id text := nullif(btrim(coalesce(p_discord_message_id, '')), '');
  v_club text := upper(nullif(btrim(coalesce(p_club_short, '')), ''));
  v_member_id uuid := p_member_owner_id;
  v_member_tag text := nullif(btrim(coalesce(p_member_tag, '')), '');
  v_member_key text;
  v_reporter_kind text := lower(nullif(btrim(coalesce(p_reporter_kind, '')), ''));
  v_season_id bigint;
  v_month text;
  v_club_l text;
  v_club_r text;
  v_score_l int;
  v_score_r int;
  v_left_kind text;
  v_right_kind text;
  v_left_member_id uuid;
  v_right_member_id uuid;
  v_left_member_tag text;
  v_right_member_tag text;
  v_canon jsonb;
  v_canon_a text;
  v_canon_b text;
  v_score_a int;
  v_score_b int;
  v_reporter_club text := NULL;
  v_report public.gpsl_friendly_reports%ROWTYPE;
  v_match public.gpsl_friendly_reports%ROWTYPE;
  v_friendly_id bigint;
  v_scoreline text;
  v_pay_l jsonb;
  v_pay_r jsonb;
  v_exists boolean;
  v_pay_err text;
  v_member_has_club boolean;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' AND NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;

  IF v_msg_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'Missing Discord message id');
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.gpsl_friendly_reports r WHERE r.discord_message_id = v_msg_id
  ) INTO v_exists;
  IF v_exists THEN
    RETURN jsonb_build_object('ok', true, 'status', 'duplicate', 'reason', 'Already ingested');
  END IF;

  IF v_club IS NULL OR v_member_id IS NULL OR v_member_tag IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'Missing club or member');
  END IF;

  IF p_club_score IS NULL OR p_member_score IS NULL
     OR p_club_score < 0 OR p_member_score < 0
     OR p_club_score > 99 OR p_member_score > 99 THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'Bad scores');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public."Clubs" c WHERE upper(c."ShortName") = v_club) THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', format('Unknown club %s', v_club));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.gpsl_owner_registry r WHERE r.owner_id = v_member_id) THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'Member has no GPSL account');
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public."Clubs" c WHERE c.owner_id = v_member_id
  ) INTO v_member_has_club;
  IF v_member_has_club THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status', 'ignored',
      'reason', 'Tagged player already owns a club — use club vs club format'
    );
  END IF;

  IF v_reporter_kind NOT IN ('club', 'member') THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'Bad reporter kind');
  END IF;

  IF v_reporter_kind = 'club' THEN
    v_reporter_club := v_club;
  END IF;

  v_member_key := public.gpsl_member_side_key(v_member_id);

  IF coalesce(p_club_on_left, true) THEN
    v_club_l := v_club;
    v_score_l := p_club_score;
    v_left_kind := 'club';
    v_left_member_id := NULL;
    v_left_member_tag := NULL;
    v_club_r := v_member_key;
    v_score_r := p_member_score;
    v_right_kind := 'member';
    v_right_member_id := v_member_id;
    v_right_member_tag := v_member_tag;
  ELSE
    v_club_l := v_member_key;
    v_score_l := p_member_score;
    v_left_kind := 'member';
    v_left_member_id := v_member_id;
    v_left_member_tag := v_member_tag;
    v_club_r := v_club;
    v_score_r := p_club_score;
    v_right_kind := 'club';
    v_right_member_id := NULL;
    v_right_member_tag := NULL;
  END IF;

  v_season_id := public.gpsl_friendlies_live_season_id();
  IF v_season_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'No live season');
  END IF;

  IF to_regprocedure('public.gpsl_friendlies_resolve_month(bigint,timestamptz)') IS NOT NULL THEN
    v_month := public.gpsl_friendlies_resolve_month(v_season_id, coalesce(p_posted_at, now()));
  ELSE
    v_month := public.competition_active_gpsl_month(v_season_id, coalesce(p_posted_at, now()));
  END IF;
  IF v_month IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'No active GPSL month');
  END IF;

  v_canon := public.gpsl_friendlies_canonical(v_club_l, v_score_l, v_club_r, v_score_r);
  v_canon_a := v_canon ->> 'canon_club_a';
  v_canon_b := v_canon ->> 'canon_club_b';
  v_score_a := (v_canon ->> 'canon_score_a')::int;
  v_score_b := (v_canon ->> 'canon_score_b')::int;

  UPDATE public.gpsl_friendly_reports
  SET status = 'expired',
      note = 'Expired — no matching opponent post'
  WHERE status = 'pending'
    AND season_id = v_season_id
    AND posted_at < now() - make_interval(hours => public.gpsl_friendlies_pending_hours());

  IF EXISTS (
    SELECT 1
    FROM public.gpsl_friendly_reports r
    WHERE r.status = 'pending'
      AND r.season_id = v_season_id
      AND r.gpsl_month = v_month
      AND r.canon_club_a = v_canon_a
      AND r.canon_club_b = v_canon_b
      AND r.canon_score_a = v_score_a
      AND r.canon_score_b = v_score_b
      AND r.posted_at >= now() - make_interval(hours => public.gpsl_friendlies_pending_hours())
      AND (
        (v_reporter_kind = 'club'
          AND upper(coalesce(r.reporter_club_short_name, '')) = v_club)
        OR (v_reporter_kind = 'member'
          AND r.reporter_member_owner_id = v_member_id)
      )
  ) THEN
    INSERT INTO public.gpsl_friendly_reports (
      season_id, gpsl_month, discord_message_id, discord_user_id,
      reporter_club_short_name, reporter_member_owner_id,
      club_left, score_left, club_right, score_right,
      left_kind, right_kind,
      left_member_owner_id, right_member_owner_id,
      left_member_tag, right_member_tag,
      canon_club_a, canon_score_a, canon_club_b, canon_score_b,
      status, note, posted_at
    )
    VALUES (
      v_season_id, v_month, v_msg_id, nullif(btrim(coalesce(p_discord_user_id, '')), ''),
      v_reporter_club, CASE WHEN v_reporter_kind = 'member' THEN v_member_id ELSE NULL END,
      v_club_l, v_score_l, v_club_r, v_score_r,
      v_left_kind, v_right_kind,
      v_left_member_id, v_right_member_id,
      v_left_member_tag, v_right_member_tag,
      v_canon_a, v_score_a, v_canon_b, v_score_b,
      'ignored',
      'Duplicate pending post from same side',
      coalesce(p_posted_at, now())
    );
    RETURN jsonb_build_object(
      'ok', true,
      'status', 'duplicate',
      'reason', 'You already have a pending post for this scoreline'
    );
  END IF;

  SELECT r.* INTO v_match
  FROM public.gpsl_friendly_reports r
  WHERE r.status = 'pending'
    AND r.season_id = v_season_id
    AND r.gpsl_month = v_month
    AND r.canon_club_a = v_canon_a
    AND r.canon_club_b = v_canon_b
    AND r.canon_score_a = v_score_a
    AND r.canon_score_b = v_score_b
    AND r.posted_at >= now() - make_interval(hours => public.gpsl_friendlies_pending_hours())
    AND (
      (v_reporter_kind = 'club'
        AND r.reporter_member_owner_id = v_member_id
        AND (
          (r.left_kind = 'member' AND r.left_member_owner_id = v_member_id)
          OR (r.right_kind = 'member' AND r.right_member_owner_id = v_member_id)
        )
        AND (
          (r.left_kind = 'club' AND upper(r.club_left) = v_club)
          OR (r.right_kind = 'club' AND upper(r.club_right) = v_club)
        ))
      OR
      (v_reporter_kind = 'member'
        AND upper(coalesce(r.reporter_club_short_name, '')) = v_club
        AND (
          (r.left_kind = 'club' AND upper(r.club_left) = v_club)
          OR (r.right_kind = 'club' AND upper(r.club_right) = v_club)
        )
        AND (
          (r.left_kind = 'member' AND r.left_member_owner_id = v_member_id)
          OR (r.right_kind = 'member' AND r.right_member_owner_id = v_member_id)
        ))
    )
  ORDER BY r.posted_at ASC
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  INSERT INTO public.gpsl_friendly_reports (
    season_id, gpsl_month, discord_message_id, discord_user_id,
    reporter_club_short_name, reporter_member_owner_id,
    club_left, score_left, club_right, score_right,
    left_kind, right_kind,
    left_member_owner_id, right_member_owner_id,
    left_member_tag, right_member_tag,
    canon_club_a, canon_score_a, canon_club_b, canon_score_b,
    status, posted_at
  )
  VALUES (
    v_season_id, v_month, v_msg_id, nullif(btrim(coalesce(p_discord_user_id, '')), ''),
    v_reporter_club, CASE WHEN v_reporter_kind = 'member' THEN v_member_id ELSE NULL END,
    v_club_l, v_score_l, v_club_r, v_score_r,
    v_left_kind, v_right_kind,
    v_left_member_id, v_right_member_id,
    v_left_member_tag, v_right_member_tag,
    v_canon_a, v_score_a, v_canon_b, v_score_b,
    CASE WHEN v_match.id IS NULL THEN 'pending' ELSE 'matched' END,
    coalesce(p_posted_at, now())
  )
  RETURNING * INTO v_report;

  IF v_match.id IS NULL THEN
    RETURN jsonb_build_object(
      'ok', true,
      'status', 'pending',
      'report_id', v_report.id,
      'scoreline', format('%s %s - %s %s',
        CASE WHEN v_left_kind = 'member' THEN v_left_member_tag ELSE v_club_l END,
        v_score_l,
        v_score_r,
        CASE WHEN v_right_kind = 'member' THEN v_right_member_tag ELSE v_club_r END
      ),
      'reason', 'Waiting for opponent to post the matching result',
      'kind', 'member'
    );
  END IF;

  v_scoreline := format(
    '%s %s - %s %s',
    CASE WHEN v_match.left_kind = 'member' THEN coalesce(v_match.left_member_tag, v_match.club_left)
         ELSE v_match.club_left END,
    v_match.score_left,
    v_match.score_right,
    CASE WHEN v_match.right_kind = 'member' THEN coalesce(v_match.right_member_tag, v_match.club_right)
         ELSE v_match.club_right END
  );

  INSERT INTO public.gpsl_friendlies (
    season_id, gpsl_month,
    club_left, score_left, club_right, score_right,
    left_kind, right_kind,
    left_member_owner_id, right_member_owner_id,
    left_member_tag, right_member_tag,
    report_1_id, report_2_id
  )
  VALUES (
    v_season_id, v_month,
    v_match.club_left, v_match.score_left, v_match.club_right, v_match.score_right,
    v_match.left_kind, v_match.right_kind,
    v_match.left_member_owner_id, v_match.right_member_owner_id,
    v_match.left_member_tag, v_match.right_member_tag,
    v_match.id, v_report.id
  )
  RETURNING id INTO v_friendly_id;

  BEGIN
    IF v_match.left_kind = 'club' THEN
      v_pay_l := public.gpsl_friendlies_pay_club_vs_member(
        v_season_id, v_month, v_match.club_left, v_friendly_id, v_scoreline
      );
    ELSE
      v_pay_l := public.gpsl_friendlies_pay_member(
        v_season_id, v_month, v_match.left_member_owner_id, v_friendly_id, v_scoreline
      );
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_pay_err := SQLERRM;
    v_pay_l := jsonb_build_object('paid', 0, 'skipped', left('Pay error: ' || v_pay_err, 200));
  END;

  BEGIN
    IF v_match.right_kind = 'club' THEN
      v_pay_r := public.gpsl_friendlies_pay_club_vs_member(
        v_season_id, v_month, v_match.club_right, v_friendly_id, v_scoreline
      );
    ELSE
      v_pay_r := public.gpsl_friendlies_pay_member(
        v_season_id, v_month, v_match.right_member_owner_id, v_friendly_id, v_scoreline
      );
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_pay_err := SQLERRM;
    v_pay_r := jsonb_build_object('paid', 0, 'skipped', left('Pay error: ' || v_pay_err, 200));
  END;

  UPDATE public.gpsl_friendlies
  SET paid_left = coalesce((v_pay_l ->> 'paid')::numeric, 0),
      paid_right = coalesce((v_pay_r ->> 'paid')::numeric, 0),
      left_skipped_reason = v_pay_l ->> 'skipped',
      right_skipped_reason = v_pay_r ->> 'skipped'
  WHERE id = v_friendly_id;

  UPDATE public.gpsl_friendly_reports
  SET status = 'matched',
      matched_friendly_id = v_friendly_id
  WHERE id IN (v_match.id, v_report.id);

  RETURN jsonb_build_object(
    'ok', true,
    'status', 'matched',
    'kind', 'member',
    'friendly_id', v_friendly_id,
    'scoreline', v_scoreline,
    'paid_left', coalesce((v_pay_l ->> 'paid')::numeric, 0),
    'paid_right', coalesce((v_pay_r ->> 'paid')::numeric, 0),
    'left_skipped', v_pay_l ->> 'skipped',
    'right_skipped', v_pay_r ->> 'skipped',
    'report_id', v_report.id,
    'matched_report_id', v_match.id,
    'discord_message_ids', jsonb_build_array(
      v_match.discord_message_id,
      v_report.discord_message_id
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.gpsl_friendlies_ingest_member_post(
  text, text, timestamptz, text, text, int, uuid, text, int, boolean, text
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gpsl_friendlies_ingest_member_post(
  text, text, timestamptz, text, text, int, uuid, text, int, boolean, text
) TO service_role, authenticated;

-- Opening balance map for season owner board (clubless members)
CREATE OR REPLACE FUNCTION public.admin_member_opening_balance_map()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_out jsonb := '{}'::jsonb;
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;

  SELECT coalesce(jsonb_object_agg(
    r.owner_id::text,
    jsonb_build_object(
      'pending_friendlies_gate', coalesce(r.pending_friendlies_gate, 0),
      'pending_starting_balance', coalesce(r.pending_starting_balance, 0),
      'opening_balance', public.gpsl_owner_pending_opening_balance(r.owner_id),
      'default_starting_balance', public.club_auction_default_starting_balance()
    )
  ), '{}'::jsonb)
  INTO v_out
  FROM public.gpsl_owner_registry r
  WHERE NOT EXISTS (
    SELECT 1 FROM public."Clubs" c WHERE c.owner_id = r.owner_id
  );

  RETURN v_out;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_member_opening_balance_map() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_member_opening_balance_map() TO authenticated;

-- Keep invited-to-auction rows carrying pending balances on the board RPC
CREATE OR REPLACE FUNCTION public.waiting_list_admin()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_priority jsonb;
  v_waiting jsonb;
  v_other jsonb;
  v_on_break jsonb;
  v_use_admin boolean;
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;

  SELECT coalesce(bool_and(
    r.waiting_list_use_admin_sort AND r.waiting_list_admin_sort IS NOT NULL
  ), false)
  INTO v_use_admin
  FROM public.gpsl_owner_registry r
  JOIN auth.users u ON u.id = r.owner_id
  WHERE (
      public.waiting_list_on_list_status(r.status)
      AND NOT EXISTS (SELECT 1 FROM public."Clubs" c WHERE c.owner_id = r.owner_id)
    )
    OR EXISTS (SELECT 1 FROM public."Clubs" c WHERE c.owner_id = r.owner_id);

  WITH board AS (
    SELECT
      r.owner_id,
      coalesce(nullif(btrim(public.owner_registry_resolve_tag(r.owner_id)), ''), '—') AS owner_tag,
      r.status AS registry_status,
      r.waiting_list_tier AS tier,
      u.created_at AS account_created_at,
      u.email::text AS email,
      r.last_club_short_name,
      r.absence_note,
      r.returned_to_list_at,
      r.pending_starting_balance,
      coalesce(r.pending_friendlies_gate, 0) AS pending_friendlies_gate,
      public.gpsl_owner_pending_opening_balance(r.owner_id) AS opening_balance,
      r.waiting_list_use_admin_sort AS use_admin_sort,
      r.waiting_list_admin_sort AS admin_sort,
      coalesce(r.confirmed_test_season, false) AS confirmed_test_season,
      coalesce(r.confirmed_live_season, false) AS confirmed_live_season,
      false AS has_club,
      NULL::text AS club_short_name,
      NULL::text AS club_name,
      'waiting'::text AS list_kind
    FROM public.gpsl_owner_registry r
    JOIN auth.users u ON u.id = r.owner_id
    WHERE public.waiting_list_on_list_status(r.status)
      AND NOT EXISTS (SELECT 1 FROM public."Clubs" c WHERE c.owner_id = r.owner_id)

    UNION ALL

    SELECT
      r.owner_id,
      coalesce(nullif(btrim(public.owner_registry_resolve_tag(r.owner_id)), ''), '—') AS owner_tag,
      r.status AS registry_status,
      r.waiting_list_tier AS tier,
      u.created_at AS account_created_at,
      u.email::text AS email,
      r.last_club_short_name,
      r.absence_note,
      r.returned_to_list_at,
      r.pending_starting_balance,
      coalesce(r.pending_friendlies_gate, 0) AS pending_friendlies_gate,
      NULL::numeric AS opening_balance,
      r.waiting_list_use_admin_sort AS use_admin_sort,
      r.waiting_list_admin_sort AS admin_sort,
      coalesce(r.confirmed_test_season, false) AS confirmed_test_season,
      coalesce(r.confirmed_live_season, false) AS confirmed_live_season,
      true AS has_club,
      (
        SELECT string_agg(c."ShortName"::text, ', ' ORDER BY c."ShortName")
        FROM public."Clubs" c
        WHERE c.owner_id = r.owner_id
      ) AS club_short_name,
      (
        SELECT string_agg(c."Club"::text, ', ' ORDER BY c."ShortName")
        FROM public."Clubs" c
        WHERE c.owner_id = r.owner_id
      ) AS club_name,
      'club_owner'::text AS list_kind
    FROM public.gpsl_owner_registry r
    JOIN auth.users u ON u.id = r.owner_id
    WHERE EXISTS (SELECT 1 FROM public."Clubs" c WHERE c.owner_id = r.owner_id)
  ),
  ranked AS (
    SELECT
      b.*,
      row_number() OVER (
        ORDER BY
          CASE WHEN v_use_admin THEN b.admin_sort END NULLS LAST,
          b.account_created_at,
          b.owner_id
      )::int AS list_position
    FROM board b
  )
  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'position', ranked.list_position,
      'owner_id', ranked.owner_id,
      'email', ranked.email,
      'owner_tag', ranked.owner_tag,
      'status', ranked.registry_status,
      'tier', ranked.tier,
      'account_created_at', ranked.account_created_at,
      'last_club_short_name', ranked.last_club_short_name,
      'absence_note', ranked.absence_note,
      'returned_to_list_at', ranked.returned_to_list_at,
      'pending_starting_balance', ranked.pending_starting_balance,
      'pending_friendlies_gate', ranked.pending_friendlies_gate,
      'opening_balance', ranked.opening_balance,
      'use_admin_sort', ranked.use_admin_sort,
      'confirmed_test_season', ranked.confirmed_test_season,
      'confirmed_live_season', ranked.confirmed_live_season,
      'has_club', ranked.has_club,
      'club_short_name', ranked.club_short_name,
      'club_name', ranked.club_name,
      'list_kind', ranked.list_kind
    )
    ORDER BY ranked.list_position
  ), '[]'::jsonb)
  INTO v_priority
  FROM ranked;

  SELECT coalesce(jsonb_agg(elem ORDER BY (elem->>'position')::int), '[]'::jsonb)
  INTO v_waiting
  FROM jsonb_array_elements(v_priority) elem
  WHERE elem->>'list_kind' = 'waiting';

  SELECT coalesce(jsonb_agg(
    (elem - 'position') || jsonb_build_object('position', ord::int)
    ORDER BY ord
  ), '[]'::jsonb)
  INTO v_waiting
  FROM jsonb_array_elements(v_waiting) WITH ORDINALITY AS t(elem, ord);

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'owner_id', r.owner_id,
      'email', u.email,
      'owner_tag', public.owner_registry_resolve_tag(r.owner_id),
      'status', r.status,
      'last_club_short_name', r.last_club_short_name,
      'pending_starting_balance', r.pending_starting_balance,
      'pending_friendlies_gate', coalesce(r.pending_friendlies_gate, 0),
      'opening_balance', public.gpsl_owner_pending_opening_balance(r.owner_id),
      'confirmed_test_season', coalesce(r.confirmed_test_season, false),
      'confirmed_live_season', coalesce(r.confirmed_live_season, false)
    )
    ORDER BY u.email
  ), '[]'::jsonb)
  INTO v_other
  FROM public.gpsl_owner_registry r
  JOIN auth.users u ON u.id = r.owner_id
  WHERE r.status = 'awaiting_club_auction'
    AND NOT EXISTS (SELECT 1 FROM public."Clubs" c WHERE c.owner_id = r.owner_id);

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'owner_id', r.owner_id,
      'email', u.email,
      'owner_tag', coalesce(
        nullif(btrim(public.owner_registry_resolve_tag(r.owner_id)), ''),
        '—'
      ),
      'status', r.status,
      'status_note', r.status_note,
      'last_club_short_name', r.last_club_short_name,
      'last_nation_code', r.last_nation_code,
      'status_changed_at', r.status_changed_at,
      'pending_starting_balance', r.pending_starting_balance,
      'pending_friendlies_gate', coalesce(r.pending_friendlies_gate, 0),
      'opening_balance', public.gpsl_owner_pending_opening_balance(r.owner_id),
      'confirmed_test_season', coalesce(r.confirmed_test_season, false),
      'confirmed_live_season', coalesce(r.confirmed_live_season, false),
      'list_kind', 'on_break'
    )
    ORDER BY r.status_changed_at DESC NULLS LAST, u.email
  ), '[]'::jsonb)
  INTO v_on_break
  FROM public.gpsl_owner_registry r
  JOIN auth.users u ON u.id = r.owner_id
  WHERE r.status = 'on_break'
    AND NOT EXISTS (SELECT 1 FROM public."Clubs" c WHERE c.owner_id = r.owner_id);

  RETURN jsonb_build_object(
    'priority', v_priority,
    'waiting', v_waiting,
    'invited_to_auction', v_other,
    'on_break', coalesce(v_on_break, '[]'::jsonb),
    'priority_uses_admin_sort', v_use_admin
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.waiting_list_admin() TO authenticated;

NOTIFY pgrst, 'reload schema';
