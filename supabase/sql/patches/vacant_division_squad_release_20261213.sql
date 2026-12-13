-- Ownerless division clubs that still held a squad: LEV, LIL, LIV, PSG, CVI.
-- Releases players (no fee, no transfer-history row) and the manager (no payout).
-- Posts ONE adjustment per club that nets transfer fees still sitting in the cash
-- position after the last handpick starting-balance reset. Income, expenses,
-- stadium fees, manager signing fees, loans and every prior ledger row stay.
-- No central-bank leg. No other club is written.
-- Already applied live on 13 Dec 2026. Idempotent. Do not paste again.

CREATE TEMP TABLE IF NOT EXISTS vacant_release_out (
  club text,
  players int,
  manager text,
  balance_before numeric,
  transfer_net numeric,
  balance_after numeric,
  ledger_id bigint
);
TRUNCATE vacant_release_out;

DO $vacant$
DECLARE
  v_club text;
  v_clubs text[] := ARRAY['LEV', 'LIL', 'LIV', 'PSG', 'CVI'];
  v_types text[] := ARRAY[
    'transfer_sale',
    'transfer_purchase',
    'transfer_agent_fee',
    'transfer_foreign_sale',
    'transfer_overflow_release',
    'special_auction_fee',
    'contract_expiry_compensation',
    'new_owner_release'
  ];
  v_owner uuid;
  v_fin_name text;
  v_before numeric;
  v_reset_at timestamptz;
  v_net numeric;
  v_offset numeric;
  v_already boolean;
  v_ledger bigint;
  v_released jsonb;
  v_players int;
  v_mgr text;
  v_mgr_id bigint;
  v_after numeric;
  v_other int;
BEGIN
  PERFORM set_config('statement_timeout', '120s', true);

  IF to_regprocedure('public.admin_club_release_squad(text)') IS NULL THEN
    RAISE EXCEPTION 'admin_club_release_squad(text) is not installed';
  END IF;
  IF to_regprocedure(
    'public.post_club_ledger(text,text,numeric,text,jsonb,bigint,bigint,boolean,boolean)'
  ) IS NULL THEN
    RAISE EXCEPTION 'post_club_ledger signature is not the expected one';
  END IF;

  CREATE TEMP TABLE _vacant_before ON COMMIT DROP AS
  SELECT club_name, balance
  FROM public."Club_Finances";

  FOREACH v_club IN ARRAY v_clubs
  LOOP
    SELECT c.owner_id
    INTO v_owner
    FROM public."Clubs" c
    WHERE c."ShortName" = v_club
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Club % is missing', v_club;
    END IF;
    IF v_owner IS NOT NULL THEN
      RAISE EXCEPTION 'Club % has an owner — refused', v_club;
    END IF;

    SELECT f.club_name, coalesce(f.balance, 0)
    INTO v_fin_name, v_before
    FROM public."Club_Finances" f
    WHERE upper(f.club_name) = v_club
    FOR UPDATE;

    IF v_fin_name IS NULL THEN
      RAISE EXCEPTION 'No Club_Finances row for %', v_club;
    END IF;

    SELECT EXISTS (
      SELECT 1
      FROM public.competition_finance_ledger l
      WHERE upper(l.club_short_name) = v_club
        AND coalesce(l.metadata->>'kind', '') = 'vacant_squad_transfer_balance'
    )
    INTO v_already;

    v_released := public.admin_club_release_squad(v_club);

    v_net := 0;
    v_offset := 0;
    v_ledger := NULL;

    IF NOT v_already THEN
      SELECT max(l.created_at)
      INTO v_reset_at
      FROM public.competition_finance_ledger l
      WHERE upper(l.club_short_name) = v_club
        AND l.entry_type = 'adjustment'
        AND coalesce(l.metadata->>'kind', '') = 'takeover_starting_balance';

      SELECT coalesce(sum(l.amount), 0)
      INTO v_net
      FROM public.competition_finance_ledger l
      WHERE upper(l.club_short_name) = v_club
        AND l.entry_type = ANY (v_types)
        AND (v_reset_at IS NULL OR l.created_at > v_reset_at);

      v_offset := -v_net;
      IF v_offset <> 0 THEN
        v_ledger := public.post_club_ledger(
          v_fin_name,
          'adjustment',
          v_offset,
          'Vacant club — prior transfer fees balanced to zero ahead of a new owner. Season income and expenses kept. No ledger rows removed.',
          jsonb_build_object(
            'source', 'vacant_squad_release',
            'kind', 'vacant_squad_transfer_balance',
            'club', v_club,
            'transfer_net', v_net,
            'balance_before', v_before,
            'balanced_after_reset_at', v_reset_at,
            'bank_leg', false,
            'note', 'Club-only contra. Other clubs, the central bank, and non-transfer lines are not changed.'
          ),
          NULL,
          NULL,
          false,
          true
        );
      END IF;
    END IF;

    SELECT coalesce(f.balance, 0)
    INTO v_after
    FROM public."Club_Finances" f
    WHERE f.club_name = v_fin_name;

    IF v_after IS DISTINCT FROM (v_before + v_offset) THEN
      RAISE EXCEPTION 'Balance mismatch for %: before % offset % after %',
        v_club, v_before, v_offset, v_after;
    END IF;

    SELECT count(*)::int
    INTO v_players
    FROM public."Players" p
    WHERE upper(btrim(coalesce(p."Contracted_Team"::text, ''))) = v_club;

    IF v_players <> 0 THEN
      RAISE EXCEPTION 'Players remain at %: %', v_club, v_players;
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public."Clubs" c
      WHERE c."ShortName" = v_club
        AND c.manager_id IS NOT NULL
    ) OR EXISTS (
      SELECT 1
      FROM public."Managers" m
      WHERE upper(btrim(coalesce(m.contracted_club::text, ''))) = v_club
    ) THEN
      RAISE EXCEPTION 'Manager still attached to %', v_club;
    END IF;

    v_mgr_id := nullif(v_released->>'manager_id', '')::bigint;
    SELECT m.name INTO v_mgr
    FROM public."Managers" m
    WHERE m.id = v_mgr_id;

    INSERT INTO vacant_release_out (
      club, players, manager, balance_before, transfer_net, balance_after, ledger_id
    )
    VALUES (
      v_club,
      coalesce((v_released->>'players')::int, 0),
      v_mgr,
      v_before,
      v_net,
      v_after,
      v_ledger
    );
  END LOOP;

  SELECT count(*)::int
  INTO v_other
  FROM public."Club_Finances" f
  JOIN _vacant_before b ON b.club_name = f.club_name
  WHERE f.balance IS DISTINCT FROM b.balance
    AND upper(f.club_name) NOT IN ('LEV', 'LIL', 'LIV', 'PSG', 'CVI');

  IF v_other <> 0 THEN
    RAISE EXCEPTION 'Other club balances moved: %', v_other;
  END IF;
END;
$vacant$;

SELECT club, players, manager, balance_before, transfer_net, balance_after, ledger_id
FROM vacant_release_out
ORDER BY club;
