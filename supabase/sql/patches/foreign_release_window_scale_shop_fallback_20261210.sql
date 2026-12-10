-- =============================================================================
-- Foreign releases: season 6, per-window 3×100% then 80/65/50,
-- shop packs (+1/+2/+3 owner credits, max +3/season),
-- draft/GPDB conditional release-on-win fallback.
-- Safe re-run. Windows are shut until Season 2 — quotas reset on activate too.
-- =============================================================================

NOTIFY pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- Columns: season remaining (0–9 = 6 base + up to 3 purchased)
-- ---------------------------------------------------------------------------
ALTER TABLE public."Clubs"
  ADD COLUMN IF NOT EXISTS foreign_interest_purchased_season smallint NOT NULL DEFAULT 0;

DO $$
BEGIN
  ALTER TABLE public."Clubs"
    DROP CONSTRAINT IF EXISTS clubs_foreign_interest_remaining_check;
EXCEPTION WHEN undefined_object THEN
  NULL;
END $$;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'Clubs'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%foreign_interest_remaining%'
  LOOP
    EXECUTE format('ALTER TABLE public."Clubs" DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE public."Clubs"
  ADD CONSTRAINT clubs_foreign_interest_remaining_check
  CHECK (
    foreign_interest_remaining >= 0
    AND foreign_interest_remaining <= 9
  );

DO $$
BEGIN
  ALTER TABLE public."Clubs"
    DROP CONSTRAINT IF EXISTS clubs_foreign_interest_purchased_season_check;
EXCEPTION WHEN undefined_object THEN
  NULL;
END $$;

ALTER TABLE public."Clubs"
  ADD CONSTRAINT clubs_foreign_interest_purchased_season_check
  CHECK (
    foreign_interest_purchased_season >= 0
    AND foreign_interest_purchased_season <= 3
  );

COMMENT ON COLUMN public."Clubs".foreign_interest_remaining IS
  'Foreign-sale slots left this season (base 6 + shop packs, max 9).';
COMMENT ON COLUMN public."Clubs".foreign_interest_purchased_season IS
  'Extra foreign-sale slots bought in Owners Shop this season (0–3).';

-- ---------------------------------------------------------------------------
-- Window helpers + compensation rate
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.foreign_release_window_key(p_at timestamptz DEFAULT now())
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF to_regprocedure('public.player_release_in_summer_window(timestamptz)') IS NOT NULL
     AND public.player_release_in_summer_window(coalesce(p_at, now())) THEN
    RETURN 'summer';
  END IF;
  RETURN 'winter';
END;
$$;

CREATE OR REPLACE FUNCTION public.foreign_release_window_bounds(
  p_at timestamptz DEFAULT now()
)
RETURNS TABLE (window_key text, window_start timestamptz, window_end timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_season_id bigint;
  v_key text := public.foreign_release_window_key(p_at);
  v_start timestamptz;
  v_end timestamptz;
BEGIN
  SELECT s.id INTO v_season_id
  FROM public.competition_seasons s
  WHERE s.is_current = true AND s.status = 'active'
  ORDER BY s.id DESC
  LIMIT 1;

  IF v_season_id IS NULL THEN
    window_key := v_key;
    window_start := date_trunc('year', coalesce(p_at, now()));
    window_end := coalesce(p_at, now()) + interval '1 day';
    RETURN NEXT;
    RETURN;
  END IF;

  IF v_key = 'summer' THEN
    SELECT min(c.unlock_at), max(c.lock_at)
    INTO v_start, v_end
    FROM public.competition_season_calendar c
    WHERE c.season_id = v_season_id
      AND lower(btrim(c.gpsl_month)) IN ('june', 'july', 'august');
  ELSE
    SELECT min(c.unlock_at), max(c.lock_at)
    INTO v_start, v_end
    FROM public.competition_season_calendar c
    WHERE c.season_id = v_season_id
      AND lower(btrim(c.gpsl_month)) = 'january';
  END IF;

  IF v_start IS NULL THEN
    v_start := coalesce(p_at, now()) - interval '40 days';
  END IF;
  IF v_end IS NULL THEN
    v_end := coalesce(p_at, now()) + interval '40 days';
  END IF;

  window_key := v_key;
  window_start := v_start;
  window_end := v_end;
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.foreign_release_count_in_window(
  p_club text,
  p_at timestamptz DEFAULT now()
)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_club text := upper(btrim(coalesce(p_club, '')));
  v_start timestamptz;
  v_end timestamptz;
  v_n int := 0;
BEGIN
  IF v_club = '' THEN
    RETURN 0;
  END IF;
  SELECT b.window_start, b.window_end
  INTO v_start, v_end
  FROM public.foreign_release_window_bounds(p_at) b
  LIMIT 1;

  SELECT count(*)::int INTO v_n
  FROM public."Transfer_History" h
  WHERE upper(btrim(h.seller_club_id)) = v_club
    AND upper(btrim(coalesce(h.buyer_club_id, ''))) = 'FOREIGN'
    AND h.transfer_time >= v_start
    AND h.transfer_time < v_end
    AND coalesce(h.transfer_sale_note, '') IS DISTINCT FROM 'admin_reversed';

  RETURN coalesce(v_n, 0);
END;
$$;

-- Rate for the NEXT foreign release in the current window (0-based uses so far).
CREATE OR REPLACE FUNCTION public.foreign_release_compensation_rate(
  p_club text,
  p_at timestamptz DEFAULT now()
)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN public.foreign_release_count_in_window(p_club, p_at) <= 2 THEN 1.00
    WHEN public.foreign_release_count_in_window(p_club, p_at) = 3 THEN 0.80
    WHEN public.foreign_release_count_in_window(p_club, p_at) = 4 THEN 0.65
    ELSE 0.50
  END;
$$;

CREATE OR REPLACE FUNCTION public.foreign_release_fee_for_club(
  p_club text,
  p_market_value numeric,
  p_at timestamptz DEFAULT now()
)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT round(
    greatest(coalesce(p_market_value, 0), 0)
      * public.foreign_release_compensation_rate(p_club, p_at),
    0
  );
$$;

-- ---------------------------------------------------------------------------
-- Migrate live clubs toward season max 6 (windows shut → Season 2 ready)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r record;
  v_used int;
  v_season_start timestamptz;
BEGIN
  SELECT min(c.unlock_at) INTO v_season_start
  FROM public.competition_season_calendar c
  JOIN public.competition_seasons s ON s.id = c.season_id
  WHERE s.is_current = true AND s.status = 'active';

  IF v_season_start IS NULL THEN
    v_season_start := timestamptz '2025-06-01 00:00:00+00';
  END IF;

  FOR r IN
    SELECT c."ShortName" AS club
    FROM public."Clubs" c
    WHERE c."ShortName" <> 'FOREIGN'
  LOOP
    SELECT count(*)::int INTO v_used
    FROM public."Transfer_History" h
    WHERE upper(btrim(h.seller_club_id)) = upper(r.club)
      AND upper(btrim(coalesce(h.buyer_club_id, ''))) = 'FOREIGN'
      AND h.transfer_time >= v_season_start
      AND coalesce(h.transfer_sale_note, '') IS DISTINCT FROM 'admin_reversed';

    UPDATE public."Clubs" c
    SET foreign_interest_remaining = greatest(0, 6 - coalesce(v_used, 0)),
        foreign_interest_purchased_season = 0
    WHERE c."ShortName" = r.club;
  END LOOP;

  UPDATE public."Clubs"
  SET foreign_interest_remaining = 0,
      foreign_interest_purchased_season = 0
  WHERE "ShortName" = 'FOREIGN';
END $$;

-- ---------------------------------------------------------------------------
-- Season reset → 6 + clear purchased
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.club_reset_foreign_interest_season()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  r record;
BEGIN
  UPDATE public."Clubs" c
  SET foreign_interest_remaining = 6,
      foreign_interest_purchased_season = 0
  WHERE c."ShortName" <> 'FOREIGN';

  UPDATE public."Clubs" c
  SET foreign_interest_remaining = 0,
      foreign_interest_purchased_season = 0
  WHERE c."ShortName" = 'FOREIGN';

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'Clubs'
      AND column_name = 'foreign_tracking_teams'
  ) THEN
    UPDATE public."Clubs" c
    SET foreign_tracking_teams = '{}'::text[]
    WHERE c."ShortName" <> 'FOREIGN';

    IF to_regprocedure('public.sync_club_foreign_tracking(text)') IS NOT NULL THEN
      FOR r IN
        SELECT c."ShortName"
        FROM public."Clubs" c
        WHERE c."ShortName" <> 'FOREIGN'
          AND coalesce(c.foreign_interest_remaining, 0) > 0
      LOOP
        PERFORM public.sync_club_foreign_tracking(r."ShortName");
      END LOOP;
    END IF;
  END IF;
END;
$function$;

-- ---------------------------------------------------------------------------
-- Patch sell + overflow foreign fee to use window rate
-- ---------------------------------------------------------------------------
DO $fee$
DECLARE
  v_oid oid;
  v_def text;
  v_old text;
  v_new text;
BEGIN
  FOR v_oid IN
    SELECT p.oid
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'sell_player_to_foreign_club',
        'club_release_player_foreign_overflow'
      )
  LOOP
    v_def := replace(pg_get_functiondef(v_oid), E'\r\n', E'\n');
    IF position('foreign_release_fee_for_club' IN v_def) > 0 THEN
      CONTINUE;
    END IF;

    v_old := 'v_fee := greatest(coalesce(v_player.market_value::numeric, 0::numeric), 0::numeric);';
    IF position(v_old IN v_def) = 0 THEN
      v_old := 'v_fee := greatest(coalesce(v_player.market_value::numeric, 0), 0);';
    END IF;
    IF position(v_old IN v_def) = 0 THEN
      RAISE NOTICE 'fee inject skipped on %', v_oid::regprocedure;
      CONTINUE;
    END IF;

    IF position('club_release_player_foreign_overflow' IN v_oid::regprocedure::text) > 0 THEN
      v_new := 'v_fee := public.foreign_release_fee_for_club(v_club, coalesce(v_player.market_value::numeric, 0));';
    ELSE
      v_new := 'v_fee := public.foreign_release_fee_for_club(v_club, coalesce(v_player.market_value::numeric, 0));';
    END IF;

    EXECUTE replace(v_def, v_old, v_new);
  END LOOP;
