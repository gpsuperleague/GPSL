-- =============================================================================
-- Members Friendlies (2026-12-07)
-- Discord: @membertag 3-0 JUB (and reverse). Both sides post to confirm.
-- Club → normal friendlies gate (₿5k via gpsl_friendlies_pay_club).
-- Member (GPSL account, no club) → ₿5k into pending_friendlies_gate (max 20/mo),
-- which folds into pending_starting_balance (= 650m default + gate) for claim.
-- Safe re-run.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1) Registry: accrue friendlies before club claim
-- ---------------------------------------------------------------------------
ALTER TABLE public.gpsl_owner_registry
  ADD COLUMN IF NOT EXISTS pending_friendlies_gate numeric(14, 2) NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.gpsl_owner_registry.pending_friendlies_gate IS
  'Pre-club member friendlies gate earned (₿). Opening cash = default starting + this.';

CREATE OR REPLACE FUNCTION public.gpsl_owner_pending_opening_balance(p_owner_id uuid)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.club_auction_default_starting_balance()
    + greatest(coalesce((
        SELECT r.pending_friendlies_gate
        FROM public.gpsl_owner_registry r
        WHERE r.owner_id = p_owner_id
      ), 0), 0);
$$;

REVOKE ALL ON FUNCTION public.gpsl_owner_pending_opening_balance(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gpsl_owner_pending_opening_balance(uuid)
  TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.gpsl_owner_sync_pending_starting_balance(p_owner_id uuid)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_bal numeric;
BEGIN
  IF p_owner_id IS NULL THEN
    RETURN NULL;
  END IF;
  -- Only sync for owners who do not yet hold a club
  IF EXISTS (SELECT 1 FROM public."Clubs" c WHERE c.owner_id = p_owner_id) THEN
    SELECT pending_starting_balance INTO v_bal
    FROM public.gpsl_owner_registry
    WHERE owner_id = p_owner_id;
    RETURN v_bal;
  END IF;

  UPDATE public.gpsl_owner_registry
  SET pending_starting_balance = public.gpsl_owner_pending_opening_balance(p_owner_id)
  WHERE owner_id = p_owner_id
  RETURNING pending_starting_balance INTO v_bal;

  RETURN v_bal;
END;
$function$;

REVOKE ALL ON FUNCTION public.gpsl_owner_sync_pending_starting_balance(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gpsl_owner_sync_pending_starting_balance(uuid)
  TO service_role, authenticated;

-- ---------------------------------------------------------------------------
-- 2) Friendly rows: member side metadata
-- ---------------------------------------------------------------------------
ALTER TABLE public.gpsl_friendly_reports
  ALTER COLUMN reporter_club_short_name DROP NOT NULL;

ALTER TABLE public.gpsl_friendly_reports
  ADD COLUMN IF NOT EXISTS reporter_member_owner_id uuid,
  ADD COLUMN IF NOT EXISTS left_kind text NOT NULL DEFAULT 'club',
  ADD COLUMN IF NOT EXISTS right_kind text NOT NULL DEFAULT 'club',
  ADD COLUMN IF NOT EXISTS left_member_owner_id uuid,
  ADD COLUMN IF NOT EXISTS right_member_owner_id uuid,
  ADD COLUMN IF NOT EXISTS left_member_tag text,
  ADD COLUMN IF NOT EXISTS right_member_tag text;

DO $chk$
BEGIN
  ALTER TABLE public.gpsl_friendly_reports
    DROP CONSTRAINT IF EXISTS gpsl_friendly_reports_left_kind_chk;
  ALTER TABLE public.gpsl_friendly_reports
    ADD CONSTRAINT gpsl_friendly_reports_left_kind_chk
    CHECK (left_kind IN ('club', 'member'));
  ALTER TABLE public.gpsl_friendly_reports
    DROP CONSTRAINT IF EXISTS gpsl_friendly_reports_right_kind_chk;
  ALTER TABLE public.gpsl_friendly_reports
    ADD CONSTRAINT gpsl_friendly_reports_right_kind_chk
    CHECK (right_kind IN ('club', 'member'));
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'kind checks: %', SQLERRM;
END;
$chk$;

ALTER TABLE public.gpsl_friendlies
  ADD COLUMN IF NOT EXISTS left_kind text NOT NULL DEFAULT 'club',
  ADD COLUMN IF NOT EXISTS right_kind text NOT NULL DEFAULT 'club',
  ADD COLUMN IF NOT EXISTS left_member_owner_id uuid,
  ADD COLUMN IF NOT EXISTS right_member_owner_id uuid,
  ADD COLUMN IF NOT EXISTS left_member_tag text,
  ADD COLUMN IF NOT EXISTS right_member_tag text;

DO $chk2$
BEGIN
  ALTER TABLE public.gpsl_friendlies
    DROP CONSTRAINT IF EXISTS gpsl_friendlies_left_kind_chk;
  ALTER TABLE public.gpsl_friendlies
    ADD CONSTRAINT gpsl_friendlies_left_kind_chk
    CHECK (left_kind IN ('club', 'member'));
  ALTER TABLE public.gpsl_friendlies
    DROP CONSTRAINT IF EXISTS gpsl_friendlies_right_kind_chk;
  ALTER TABLE public.gpsl_friendlies
    ADD CONSTRAINT gpsl_friendlies_right_kind_chk
    CHECK (right_kind IN ('club', 'member'));
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'friendly kind checks: %', SQLERRM;
END;
$chk2$;

CREATE OR REPLACE FUNCTION public.gpsl_member_side_key(p_owner_id uuid)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT 'M:' || replace(lower(p_owner_id::text), '-', '');
$$;

CREATE OR REPLACE FUNCTION public.gpsl_member_friendlies_month_cap()
RETURNS int
LANGUAGE sql
IMMUTABLE
AS $$ SELECT 20; $$;

CREATE OR REPLACE FUNCTION public.gpsl_member_friendlies_month_paid_count(
  p_season_id bigint,
  p_gpsl_month text,
  p_owner_id uuid
)
RETURNS int
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT count(*)::int
  FROM public.gpsl_friendlies f
  WHERE f.season_id = p_season_id
    AND f.gpsl_month = p_gpsl_month
    AND (
      (f.left_kind = 'member' AND f.left_member_owner_id = p_owner_id AND f.paid_left > 0)
      OR (f.right_kind = 'member' AND f.right_member_owner_id = p_owner_id AND f.paid_right > 0)
    );
$$;

CREATE OR REPLACE FUNCTION public.gpsl_friendlies_pay_member(
  p_season_id bigint,
  p_gpsl_month text,
  p_owner_id uuid,
  p_friendly_id bigint,
  p_scoreline text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_amount numeric := public.gpsl_friendlies_payout_amount();
  v_month_cap int := public.gpsl_member_friendlies_month_cap();
  v_month_count int;
  v_gate numeric;
  v_pending numeric;
BEGIN
  IF p_owner_id IS NULL THEN
    RETURN jsonb_build_object('paid', 0, 'skipped', 'Missing member owner');
  END IF;

  IF EXISTS (SELECT 1 FROM public."Clubs" c WHERE c.owner_id = p_owner_id) THEN
    RETURN jsonb_build_object(
      'paid', 0,
      'skipped', 'Member already owns a club — use club friendlies'
    );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.gpsl_owner_registry r WHERE r.owner_id = p_owner_id
  ) THEN
    RETURN jsonb_build_object('paid', 0, 'skipped', 'No GPSL account for member');
  END IF;

  v_month_count := public.gpsl_member_friendlies_month_paid_count(
    p_season_id, p_gpsl_month, p_owner_id
  );
  IF v_month_count >= v_month_cap THEN
    RETURN jsonb_build_object(
      'paid', 0,
      'skipped', format('Member month cap reached (%s friendlies)', v_month_cap)
    );
  END IF;

  UPDATE public.gpsl_owner_registry
  SET pending_friendlies_gate = coalesce(pending_friendlies_gate, 0) + v_amount,
      pending_starting_balance = public.club_auction_default_starting_balance()
        + coalesce(pending_friendlies_gate, 0) + v_amount
  WHERE owner_id = p_owner_id
  RETURNING pending_friendlies_gate, pending_starting_balance
  INTO v_gate, v_pending;

  RETURN jsonb_build_object(
    'paid', v_amount,
    'skipped', NULL,
    'pending_friendlies_gate', v_gate,
    'pending_starting_balance', v_pending,
    'friendly_id', p_friendly_id,
    'scoreline', p_scoreline
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.gpsl_friendlies_pay_member(bigint, text, uuid, bigint, text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gpsl_friendlies_pay_member(bigint, text, uuid, bigint, text)
  TO service_role, authenticated;

-- ---------------------------------------------------------------------------
-- 3) Ingest member ↔ club scoreline (structured; Discord edge parses tokens)
-- ---------------------------------------------------------------------------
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

  -- Same side re-post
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
      -- Opponent is the other side of this member↔club pair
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

  -- Pay left
  BEGIN
    IF v_match.left_kind = 'club' THEN
      v_pay_l := public.gpsl_friendlies_pay_club(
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

  -- Pay right
  BEGIN
    IF v_match.right_kind = 'club' THEN
      v_pay_r := public.gpsl_friendlies_pay_club(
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

COMMENT ON FUNCTION public.gpsl_friendlies_ingest_member_post(
  text, text, timestamptz, text, text, int, uuid, text, int, boolean, text
) IS
  'Ingest Discord member↔club friendly. Dual post confirms; club gate + member pending_friendlies_gate.';

-- ---------------------------------------------------------------------------
-- 4) Auction invite: keep accrued friendlies gate in opening balance
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_waiting_list_set_auction_invite(
  p_owner_id uuid,
  p_invited boolean,
  p_starting_balance numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_status text;
  v_starting numeric;
  v_email text;
  v_gate numeric := 0;
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;

  IF p_owner_id IS NULL THEN
    RAISE EXCEPTION 'Owner id required';
  END IF;

  IF EXISTS (SELECT 1 FROM public."Clubs" c WHERE c.owner_id = p_owner_id) THEN
    RAISE EXCEPTION 'Owner already has a club';
  END IF;

  SELECT r.status, coalesce(r.pending_friendlies_gate, 0)
  INTO v_status, v_gate
  FROM public.gpsl_owner_registry r
  WHERE r.owner_id = p_owner_id;

  IF v_status IS NULL THEN
    RAISE EXCEPTION 'Owner is not in the registry';
  END IF;

  IF v_status = 'archived' THEN
    RAISE EXCEPTION 'Owner is archived';
  END IF;

  SELECT u.email INTO v_email
  FROM auth.users u
  WHERE u.id = p_owner_id;

  IF coalesce(p_invited, false) THEN
    IF v_status = 'awaiting_club_auction' THEN
      RETURN jsonb_build_object(
        'ok', true,
        'owner_id', p_owner_id,
        'email', v_email,
        'status', 'awaiting_club_auction',
        'invited', true,
        'unchanged', true
      );
    END IF;

    IF NOT public.waiting_list_on_list_status(v_status) THEN
      RAISE EXCEPTION 'Owner is not on the waiting list (status %)', v_status;
    END IF;

    v_starting := greatest(
      coalesce(p_starting_balance, public.club_auction_default_starting_balance()),
      0
    ) + greatest(v_gate, 0);

    UPDATE public.gpsl_owner_registry
    SET status = 'awaiting_club_auction',
        pending_starting_balance = v_starting,
        waiting_list_tier = NULL,
        waiting_list_admin_sort = NULL,
        waiting_list_use_admin_sort = false,
        absence_note = NULL,
        status_changed_at = now()
    WHERE owner_id = p_owner_id;

    RETURN jsonb_build_object(
      'ok', true,
      'owner_id', p_owner_id,
      'email', v_email,
      'status', 'awaiting_club_auction',
      'invited', true,
      'pending_starting_balance', v_starting,
      'pending_friendlies_gate', v_gate
    );
  END IF;

  -- Uninvite → back on waiting list
  IF v_status IS DISTINCT FROM 'awaiting_club_auction' THEN
    RETURN jsonb_build_object(
      'ok', true,
      'owner_id', p_owner_id,
      'email', v_email,
      'status', v_status,
      'invited', false,
      'unchanged', true
    );
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.gpsl_owner_registry r
    WHERE r.owner_id = p_owner_id
      AND nullif(btrim(coalesce(r.last_club_short_name, '')), '') IS NOT NULL
  ) THEN
    PERFORM public.waiting_list_enqueue_returning(p_owner_id);
  ELSE
    PERFORM public.waiting_list_enqueue_new(p_owner_id);
  END IF;

  -- Keep opening balance = default + accrued member friendlies
  PERFORM public.gpsl_owner_sync_pending_starting_balance(p_owner_id);

  SELECT r.status INTO v_status
  FROM public.gpsl_owner_registry r
  WHERE r.owner_id = p_owner_id;

  RETURN jsonb_build_object(
    'ok', true,
    'owner_id', p_owner_id,
    'email', v_email,
    'status', v_status,
    'invited', false,
    'pending_friendlies_gate', v_gate
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.admin_waiting_list_set_auction_invite(uuid, boolean, numeric)
  TO authenticated;

-- ---------------------------------------------------------------------------
-- 5) Club friendlies page: show member (tag) opponents
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.club_friendlies_my_club()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_club text := upper(nullif(btrim(coalesce(public.my_club_shortname(), '')), ''));
  v_season_id bigint;
  v_active_month text;
  v_season_paid numeric := 0;
BEGIN
  IF v_club IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'No club linked to this login',
      'club', NULL,
      'months', '[]'::jsonb
    );
  END IF;

  v_season_id := public.gpsl_friendlies_live_season_id();
  IF v_season_id IS NULL THEN
    SELECT id INTO v_season_id
    FROM public.competition_seasons
    WHERE is_current = true
    ORDER BY id DESC
    LIMIT 1;
  END IF;

  IF v_season_id IS NOT NULL THEN
    v_active_month := public.competition_active_gpsl_month(v_season_id, now());
    v_season_paid := public.gpsl_friendlies_season_paid_total(v_season_id, v_club);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'club', v_club,
    'season_id', v_season_id,
    'active_gpsl_month', v_active_month,
    'active_gpsl_month_label', CASE
      WHEN v_active_month IS NULL THEN NULL
      ELSE public.competition_gpsl_month_label(v_active_month)
    END,
    'payout_amount', public.gpsl_friendlies_payout_amount(),
    'month_cap', public.gpsl_friendlies_month_cap(),
    'season_cap', public.gpsl_friendlies_season_cap(),
    'season_paid_total', v_season_paid,
    'months', coalesce((
      SELECT jsonb_agg(m.month_obj ORDER BY m.sort_order)
      FROM (
        SELECT
          x.gpsl_month,
          public.competition_gpsl_month_sort(x.gpsl_month) AS sort_order,
          jsonb_build_object(
            'gpsl_month', x.gpsl_month,
            'gpsl_month_label', public.competition_gpsl_month_label(x.gpsl_month),
            'paid_count', (
              SELECT count(*)::int
              FROM public.gpsl_friendlies f2
              WHERE f2.season_id = v_season_id
                AND f2.gpsl_month = x.gpsl_month
                AND (
                  (upper(f2.club_left) = v_club AND f2.left_kind = 'club' AND f2.paid_left > 0)
                  OR (upper(f2.club_right) = v_club AND f2.right_kind = 'club' AND f2.paid_right > 0)
                )
            ),
            'month_cap', public.gpsl_friendlies_month_cap(),
            'friendlies', coalesce((
              SELECT jsonb_agg(row_to_json(t)::jsonb ORDER BY t.confirmed_at DESC)
              FROM (
                SELECT
                  f.id,
                  'confirmed'::text AS status,
                  f.gpsl_month,
                  f.club_left,
                  CASE
                    WHEN f.left_kind = 'member' THEN format('Member (%s)', coalesce(f.left_member_tag, 'member'))
                    ELSE lc."Club"
                  END AS club_left_name,
                  f.score_left,
                  f.club_right,
                  CASE
                    WHEN f.right_kind = 'member' THEN format('Member (%s)', coalesce(f.right_member_tag, 'member'))
                    ELSE rc."Club"
                  END AS club_right_name,
                  f.score_right,
                  f.left_kind,
                  f.right_kind,
                  f.left_member_tag,
                  f.right_member_tag,
                  coalesce(
                    nullif(btrim(CASE
                      WHEN f.left_kind = 'club' THEN lc."Stadium"
                      ELSE rc."Stadium"
                    END), ''),
                    CASE
                      WHEN f.left_kind = 'club' THEN coalesce(lc."Club", f.club_left)
                      ELSE coalesce(rc."Club", f.club_right)
                    END
                  ) AS stadium,
                  f.confirmed_at,
                  (f.left_kind = 'club' AND upper(f.club_left) = v_club) AS is_home,
                  CASE
                    WHEN f.left_kind = 'club' AND upper(f.club_left) = v_club THEN f.paid_left
                    WHEN f.right_kind = 'club' AND upper(f.club_right) = v_club THEN f.paid_right
                    ELSE 0
                  END AS my_payout,
                  CASE
                    WHEN f.left_kind = 'club' AND upper(f.club_left) = v_club THEN f.left_skipped_reason
                    WHEN f.right_kind = 'club' AND upper(f.club_right) = v_club THEN f.right_skipped_reason
                    ELSE NULL
                  END AS my_payout_skipped
                FROM public.gpsl_friendlies f
                LEFT JOIN public."Clubs" lc
                  ON f.left_kind = 'club' AND upper(lc."ShortName") = upper(f.club_left)
                LEFT JOIN public."Clubs" rc
                  ON f.right_kind = 'club' AND upper(rc."ShortName") = upper(f.club_right)
                WHERE f.season_id = v_season_id
                  AND f.gpsl_month = x.gpsl_month
                  AND (
                    (f.left_kind = 'club' AND upper(f.club_left) = v_club)
                    OR (f.right_kind = 'club' AND upper(f.club_right) = v_club)
                  )
              ) t
            ), '[]'::jsonb),
            'pending', coalesce((
              SELECT jsonb_agg(row_to_json(p)::jsonb ORDER BY p.posted_at DESC)
              FROM (
                SELECT
                  r.id,
                  'pending'::text AS status,
                  r.gpsl_month,
                  r.reporter_club_short_name,
                  r.club_left,
                  CASE
                    WHEN r.left_kind = 'member' THEN format('Member (%s)', coalesce(r.left_member_tag, 'member'))
                    ELSE lc."Club"
                  END AS club_left_name,
                  r.score_left,
                  r.club_right,
                  CASE
                    WHEN r.right_kind = 'member' THEN format('Member (%s)', coalesce(r.right_member_tag, 'member'))
                    ELSE rc."Club"
                  END AS club_right_name,
                  r.score_right,
                  r.left_kind,
                  r.right_kind,
                  r.left_member_tag,
                  r.right_member_tag,
                  coalesce(
                    nullif(btrim(CASE
                      WHEN r.left_kind = 'club' THEN lc."Stadium"
                      ELSE rc."Stadium"
                    END), ''),
                    CASE
                      WHEN r.left_kind = 'club' THEN coalesce(lc."Club", r.club_left)
                      ELSE coalesce(rc."Club", r.club_right)
                    END
                  ) AS stadium,
                  r.posted_at,
                  (r.left_kind = 'club' AND upper(r.club_left) = v_club) AS is_home,
                  (upper(coalesce(r.reporter_club_short_name, '')) = v_club) AS i_reported
                FROM public.gpsl_friendly_reports r
                LEFT JOIN public."Clubs" lc
                  ON r.left_kind = 'club' AND upper(lc."ShortName") = upper(r.club_left)
                LEFT JOIN public."Clubs" rc
                  ON r.right_kind = 'club' AND upper(rc."ShortName") = upper(r.club_right)
                WHERE r.season_id = v_season_id
                  AND r.gpsl_month = x.gpsl_month
                  AND r.status = 'pending'
                  AND (
                    (r.left_kind = 'club' AND upper(r.club_left) = v_club)
                    OR (r.right_kind = 'club' AND upper(r.club_right) = v_club)
                  )
              ) p
            ), '[]'::jsonb)
          ) AS month_obj
        FROM (
          SELECT DISTINCT gpsl_month
          FROM public.gpsl_friendlies
          WHERE season_id = v_season_id
            AND (
              (left_kind = 'club' AND upper(club_left) = v_club)
              OR (right_kind = 'club' AND upper(club_right) = v_club)
            )
          UNION
          SELECT DISTINCT gpsl_month
          FROM public.gpsl_friendly_reports
          WHERE season_id = v_season_id
            AND status = 'pending'
            AND (
              (left_kind = 'club' AND upper(club_left) = v_club)
              OR (right_kind = 'club' AND upper(club_right) = v_club)
            )
        ) x
      ) m
    ), '[]'::jsonb)
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.club_friendlies_my_club() TO authenticated;

COMMENT ON FUNCTION public.club_friendlies_my_club() IS
  'My Club Friendlies: Discord-confirmed friendlies (club + member) + pending for logged-in club.';

-- Exclude member friendlies from monthly points table (gate still paid)
CREATE OR REPLACE FUNCTION public.gpsl_friendlies_month_table_rows(p_season_id bigint, p_gpsl_month text)
RETURNS TABLE (
  place int,
  club text,
  club_name text,
  owner_id uuid,
  played int,
  counted int,
  won int,
  drawn int,
  lost int,
  goals_for int,
  goals_against int,
  points numeric,
  avg_difficulty numeric,
  qualified boolean,
  reached_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  WITH sides AS (
    SELECT f.id, f.confirmed_at,
           upper(btrim(f.club_left)) AS club, upper(btrim(f.club_right)) AS opp,
           f.score_left AS gf, f.score_right AS ga, f.difficulty_left AS fdr
    FROM public.gpsl_friendlies f
    WHERE f.season_id = p_season_id
      AND lower(f.gpsl_month) = lower(btrim(p_gpsl_month))
      AND coalesce(f.left_kind, 'club') = 'club'
      AND coalesce(f.right_kind, 'club') = 'club'
    UNION ALL
    SELECT f.id, f.confirmed_at,
           upper(btrim(f.club_right)), upper(btrim(f.club_left)),
           f.score_right, f.score_left, f.difficulty_right
    FROM public.gpsl_friendlies f
    WHERE f.season_id = p_season_id
      AND lower(f.gpsl_month) = lower(btrim(p_gpsl_month))
      AND coalesce(f.left_kind, 'club') = 'club'
      AND coalesce(f.right_kind, 'club') = 'club'
  ),
  vs_opp AS (
    SELECT s.*,
           row_number() OVER (PARTITION BY s.club, s.opp ORDER BY s.confirmed_at, s.id) AS vs_n
    FROM sides s
  ),
  eligible AS (
    SELECT v.*,
           row_number() OVER (PARTITION BY v.club ORDER BY v.confirmed_at, v.id) AS n
    FROM vs_opp v
    WHERE v.vs_n <= public.gpsl_friendlies_table_same_opponent_max()
  ),
  counted AS (
    SELECT e.*, public.gpsl_friendly_table_points(e.gf, e.ga, e.fdr) AS pts
    FROM eligible e
    WHERE e.n <= public.gpsl_friendlies_month_cap()
  ),
  agg AS (
    SELECT c.club,
           count(*)::int AS counted,
           count(*) FILTER (WHERE c.gf > c.ga)::int AS won,
           count(*) FILTER (WHERE c.gf = c.ga)::int AS drawn,
           count(*) FILTER (WHERE c.gf < c.ga)::int AS lost,
           sum(c.gf)::int AS goals_for,
           sum(c.ga)::int AS goals_against,
           sum(c.pts) AS points,
           round(avg(coalesce(c.fdr, 3))::numeric, 2) AS avg_difficulty,
           max(c.confirmed_at) AS reached_at
    FROM counted c
    GROUP BY c.club
  ),
  played AS (
    SELECT s.club, count(*)::int AS played FROM sides s GROUP BY s.club
  )
  SELECT
    row_number() OVER (
      ORDER BY (a.counted >= public.gpsl_friendlies_table_min_games()) DESC,
               a.points DESC, a.avg_difficulty DESC, a.counted ASC, a.reached_at ASC, a.club
    )::int AS place,
    a.club,
    cl."Club" AS club_name,
    cl.owner_id,
    coalesce(p.played, 0) AS played,
    a.counted,
    a.won,
    a.drawn,
    a.lost,
    a.goals_for,
    a.goals_against,
    a.points,
    a.avg_difficulty,
    a.counted >= public.gpsl_friendlies_table_min_games() AS qualified,
    a.reached_at
  FROM agg a
  JOIN played p ON p.club = a.club
  LEFT JOIN LATERAL (
    SELECT c."Club", c.owner_id FROM public."Clubs" c
    WHERE upper(c."ShortName") = a.club
    LIMIT 1
  ) cl ON true
  ORDER BY 1;
$function$;

-- Clear friendlies gate when opening balance is consumed into Club_Finances
CREATE OR REPLACE FUNCTION public.gpsl_owner_clear_friendlies_gate_on_consume()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF NEW.pending_starting_balance IS NOT DISTINCT FROM OLD.pending_starting_balance THEN
    RETURN NEW;
  END IF;
  IF coalesce(NEW.pending_starting_balance, 0) = 0
     AND coalesce(OLD.pending_starting_balance, 0) > 0 THEN
    NEW.pending_friendlies_gate := 0;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS gpsl_owner_clear_friendlies_gate_on_consume_trg
  ON public.gpsl_owner_registry;
CREATE TRIGGER gpsl_owner_clear_friendlies_gate_on_consume_trg
  BEFORE UPDATE OF pending_starting_balance ON public.gpsl_owner_registry
  FOR EACH ROW
  EXECUTE FUNCTION public.gpsl_owner_clear_friendlies_gate_on_consume();

NOTIFY pgrst, 'reload schema';
