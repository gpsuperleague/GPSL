-- Flip bring-in: the incoming owner names who brought them in.
-- Owner wallets stay on owner_id (clubless balances retained). Safe re-run.

DROP FUNCTION IF EXISTS public.owner_referral_nominate(text);

CREATE OR REPLACE FUNCTION public.owner_referral_nominate(p_brought_by_tag text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_tag text := nullif(btrim(p_brought_by_tag), '');
  v_bringer uuid;
  v_bringer_tag text;
  v_id bigint;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in first';
  END IF;
  IF v_tag IS NULL THEN
    RAISE EXCEPTION 'Enter the Discord tag of who brought you in';
  END IF;

  -- Incoming owner only — must not already own / have owned a club.
  IF public.owner_referral_has_ever_owned_club(v_uid) THEN
    RAISE EXCEPTION 'You already have (or had) a club — bring-in cannot be set now';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.gpsl_owner_referrals x WHERE x.new_owner_id = v_uid
  ) THEN
    RAISE EXCEPTION 'You already named who brought you in';
  END IF;

  SELECT r.owner_id, public.owner_registry_resolve_tag(r.owner_id)
  INTO v_bringer, v_bringer_tag
  FROM public.gpsl_owner_registry r
  WHERE lower(public.owner_registry_resolve_tag(r.owner_id)) = lower(v_tag)
  LIMIT 1;

  IF v_bringer IS NULL THEN
    RAISE EXCEPTION 'No owner found with that tag';
  END IF;
  IF v_bringer = v_uid THEN
    RAISE EXCEPTION 'You cannot name yourself';
  END IF;

  -- Bringer should be a real GPSL member (registry is enough; club optional).
  PERFORM public.owner_wallet_ensure(v_bringer);
  PERFORM public.owner_wallet_ensure(v_uid);

  INSERT INTO public.gpsl_owner_referrals (
    brought_by_owner_id, new_owner_id, named_by_owner_id, status
  ) VALUES (
    v_bringer, v_uid, v_uid, 'named'
  )
  RETURNING id INTO v_id;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_id,
    'brought_by_tag', coalesce(v_bringer_tag, v_tag),
    'reward', public.owner_referral_reward_amount()
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.owner_referral_my_nomination()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.gpsl_owner_referrals;
  v_season_label text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  SELECT * INTO v_row
  FROM public.gpsl_owner_referrals r
  WHERE r.new_owner_id = v_uid;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'named', false,
      'can_name', NOT public.owner_referral_has_ever_owned_club(v_uid),
      'reward', public.owner_referral_reward_amount()
    );
  END IF;

  SELECT s.label INTO v_season_label
  FROM public.competition_seasons s
  WHERE s.id = v_row.qualifying_season_id;

  RETURN jsonb_build_object(
    'ok', true,
    'named', true,
    'can_name', false,
    'reward', public.owner_referral_reward_amount(),
    'brought_by_tag', public.owner_registry_resolve_tag(v_row.brought_by_owner_id),
    'named_at', v_row.named_at,
    'club', v_row.club_short_name,
    'club_taken_at', v_row.club_taken_at,
    'qualifying_season_id', v_row.qualifying_season_id,
    'qualifying_season_label', v_season_label,
    'awaits_next_season', v_row.awaits_next_season,
    'status', v_row.status,
    'paid_at', v_row.paid_at,
    'paid_amount', v_row.paid_amount
  );
END;
$function$;

-- Settle: ensure bringer wallet exists even if they currently have no club.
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

    PERFORM public.owner_wallet_ensure(v_row.brought_by_owner_id);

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
          'You brought in %s. They took a club and stayed through a full season. ₿%s owner credits are in your personal wallet — yours even without a club.',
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
REVOKE ALL ON FUNCTION public.owner_referral_my_nomination() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_referral_nominate(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.owner_referral_my_nomination() TO authenticated;

NOTIFY pgrst, 'reload schema';