END;
$fee$;

-- ---------------------------------------------------------------------------
-- club_foreign_interest_state: expose window rates + purchased
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.club_foreign_interest_state()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_club text := NULL;
  v_remaining int := 0;
  v_purchased int := 0;
  v_teams text[] := '{}'::text[];
  v_uid uuid;
  v_window text;
  v_window_used int := 0;
  v_rate numeric := 1;
BEGIN
  BEGIN
    v_uid := auth.uid();
  EXCEPTION WHEN OTHERS THEN
    v_uid := NULL;
  END;

  IF v_uid IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'not_authenticated',
      'foreign_interest_remaining', 0,
      'tracking_teams', '[]'::jsonb
    );
  END IF;

  BEGIN
    SELECT c."ShortName" INTO v_club
    FROM public."Clubs" c
    WHERE c.owner_id = v_uid
    LIMIT 1;
  EXCEPTION WHEN OTHERS THEN
    v_club := NULL;
  END;

  IF v_club IS NULL OR btrim(v_club) = '' THEN
    BEGIN
      v_club := public.my_club_shortname();
    EXCEPTION WHEN OTHERS THEN
      v_club := NULL;
    END;
  END IF;

  IF v_club IS NULL OR btrim(v_club) = '' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'no_club',
      'foreign_interest_remaining', 0,
      'tracking_teams', '[]'::jsonb
    );
  END IF;

  BEGIN
    SELECT
      greatest(coalesce(c.foreign_interest_remaining, 0), 0),
      greatest(coalesce(c.foreign_interest_purchased_season, 0), 0),
      coalesce(c.foreign_tracking_teams, '{}'::text[])
    INTO v_remaining, v_purchased, v_teams
    FROM public."Clubs" c
    WHERE c."ShortName" = v_club;
  EXCEPTION WHEN OTHERS THEN
    v_remaining := 0;
    v_purchased := 0;
    v_teams := '{}'::text[];
  END;

  v_window := public.foreign_release_window_key(now());
  v_window_used := public.foreign_release_count_in_window(v_club, now());
  v_rate := public.foreign_release_compensation_rate(v_club, now());

  RETURN jsonb_build_object(
    'ok', true,
    'club_shortname', v_club,
    'foreign_interest_remaining', coalesce(v_remaining, 0),
    'foreign_interest_purchased_season', coalesce(v_purchased, 0),
    'foreign_interest_purchasable', greatest(0, 3 - coalesce(v_purchased, 0)),
    'season_max', 6 + coalesce(v_purchased, 0),
    'window_key', v_window,
    'window_used', v_window_used,
    'next_compensation_rate', v_rate,
    'tracking_teams', to_jsonb(coalesce(v_teams, '{}'::text[])),
    'synced', false
  );
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object(
    'ok', false,
    'reason', 'internal',
    'detail', left(SQLERRM, 200),
    'foreign_interest_remaining', 0,
    'tracking_teams', '[]'::jsonb
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.club_foreign_interest_state() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.club_foreign_interest_state() TO authenticated;

-- ---------------------------------------------------------------------------
-- Conditional release-on-win (draft / GPDB)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.club_signing_release_intent (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  club_short_name text NOT NULL REFERENCES public."Clubs" ("ShortName") ON DELETE CASCADE,
  target_player_id text NOT NULL,
  release_player_id text NOT NULL,
  release_kind text NOT NULL
    CHECK (release_kind = ANY (ARRAY['foreign', 'voluntary', 'new_owner'])),
  source text NOT NULL DEFAULT 'draft',
  created_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (club_short_name, target_player_id)
);

CREATE INDEX IF NOT EXISTS club_signing_release_intent_target_idx
  ON public.club_signing_release_intent (target_player_id);

ALTER TABLE public.club_signing_release_intent ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS club_signing_release_intent_select ON public.club_signing_release_intent;
CREATE POLICY club_signing_release_intent_select ON public.club_signing_release_intent
  FOR SELECT TO authenticated
  USING (
    public.is_gpsl_admin()
    OR club_short_name = public.my_club_shortname()
  );

CREATE OR REPLACE FUNCTION public.club_release_slot_options(p_club text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_club text := coalesce(nullif(btrim(p_club), ''), public.my_club_shortname());
  v_foreign int := 0;
  v_voluntary int := 0;
  v_new_owner int := 0;
BEGIN
  IF v_club IS NULL OR v_club = '' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_club');
  END IF;

  SELECT coalesce(c.foreign_interest_remaining, 0),
         coalesce(c.voluntary_contract_releases_remaining, 0),
         coalesce(c.new_owner_releases_remaining, 0)
  INTO v_foreign, v_voluntary, v_new_owner
  FROM public."Clubs" c
  WHERE c."ShortName" = v_club;

  RETURN jsonb_build_object(
    'ok', true,
    'club', v_club,
    'foreign_remaining', coalesce(v_foreign, 0),
    'voluntary_remaining', coalesce(v_voluntary, 0),
    'new_owner_remaining', coalesce(v_new_owner, 0),
    'can_nominate', (
      coalesce(v_foreign, 0) > 0
      OR coalesce(v_voluntary, 0) > 0
      OR coalesce(v_new_owner, 0) > 0
    ),
    'preferred_kind', CASE
      WHEN coalesce(v_foreign, 0) > 0 THEN 'foreign'
      WHEN coalesce(v_voluntary, 0) > 0 THEN 'voluntary'
      WHEN coalesce(v_new_owner, 0) > 0 THEN 'new_owner'
      ELSE NULL
    END
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.club_set_signing_release_intent(
  p_target_player_id text,
  p_release_player_id text,
  p_source text DEFAULT 'draft'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_club text := public.my_club_shortname();
  v_target text := btrim(coalesce(p_target_player_id, ''));
  v_rel text := btrim(coalesce(p_release_player_id, ''));
  v_slots jsonb;
  v_kind text;
  v_player public."Players"%rowtype;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;
  IF v_club IS NULL OR v_club = '' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_club');
  END IF;
  IF v_target = '' OR v_rel = '' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'bad_args');
  END IF;
  IF v_target = v_rel THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'same_player');
  END IF;

  v_slots := public.club_release_slot_options(v_club);
  IF NOT coalesce((v_slots->>'can_nominate')::boolean, false) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'no_release_slots',
      'detail', 'Need a foreign, contract-release, or new-owner release slot to nominate a fallback.'
    );
  END IF;
  v_kind := v_slots->>'preferred_kind';

  SELECT * INTO v_player
  FROM public."Players" p
  WHERE p."Konami_ID"::text = v_rel;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'release_not_found');
  END IF;
  IF public.player_contracted_club_key(v_player."Contracted_Team") IS DISTINCT FROM v_club THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_at_club');
  END IF;

  INSERT INTO public.club_signing_release_intent (
    club_short_name, target_player_id, release_player_id, release_kind, source, created_by
  )
  VALUES (
    v_club, v_target, v_rel, v_kind, coalesce(nullif(btrim(p_source), ''), 'draft'), auth.uid()
  )
  ON CONFLICT (club_short_name, target_player_id) DO UPDATE
    SET release_player_id = excluded.release_player_id,
        release_kind = excluded.release_kind,
        source = excluded.source,
        created_by = excluded.created_by,
        created_at = now();

  RETURN jsonb_build_object(
    'ok', true,
    'club', v_club,
    'target_player_id', v_target,
    'release_player_id', v_rel,
    'release_player_name', v_player."Name",
    'release_kind', v_kind,
    'note', 'Released only if you win this signing. Cleared if you do not.'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.club_clear_signing_release_intent(
  p_target_player_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_club text := public.my_club_shortname();
  v_n int := 0;
BEGIN
  IF v_club IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_club');
  END IF;
  IF nullif(btrim(coalesce(p_target_player_id, '')), '') IS NULL THEN
    DELETE FROM public.club_signing_release_intent
    WHERE club_short_name = v_club;
  ELSE
    DELETE FROM public.club_signing_release_intent
    WHERE club_short_name = v_club
      AND target_player_id = btrim(p_target_player_id);
  END IF;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'cleared', v_n);
END;
$$;

CREATE OR REPLACE FUNCTION public.club_apply_signing_release_intent(
  p_club text,
  p_new_player_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_club text := btrim(p_club);
  v_new text := btrim(p_new_player_id);
  v_intent public.club_signing_release_intent%ROWTYPE;
  v_result jsonb;
  v_teams text[];
  v_team text;
BEGIN
  IF v_club = '' OR v_new = '' THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'bad_args');
  END IF;

  SELECT * INTO v_intent
  FROM public.club_signing_release_intent i
  WHERE i.club_short_name = v_club
    AND i.target_player_id = v_new
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'no_intent');
  END IF;

  -- Still at club?
  IF NOT EXISTS (
    SELECT 1 FROM public."Players" p
    WHERE p."Konami_ID"::text = v_intent.release_player_id
      AND public.player_contracted_club_key(p."Contracted_Team") = v_club
  ) THEN
    DELETE FROM public.club_signing_release_intent WHERE id = v_intent.id;
    RETURN jsonb_build_object('applied', false, 'reason', 'release_gone');
  END IF;

  IF v_intent.release_kind = 'foreign' THEN
    v_teams := public.sync_club_foreign_tracking(v_club);
    v_team := v_teams[1];
    IF v_team IS NULL OR btrim(v_team) = '' THEN
      v_result := public.club_release_player_mv_overflow(v_club, v_intent.release_player_id);
    ELSE
      v_result := public.club_release_player_foreign_overflow(v_club, v_intent.release_player_id, v_team);
    END IF;
  ELSIF v_intent.release_kind = 'voluntary'
        AND to_regprocedure('public.player_voluntary_contract_release(text)') IS NOT NULL THEN
    -- Run as system path: call overflow MV if voluntary RPC is owner-gated only.
    -- Prefer dedicated overflow-style release when voluntary needs auth.uid owner.
    BEGIN
      PERFORM set_config('gpsl.bypass_owner_release_check', 'on', true);
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
    IF to_regprocedure('public.club_release_player_voluntary_overflow(text,text)') IS NOT NULL THEN
      v_result := public.club_release_player_voluntary_overflow(v_club, v_intent.release_player_id);
    ELSE
      v_result := public.club_release_player_mv_overflow(v_club, v_intent.release_player_id);
      v_result := v_result || jsonb_build_object('release_kind_requested', 'voluntary');
    END IF;
  ELSIF v_intent.release_kind = 'new_owner'
        AND to_regprocedure('public.player_new_owner_release(text)') IS NOT NULL THEN
    v_result := public.club_release_player_mv_overflow(v_club, v_intent.release_player_id);
    v_result := v_result || jsonb_build_object('release_kind_requested', 'new_owner');
  ELSE
    v_result := public.club_release_player_mv_overflow(v_club, v_intent.release_player_id);
  END IF;

  DELETE FROM public.club_signing_release_intent WHERE id = v_intent.id;

  RETURN jsonb_build_object(
    'applied', true,
    'release_player_id', v_intent.release_player_id,
    'release_kind', v_intent.release_kind,
    'result', v_result
  );
