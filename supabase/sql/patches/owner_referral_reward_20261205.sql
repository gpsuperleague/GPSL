-- Bring in an owner: nominate at join, take a club, complete one full season →
-- ₿10,000 owner credits to the nominator (personal wallet). Safe re-run.

CREATE TABLE IF NOT EXISTS public.gpsl_owner_referrals (
  id bigserial PRIMARY KEY,
  brought_by_owner_id uuid NOT NULL REFERENCES auth.users (id),
  new_owner_id uuid NOT NULL REFERENCES auth.users (id),
  named_at timestamptz NOT NULL DEFAULT now(),
  named_by_owner_id uuid NOT NULL REFERENCES auth.users (id),
  club_short_name text,
  club_taken_at timestamptz,
  qualifying_season_id bigint REFERENCES public.competition_seasons (id),
  awaits_next_season boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'named'
    CHECK (status IN ('named', 'has_club', 'left_early', 'paid')),
  paid_at timestamptz,
  paid_amount numeric(14, 2),
  paid_ledger_id bigint,
  paid_season_id bigint REFERENCES public.competition_seasons (id),
  note text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gpsl_owner_referrals_new_owner_unique UNIQUE (new_owner_id),
  CONSTRAINT gpsl_owner_referrals_not_self CHECK (brought_by_owner_id <> new_owner_id)
);

CREATE INDEX IF NOT EXISTS gpsl_owner_referrals_bringer_idx
  ON public.gpsl_owner_referrals (brought_by_owner_id, named_at DESC);
CREATE INDEX IF NOT EXISTS gpsl_owner_referrals_season_idx
  ON public.gpsl_owner_referrals (qualifying_season_id, status);

ALTER TABLE public.gpsl_owner_referrals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gpsl_owner_referrals_select_own ON public.gpsl_owner_referrals;
CREATE POLICY gpsl_owner_referrals_select_own
  ON public.gpsl_owner_referrals
  FOR SELECT
  TO authenticated
  USING (
    brought_by_owner_id = auth.uid()
    OR new_owner_id = auth.uid()
    OR public.is_gpsl_admin_or_mod()
  );

CREATE OR REPLACE FUNCTION public.owner_referral_reward_amount()
RETURNS numeric
LANGUAGE sql
IMMUTABLE
AS $function$
  SELECT 10000::numeric;
$function$;

