-- Boca (BOC) loans 24 and 25 were taken before the current owner.
-- The previous owner settles the remaining principal with outside cash.
-- Club balance and every other finance line stay as they are.
-- Future interest on the unpaid months is dropped, the same as an early payoff.
-- The central bank loan book falls and bank reserves rise by the amount paid.

DO $boc$
DECLARE
  v_balance_before numeric;
  v_balance_after numeric;
  v_pay numeric := 0;
  v_loan record;
BEGIN
  SELECT cf.balance
  INTO v_balance_before
  FROM public."Club_Finances" cf
  WHERE upper(cf.club_name) = 'BOC'
  FOR UPDATE;

  IF v_balance_before IS NULL THEN
    RAISE EXCEPTION 'Boca finances row missing';
  END IF;

  FOR v_loan IN
    SELECT l.id, l.outstanding_principal
    FROM public.club_loans l
    WHERE l.id IN (24, 25)
      AND upper(l.club_short_name) = 'BOC'
      AND l.status = 'active'
    ORDER BY l.id
    FOR UPDATE
  LOOP
    IF v_loan.id = 24 AND v_loan.outstanding_principal IS DISTINCT FROM 32500000 THEN
      RAISE EXCEPTION 'Loan 24 outstanding is %, expected 32500000', v_loan.outstanding_principal;
    END IF;
    IF v_loan.id = 25 AND v_loan.outstanding_principal IS DISTINCT FROM 35000000 THEN
      RAISE EXCEPTION 'Loan 25 outstanding is %, expected 35000000', v_loan.outstanding_principal;
    END IF;
    v_pay := v_pay + v_loan.outstanding_principal;
  END LOOP;

  IF v_pay IS DISTINCT FROM 67500000 THEN
    RAISE EXCEPTION 'Expected both Boca loans still active, total outstanding 67500000, found %', v_pay;
  END IF;

  UPDATE public.club_loan_installments i
  SET status = 'skipped',
      interest_due = least(i.interest_due, i.interest_paid)
  WHERE i.loan_id IN (24, 25)
    AND i.status = 'pending';

  UPDATE public.club_loans
  SET outstanding_principal = 0,
      status = 'paid',
      closed_at = now(),
      updated_at = now()
  WHERE id IN (24, 25)
    AND upper(club_short_name) = 'BOC'
    AND status = 'active';

  UPDATE public.gpsl_bank_account
  SET loan_book_outstanding = greatest(0, loan_book_outstanding - v_pay),
      reserves = reserves + v_pay,
      updated_at = now()
  WHERE id = 1;

  SELECT cf.balance
  INTO v_balance_after
  FROM public."Club_Finances" cf
  WHERE upper(cf.club_name) = 'BOC';

  IF v_balance_after IS DISTINCT FROM v_balance_before THEN
    RAISE EXCEPTION 'Boca balance changed from % to %', v_balance_before, v_balance_after;
  END IF;
END;
$boc$;

SELECT jsonb_build_object(
  'balance', (
    SELECT cf.balance FROM public."Club_Finances" cf WHERE upper(cf.club_name) = 'BOC'
  ),
  'loans', (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', l.id,
      'status', l.status,
      'outstanding', l.outstanding_principal,
      'closed_at', l.closed_at
    ) ORDER BY l.id), '[]'::jsonb)
    FROM public.club_loans l
    WHERE l.id IN (24, 25)
  ),
  'pending_installments', (
    SELECT count(*)
    FROM public.club_loan_installments i
    WHERE i.loan_id IN (24, 25)
      AND i.status = 'pending'
  ),
  'bank', (
    SELECT jsonb_build_object(
      'loan_book', b.loan_book_outstanding,
      'reserves', b.reserves
    )
    FROM public.gpsl_bank_account b
    WHERE b.id = 1
  )
) AS info;