END;
$$;

-- Prefer nominated release on overflow after signing
DO $ov$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  IF to_regprocedure('public.enforce_squad_overflow_after_signing(text,text)') IS NULL THEN
    RETURN;
  END IF;
  v_def := replace(
    pg_get_functiondef('public.enforce_squad_overflow_after_signing(text,text)'::regprocedure),
    E'\r\n', E'\n'
  );
  IF position('club_apply_signing_release_intent' IN v_def) > 0 THEN
    RETURN;
  END IF;

  v_old := replace($old$  IF v_total <= public.squad_max_size() THEN
    RETURN jsonb_build_object('released', false, 'squad_total', v_total);
  END IF;

  v_release := public.pick_squad_overflow_release_player(v_club, p_new_player_id);
$old$, E'\r\n', E'\n');

  v_new := replace($new$  IF v_total <= public.squad_max_size() THEN
    RETURN jsonb_build_object('released', false, 'squad_total', v_total);
  END IF;

  IF to_regprocedure('public.club_apply_signing_release_intent(text,text)') IS NOT NULL THEN
    v_result := public.club_apply_signing_release_intent(v_club, p_new_player_id);
    IF coalesce((v_result->>'applied')::boolean, false) THEN
      RETURN coalesce(v_result->'result', '{}'::jsonb) || jsonb_build_object(
        'released', true,
        'squad_total_before', v_total,
        'nominated_release', true
      );
    END IF;
  END IF;

  v_release := public.pick_squad_overflow_release_player(v_club, p_new_player_id);
$new$, E'\r\n', E'\n');

  IF position(v_old IN v_def) = 0 THEN
    RAISE NOTICE 'overflow intent inject point not found';
    RETURN;
  END IF;

  -- ensure v_result declared
  IF position('v_result   jsonb;' IN v_def) = 0 AND position('v_result jsonb;' IN v_def) = 0 THEN
    v_def := replace(
      v_def,
      'v_teams    text[];',
      'v_teams    text[];' || E'\n  v_result   jsonb;'
    );
  END IF;

  EXECUTE replace(v_def, v_old, v_new);