CREATE OR REPLACE FUNCTION public.owner_referral_has_ever_owned_club(p_owner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT
    EXISTS (
      SELECT 1 FROM public."Clubs" c
      WHERE c.owner_id = p_owner_id
        AND upper(c."ShortName") <> 'FOREIGN'
    )
    OR EXISTS (
      SELECT 1 FROM public.gpsl_owner_registry r
      WHERE r.owner_id = p_owner_id
        AND nullif(btrim(r.last_club_short_name), '') IS NOT NULL
    )
    OR EXISTS (
      SELECT 1 FROM public.gpsl_owner_referrals x
      WHERE x.new_owner_id = p_owner_id
        AND x.club_taken_at IS NOT NULL
    );
$function$;

CREATE OR REPLACE FUNCTION public.owner_referral_resolve_qualifying_season(p_taken_at timestamptz)
RETURNS TABLE (season_id bigint, awaits_next boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_cur public.competition_seasons;
  v_next bigint;
BEGIN
  SELECT * INTO v_cur
  FROM public.competition_seasons s
  WHERE s.is_current = true
  ORDER BY s.id DESC
  LIMIT 1;

  IF NOT FOUND THEN
    season_id := NULL;
    awaits_next := true;
    RETURN NEXT;
    RETURN;
  END IF;

  -- Mid / active season: this season does not count; the next full season does.
  IF v_cur.status = 'active'
     AND v_cur.started_at IS NOT NULL
     AND p_taken_at >= v_cur.started_at
     AND v_cur.ended_at IS NULL THEN
    SELECT s.id INTO v_next
    FROM public.competition_seasons s
    WHERE s.id > v_cur.id
    ORDER BY s.id
    LIMIT 1;
    IF v_next IS NULL THEN
      season_id := NULL;
      awaits_next := true;
    ELSE
      season_id := v_next;
      awaits_next := false;
    END IF;
    RETURN NEXT;
    RETURN;
  END IF;

  -- Pre-season / before kick-off: the current season is the full season that counts.
  season_id := v_cur.id;
  awaits_next := false;
  RETURN NEXT;
END;
$function$;

CREATE OR REPLACE FUNCTION public.owner_referral_mark_club_taken(
  p_owner_id uuid,
  p_club text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_row public.gpsl_owner_referrals;
  v_q record;
  v_club text := upper(nullif(btrim(p_club), ''));
BEGIN
  IF p_owner_id IS NULL OR v_club IS NULL OR v_club = 'FOREIGN' THEN
    RETURN;
  END IF;

  SELECT * INTO v_row
  FROM public.gpsl_owner_referrals r
  WHERE r.new_owner_id = p_owner_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF v_row.status = 'paid' THEN
    RETURN;
  END IF;
  IF v_row.club_taken_at IS NOT NULL THEN
    -- Already had a first club; keep first take for qualifying.
    UPDATE public.gpsl_owner_referrals
    SET status = CASE WHEN status = 'left_early' THEN 'has_club' ELSE status END,
        updated_at = now()
    WHERE id = v_row.id AND status = 'left_early';
    RETURN;
  END IF;

  SELECT * INTO v_q FROM public.owner_referral_resolve_qualifying_season(now());

  UPDATE public.gpsl_owner_referrals
  SET club_short_name = v_club,
      club_taken_at = now(),
      qualifying_season_id = v_q.season_id,
      awaits_next_season = coalesce(v_q.awaits_next, false),
      status = 'has_club',
      updated_at = now()
  WHERE id = v_row.id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.owner_referral_on_clubs_owner_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.owner_id IS NOT NULL
       AND NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
      PERFORM public.owner_referral_mark_club_taken(NEW.owner_id, NEW."ShortName");
    END IF;
    IF OLD.owner_id IS NOT NULL
       AND NEW.owner_id IS DISTINCT FROM OLD.owner_id
       AND NEW.owner_id IS NULL THEN
      UPDATE public.gpsl_owner_referrals r
      SET status = CASE
            WHEN r.status IN ('named', 'has_club') THEN 'left_early'
            ELSE r.status
          END,
          updated_at = now()
      WHERE r.new_owner_id = OLD.owner_id
        AND r.status IN ('named', 'has_club')
        AND NOT EXISTS (
          SELECT 1 FROM public."Clubs" c
          WHERE c.owner_id = OLD.owner_id
            AND upper(c."ShortName") <> 'FOREIGN'
            AND coalesce(c.is_archived, false) = false
        );
    END IF;
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.owner_id IS NOT NULL THEN
      PERFORM public.owner_referral_mark_club_taken(NEW.owner_id, NEW."ShortName");
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_owner_referral_clubs ON public."Clubs";
CREATE TRIGGER trg_owner_referral_clubs
  AFTER INSERT OR UPDATE OF owner_id ON public."Clubs"
  FOR EACH ROW
  EXECUTE FUNCTION public.owner_referral_on_clubs_owner_change();

-- When a new season becomes current, attach awaiting referrals to it.
CREATE OR REPLACE FUNCTION public.owner_referral_attach_next_season(p_season_id bigint)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_n integer := 0;
BEGIN
  IF p_season_id IS NULL THEN
    RETURN 0;
  END IF;
  UPDATE public.gpsl_owner_referrals r
  SET qualifying_season_id = p_season_id,
      awaits_next_season = false,
      updated_at = now()
  WHERE r.awaits_next_season = true
    AND r.qualifying_season_id IS NULL
    AND r.status IN ('named', 'has_club', 'left_early')
    AND r.club_taken_at IS NOT NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$function$;

CREATE OR REPLACE FUNCTION public.owner_referral_nominate(p_new_owner_tag text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_tag text := nullif(btrim(p_new_owner_tag), '');
  v_new uuid;
  v_new_tag text;
  v_id bigint;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in first';
  END IF;
  IF v_tag IS NULL THEN
    RAISE EXCEPTION 'Enter the new owner’s tag';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public."Clubs" c
    WHERE c.owner_id = v_uid
      AND upper(c."ShortName") <> 'FOREIGN'
      AND coalesce(c.is_archived, false) = false
  ) AND NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Only current club owners can bring someone in';
  END IF;

  SELECT r.owner_id, public.owner_registry_resolve_tag(r.owner_id)
  INTO v_new, v_new_tag
  FROM public.gpsl_owner_registry r
  WHERE lower(public.owner_registry_resolve_tag(r.owner_id)) = lower(v_tag)
  LIMIT 1;

  IF v_new IS NULL THEN
    RAISE EXCEPTION 'No owner found with that tag';
  END IF;
  IF v_new = v_uid THEN
    RAISE EXCEPTION 'You cannot name yourself';
  END IF;
  IF public.owner_referral_has_ever_owned_club(v_new) THEN
    RAISE EXCEPTION 'That person has already owned a club — they do not count';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.gpsl_owner_referrals x WHERE x.new_owner_id = v_new
  ) THEN
    RAISE EXCEPTION 'Someone has already named that owner';
  END IF;

  INSERT INTO public.gpsl_owner_referrals (
    brought_by_owner_id, new_owner_id, named_by_owner_id, status
  ) VALUES (
    v_uid, v_new, v_uid, 'named'
  )
  RETURNING id INTO v_id;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_id,
    'new_owner_tag', coalesce(v_new_tag, v_tag),
    'reward', public.owner_referral_reward_amount()
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.owner_referral_list_mine()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'reward', public.owner_referral_reward_amount(),
    'rows', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', r.id,
        'new_owner_tag', public.owner_registry_resolve_tag(r.new_owner_id),
        'named_at', r.named_at,
        'club', r.club_short_name,
        'club_taken_at', r.club_taken_at,
        'qualifying_season_id', r.qualifying_season_id,
        'qualifying_season_label', s.label,
        'awaits_next_season', r.awaits_next_season,
        'status', r.status,
        'paid_at', r.paid_at,
        'paid_amount', r.paid_amount,
        'still_has_club', EXISTS (
          SELECT 1 FROM public."Clubs" c
          WHERE c.owner_id = r.new_owner_id
            AND upper(c."ShortName") <> 'FOREIGN'
            AND coalesce(c.is_archived, false) = false
        )
      ) ORDER BY r.named_at DESC)
      FROM public.gpsl_owner_referrals r
      LEFT JOIN public.competition_seasons s ON s.id = r.qualifying_season_id
      WHERE r.brought_by_owner_id = v_uid
    ), '[]'::jsonb)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_owner_referral_list()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF NOT public.is_gpsl_admin_or_mod() THEN
    RAISE EXCEPTION 'Staff only';
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', r.id,
      'brought_by_tag', public.owner_registry_resolve_tag(r.brought_by_owner_id),
      'brought_by_owner_id', r.brought_by_owner_id,
      'new_owner_tag', public.owner_registry_resolve_tag(r.new_owner_id),
      'new_owner_id', r.new_owner_id,
      'named_at', r.named_at,
      'club', r.club_short_name,
      'club_taken_at', r.club_taken_at,
      'qualifying_season_id', r.qualifying_season_id,
      'qualifying_season_label', s.label,
      'awaits_next_season', r.awaits_next_season,
      'status', r.status,
      'paid_at', r.paid_at,
      'paid_amount', r.paid_amount,
      'still_has_club', EXISTS (
        SELECT 1 FROM public."Clubs" c
        WHERE c.owner_id = r.new_owner_id
          AND upper(c."ShortName") <> 'FOREIGN'
          AND coalesce(c.is_archived, false) = false
      )
    ) ORDER BY r.named_at DESC)
    FROM public.gpsl_owner_referrals r
    LEFT JOIN public.competition_seasons s ON s.id = r.qualifying_season_id
  ), '[]'::jsonb);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_owner_referral_settle_season(p_season_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_season public.competition_seasons;
  v_row public.gpsl_owner_referrals;
  v_paid integer := 0;
  v_skipped integer := 0;
  v_left integer := 0;
  v_amount numeric := public.owner_referral_reward_amount();
  v_ledger bigint;
  v_has_club boolean;
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;

  SELECT * INTO v_season FROM public.competition_seasons WHERE id = p_season_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Season not found';
  END IF;
  IF v_season.ended_at IS NULL
     AND coalesce(v_season.status, '') NOT IN ('complete', 'completed', 'ended')
     AND v_season.is_current = true THEN
    RAISE EXCEPTION 'Settle only after that season has ended';
  END IF;

  PERFORM public.owner_referral_attach_next_season(p_season_id);

  FOR v_row IN
    SELECT * FROM public.gpsl_owner_referrals r
    WHERE r.qualifying_season_id = p_season_id
      AND r.status IN ('has_club', 'left_early', 'named')
      AND r.club_taken_at IS NOT NULL
    FOR UPDATE
  LOOP
    v_has_club := EXISTS (
      SELECT 1 FROM public."Clubs" c
      WHERE c.owner_id = v_row.new_owner_id
        AND upper(c."ShortName") <> 'FOREIGN'
        AND coalesce(c.is_archived, false) = false
    );

    IF NOT v_has_club THEN
      UPDATE public.gpsl_owner_referrals
      SET status = 'left_early', updated_at = now()
      WHERE id = v_row.id AND status <> 'paid';
      v_left := v_left + 1;
      CONTINUE;
    END IF;

    IF v_row.status = 'paid' THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    v_ledger := public._post_owner_ledger_internal(
      v_row.brought_by_owner_id,
      'owner_referral_reward',
      v_amount,
      format(
        'Brought in %s — full season %s',
        coalesce(public.owner_registry_resolve_tag(v_row.new_owner_id), 'owner'),
        coalesce(v_season.label, p_season_id::text)
      ),
      jsonb_build_object(
        'referral_id', v_row.id,
        'new_owner_id', v_row.new_owner_id,
        'season_id', p_season_id
      ),
      p_season_id,
      true
    );

    UPDATE public.gpsl_owner_referrals
    SET status = 'paid',
        paid_at = now(),
        paid_amount = v_amount,
        paid_ledger_id = v_ledger,
        paid_season_id = p_season_id,
        updated_at = now()
    WHERE id = v_row.id;

    BEGIN
      PERFORM public.owner_inbox_send(
        'owner_referral_reward',
        'Bring-in reward — ₿' || to_char(v_amount, 'FM999,999,990'),
        format(
          'You brought in %s. They took a club and stayed through a full season. ₿%s owner credits are in your personal wallet.',
          coalesce(public.owner_registry_resolve_tag(v_row.new_owner_id), 'that owner'),
          to_char(v_amount, 'FM999,999,990')
        ),
        NULL,
        v_row.brought_by_owner_id,
        NULL, NULL, NULL, NULL,
        'owners_bank.html',
        'owner_referral_paid:' || v_row.id::text,
        NULL,
        p_season_id,
        NULL
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;

    v_paid := v_paid + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'season_id', p_season_id,
    'paid', v_paid,
    'left_early', v_left,
    'skipped', v_skipped,
    'amount_each', v_amount
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.owner_referral_nominate(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.owner_referral_list_mine() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_owner_referral_list() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_owner_referral_settle_season(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_referral_nominate(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.owner_referral_list_mine() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_owner_referral_list() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_owner_referral_settle_season(bigint) TO authenticated;

NOTIFY pgrst, 'reload schema';
