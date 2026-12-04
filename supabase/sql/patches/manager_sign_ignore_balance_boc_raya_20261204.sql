-- Manager signings charge the fee and still go through if the club is short.
-- Owners manage the bank, including a negative balance.
-- Completes Boca handpick submission 17: Samuel Raya (manager 123).

DO $sign$
DECLARE
  v_def text;
  v_old text;
  v_new text;
  v_res jsonb;
  v_bal numeric;
  v_club text;
BEGIN
  v_def := replace(pg_get_functiondef(
    'public.manager_assign_to_club(bigint,text,smallint,numeric,boolean,jsonb)'::regprocedure
  ), E'\r\n', E'\n');

  IF position('sign even if the club is short' IN v_def) = 0 THEN
    v_old := replace($old$      IF v_balance < v_fee THEN
        RAISE EXCEPTION 'Insufficient balance (need %, have %)', v_fee, v_balance;
      END IF;
$old$, E'\r\n', E'\n');
    v_new := replace($new$      -- sign even if the club is short: the fee still posts
      NULL;
$new$, E'\r\n', E'\n');
    IF position(v_old IN v_def) = 0 THEN
      RAISE EXCEPTION 'manager assign: balance gate not found';
    END IF;
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
      RAISE EXCEPTION 'manager assign: balance gate is not unique';
    END IF;
    v_def := replace(v_def, v_old, v_new);
    EXECUTE v_def;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public."Managers" m
    WHERE m.id = 123 AND nullif(btrim(m.contracted_club), '') IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Samuel Raya is already contracted';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public."Clubs" c
    WHERE c."ShortName" = 'BOC' AND c.manager_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Boca already has a manager';
  END IF;

  SELECT f.balance INTO v_bal
  FROM public."Club_Finances" f
  WHERE upper(f.club_name) = 'BOC'
  FOR UPDATE;

  IF v_bal IS DISTINCT FROM 16645725 THEN
    RAISE EXCEPTION 'Boca balance is %, expected 16645725 before the fee', v_bal;
  END IF;

  v_res := public.manager_assign_to_club(
    123,
    'BOC',
    2::smallint,
    NULL::numeric,
    true,
    jsonb_build_object(
      'source', 'handpick_approve',
      'submission_id', 17,
      'note', 'Handpick manager completed after the balance gate stopped it'
    )
  );

  UPDATE public.club_handpick_submissions s
  SET sign_result = jsonb_set(
    coalesce(s.sign_result, '{}'::jsonb),
    '{manager}',
    v_res,
    true
  )
  WHERE s.id = 17
    AND s.club_short_name = 'BOC'
    AND s.manager_id = 123;

  SELECT m.contracted_club INTO v_club
  FROM public."Managers" m
  WHERE m.id = 123;

  SELECT f.balance INTO v_bal
  FROM public."Club_Finances" f
  WHERE upper(f.club_name) = 'BOC';

  IF v_club IS DISTINCT FROM 'BOC' OR v_bal IS DISTINCT FROM -2354275 THEN
    RAISE EXCEPTION 'Raya club %, Boca balance %', v_club, v_bal;
  END IF;
END;
$sign$;

SELECT jsonb_build_object(
  'manager', (
    SELECT jsonb_build_object(
      'id', m.id, 'name', m.name, 'club', m.contracted_club, 'seasons', m.contract_seasons_remaining
    )
    FROM public."Managers" m WHERE m.id = 123
  ),
  'boca', (
    SELECT jsonb_build_object('manager_id', c.manager_id, 'rating', c.manager_rating)
    FROM public."Clubs" c WHERE c."ShortName" = 'BOC'
  ),
  'balance', (
    SELECT f.balance FROM public."Club_Finances" f WHERE upper(f.club_name) = 'BOC'
  ),
  'fee', (
    SELECT jsonb_build_object('id', l.id, 'amount', l.amount, 'desc', l.description)
    FROM public.competition_finance_ledger l
    WHERE l.club_short_name = 'BOC'
      AND l.description = 'Manager signing — Samuel Raya'
    ORDER BY l.id DESC
    LIMIT 1
  )
) AS info;