END;
$ov$;

-- ---------------------------------------------------------------------------
-- Owners Shop: foreign release packs (apply immediately, no inventory)
-- ---------------------------------------------------------------------------
ALTER TABLE public.owners_shop_items
  DROP CONSTRAINT IF EXISTS owners_shop_items_prize_type_check;
ALTER TABLE public.owners_shop_items
  ADD CONSTRAINT owners_shop_items_prize_type_check
  CHECK (prize_type = ANY (ARRAY[
    'medical_token', 'fee_discount', 'appeal_card', 'draft_token',
    'agent_bribe', 'winner_medal', 'foreign_release_pack'
  ]));

ALTER TABLE public.owners_shop_items
  DROP CONSTRAINT IF EXISTS owners_shop_items_param_check;
ALTER TABLE public.owners_shop_items
  ADD CONSTRAINT owners_shop_items_param_check
  CHECK (
    (prize_type = 'medical_token' AND param_int IN (2, 4, 6, 8, 10))
    OR (prize_type = 'fee_discount' AND param_int > 0 AND param_int <= 50)
    OR (prize_type = 'appeal_card' AND param_int IS NULL)
    OR (prize_type = 'draft_token' AND (param_int IS NULL OR param_int > 0))
    OR (prize_type = 'agent_bribe' AND param_int IS NULL)
    OR (prize_type = 'winner_medal' AND param_int IS NULL)
    OR (prize_type = 'foreign_release_pack' AND param_int IN (1, 2, 3))
  );

ALTER TABLE public.owners_shop_sections
  DROP CONSTRAINT IF EXISTS owners_shop_sections_theme_key_check;
ALTER TABLE public.owners_shop_sections
  ADD CONSTRAINT owners_shop_sections_theme_key_check
  CHECK (theme_key = ANY (ARRAY[
    'medical', 'discipline', 'default', 'coming', 'shady', 'releases'
  ]));

INSERT INTO public.owners_shop_sections (code, label, kicker, intro, theme_key, sort_order, is_active)
SELECT
  'squad_releases',
  'Squad releases',
  'Foreign slots',
  'Buy extra foreign-sale slots for the season (max +3 slots purchased this season). Applies immediately — not club inventory.',
  'releases',
  45,
  true
WHERE NOT EXISTS (
  SELECT 1 FROM public.owners_shop_sections s WHERE s.code = 'squad_releases'
);

UPDATE public.owners_shop_sections
SET label = 'Squad releases',
    kicker = 'Foreign slots',
    intro = 'Buy extra foreign-sale slots for the season (max +3 slots purchased this season). Applies immediately — not club inventory.',
    theme_key = 'releases',
    sort_order = 45,
    is_active = true
WHERE code = 'squad_releases';

INSERT INTO public.owners_shop_items (
  section_id, sku_code, title, description, price, prize_type, param_int,
  quantity_granted, badge_label, sort_order, is_active
)
SELECT
  s.id,
  v.sku,
  v.title,
  v.description,
  v.price,
  'foreign_release_pack',
  v.n,
  1,
  v.badge,
  v.sort_order,
  true
FROM public.owners_shop_sections s
CROSS JOIN (
  VALUES
    ('foreign_release_1', 'Foreign release +1', 'Adds 1 foreign-sale slot this season. Season purchase cap: +3 slots.', 25000, 1, '+1', 10),
    ('foreign_release_2', 'Foreign release +2', 'Adds 2 foreign-sale slots this season. Season purchase cap: +3 slots.', 40000, 2, '+2', 20),
    ('foreign_release_3', 'Foreign release +3', 'Adds 3 foreign-sale slots this season (fills the +3 purchase cap).', 60000, 3, '+3', 30)
) AS v(sku, title, description, price, n, badge, sort_order)
WHERE s.code = 'squad_releases'
ON CONFLICT (sku_code) DO UPDATE
  SET title = EXCLUDED.title,
      description = EXCLUDED.description,
      price = EXCLUDED.price,
      prize_type = EXCLUDED.prize_type,
      param_int = EXCLUDED.param_int,
      badge_label = EXCLUDED.badge_label,
      is_active = true,
      section_id = EXCLUDED.section_id;

CREATE OR REPLACE FUNCTION public.club_grant_foreign_release_slots(
  p_club text,
  p_count int
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_club text := btrim(p_club);
  v_n int := greatest(0, least(3, coalesce(p_count, 0)));
  v_purchased int;
  v_remaining int;
  v_room int;
BEGIN
  IF v_club = '' OR v_n <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'bad_args');
  END IF;

  SELECT coalesce(foreign_interest_purchased_season, 0),
         coalesce(foreign_interest_remaining, 0)
  INTO v_purchased, v_remaining
  FROM public."Clubs"
  WHERE "ShortName" = v_club
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_club');
  END IF;

  v_room := greatest(0, 3 - v_purchased);
  IF v_n > v_room THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'season_purchase_cap',
      'purchasable', v_room,
      'detail', format('Only %s extra foreign release(s) can still be bought this season.', v_room)
    );
  END IF;

  UPDATE public."Clubs"
  SET foreign_interest_purchased_season = foreign_interest_purchased_season + v_n,
      foreign_interest_remaining = foreign_interest_remaining + v_n
  WHERE "ShortName" = v_club
  RETURNING foreign_interest_purchased_season, foreign_interest_remaining
  INTO v_purchased, v_remaining;

  RETURN jsonb_build_object(
    'ok', true,
    'granted', v_n,
    'foreign_interest_purchased_season', v_purchased,
    'foreign_interest_remaining', v_remaining
  );
END;
$$;

-- Patch owners_shop_buy to apply foreign_release_pack immediately
DO $shop$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  IF to_regprocedure('public.owners_shop_buy(bigint)') IS NULL THEN
    RETURN;
  END IF;
  v_def := replace(pg_get_functiondef('public.owners_shop_buy(bigint)'::regprocedure), E'\r\n', E'\n');
  IF position('foreign_release_pack' IN v_def) > 0 THEN
    RETURN;
  END IF;

  v_old := replace($old$  FOR v_i IN 1..v_item.quantity_granted LOOP
    v_inv_id := public.prize_grant_inventory_item(
$old$, E'\r\n', E'\n');

  IF position(v_old IN v_def) = 0 THEN
    RAISE NOTICE 'owners_shop_buy: grant loop not found';
    RETURN;
  END IF;

  v_new := replace($new$  IF v_item.prize_type = 'foreign_release_pack' THEN
    DECLARE
      v_grant jsonb;
      v_slots int := greatest(1, least(3, coalesce(v_item.param_int, 1)));
    BEGIN
      v_grant := public.club_grant_foreign_release_slots(v_club, v_slots);
      IF NOT coalesce((v_grant->>'ok')::boolean, false) THEN
        RAISE EXCEPTION '%', coalesce(v_grant->>'detail', v_grant->>'reason', 'Could not grant foreign release slots');
      END IF;
      SELECT balance INTO v_bal FROM public.owner_wallets WHERE owner_id = v_uid;
      RETURN jsonb_build_object(
        'ok', true,
        'item_id', v_item.id,
        'sku_code', v_item.sku_code,
        'prize_type', v_item.prize_type,
        'param_int', v_item.param_int,
        'club_short_name', v_club,
        'owner_balance', v_bal,
        'ledger_id', v_ledger_id,
        'foreign_release_grant', v_grant
      );
    END;
  END IF;

  FOR v_i IN 1..v_item.quantity_granted LOOP
    v_inv_id := public.prize_grant_inventory_item(
$new$, E'\r\n', E'\n');

  -- Nested DECLARE inside IF is invalid in plpgsql function body like this.
  -- Use a simpler REPLACE without nested block.
  v_new := replace($new2$  IF v_item.prize_type = 'foreign_release_pack' THEN
    -- handled below via club_grant; skip inventory
    NULL;
  END IF;

  IF v_item.prize_type = 'foreign_release_pack' THEN
    IF NOT coalesce((public.club_grant_foreign_release_slots(
      v_club, greatest(1, least(3, coalesce(v_item.param_int, 1)))
    )->>'ok')::boolean, false) THEN
      RAISE EXCEPTION 'Could not grant foreign release slots (season purchase cap is +3)';
    END IF;
    SELECT balance INTO v_bal FROM public.owner_wallets WHERE owner_id = v_uid;
    RETURN jsonb_build_object(
      'ok', true,
      'item_id', v_item.id,
      'sku_code', v_item.sku_code,
      'prize_type', v_item.prize_type,
      'param_int', v_item.param_int,
      'club_short_name', v_club,
      'owner_balance', v_bal,
      'ledger_id', v_ledger_id,
      'foreign_slots_granted', greatest(1, least(3, coalesce(v_item.param_int, 1)))
    );
  END IF;

  FOR v_i IN 1..v_item.quantity_granted LOOP
    v_inv_id := public.prize_grant_inventory_item(
$new2$, E'\r\n', E'\n');

  EXECUTE replace(v_def, v_old, v_new);
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'owners_shop_buy foreign_release_pack patch failed: %', SQLERRM;
END;
$shop$;

-- Cleaner dedicated buy path if string patch failed
CREATE OR REPLACE FUNCTION public.owners_shop_buy_foreign_release_pack(p_item_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_club text;
  v_item public.owners_shop_items%ROWTYPE;
  v_bal numeric(14, 2);
  v_ledger_id bigint;
  v_season_id bigint;
  v_grant jsonb;
  v_slots int;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not signed in';
  END IF;
  SELECT * INTO v_item FROM public.owners_shop_items
  WHERE id = p_item_id AND is_active = true;
  IF NOT FOUND OR v_item.prize_type IS DISTINCT FROM 'foreign_release_pack' THEN
    RAISE EXCEPTION 'Foreign release pack not available';
  END IF;
  v_club := public.my_club_shortname();
  IF v_club IS NULL OR v_club = '' THEN
    RAISE EXCEPTION 'No club linked';
  END IF;
  PERFORM public.owner_wallet_ensure(v_uid);
  SELECT balance INTO v_bal FROM public.owner_wallets WHERE owner_id = v_uid FOR UPDATE;
  IF coalesce(v_bal, 0) < v_item.price THEN
    RAISE EXCEPTION 'Insufficient owner balance';
  END IF;
  SELECT id INTO v_season_id FROM public.competition_seasons
  WHERE is_current = true ORDER BY id DESC LIMIT 1;

  v_slots := greatest(1, least(3, coalesce(v_item.param_int, 1)));

  -- Pre-check purchase cap (no writes) so we don't debit then fail.
  IF (
    SELECT greatest(0, 3 - coalesce(c.foreign_interest_purchased_season, 0))
    FROM public."Clubs" c WHERE c."ShortName" = v_club
  ) < v_slots THEN
    RAISE EXCEPTION 'Season purchase cap is +3 foreign releases';
  END IF;

  v_ledger_id := public._post_owner_ledger_internal(
    v_uid,
    'shop_purchase',
    -abs(v_item.price),
    format('Owners Shop — %s → %s', v_item.title, v_club),
    jsonb_build_object(
      'source', 'owners_shop_buy_foreign_release_pack',
      'item_id', v_item.id,
      'sku_code', v_item.sku_code,
      'club_short_name', v_club,
      'prize_type', v_item.prize_type,
      'param_int', v_item.param_int
    ),
    v_season_id
  );

  v_grant := public.club_grant_foreign_release_slots(v_club, v_slots);
  IF NOT coalesce((v_grant->>'ok')::boolean, false) THEN
    RAISE EXCEPTION '%', coalesce(v_grant->>'detail', 'Could not grant foreign release slots');
  END IF;

  SELECT balance INTO v_bal FROM public.owner_wallets WHERE owner_id = v_uid;
  RETURN jsonb_build_object(
    'ok', true,
    'item_id', v_item.id,
    'sku_code', v_item.sku_code,
    'owner_balance', v_bal,
    'ledger_id', v_ledger_id,
    'grant', v_grant
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.foreign_release_window_key(timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.foreign_release_compensation_rate(text, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.club_release_slot_options(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.club_set_signing_release_intent(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.club_clear_signing_release_intent(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.owners_shop_buy_foreign_release_pack(bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.club_grant_foreign_release_slots(text, int)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.club_grant_foreign_release_slots(text, int)
  TO service_role;

NOTIFY pgrst, 'reload schema';

SELECT jsonb_build_object(
  'remaining_sample', (
    SELECT jsonb_agg(jsonb_build_object(
      'club', c."ShortName",
      'remaining', c.foreign_interest_remaining,
      'purchased', c.foreign_interest_purchased_season
    ))
    FROM (
      SELECT * FROM public."Clubs"
      WHERE "ShortName" <> 'FOREIGN'
      ORDER BY "ShortName"
      LIMIT 5
    ) c
  ),
  'shop_skus', (
    SELECT jsonb_agg(sku_code ORDER BY sort_order)
    FROM public.owners_shop_items
    WHERE prize_type = 'foreign_release_pack'
  ),
  'intent_table', to_regclass('public.club_signing_release_intent') IS NOT NULL
) AS report;
