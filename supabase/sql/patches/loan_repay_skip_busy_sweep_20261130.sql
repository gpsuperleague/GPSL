-- Service counter visit was settling every due instalment inside the
-- authenticated 8s statement timeout, and every settlement locks the single
-- bank row. The call was cancelled, and an early repayment waiting on that
-- row was cancelled with it.
--
-- Visit sweep now posts at most one instalment and gives up the lock quickly.
-- Month lock still collects the rest. Early repayment reports a busy bank
-- instead of sitting until the statement is cancelled.

CREATE OR REPLACE FUNCTION public.club_loan_process_due_for_club(
  p_club text,
  p_as_of_month text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_season_id bigint;
  v_active_month text;
  v_inst record;
  v_paid numeric := 0;
  v_count int := 0;
  v_skipped int := 0;
  v_errors int := 0;
  v_err text;
  v_busy boolean := false;
BEGIN
  PERFORM set_config('lock_timeout', '1500ms', true);

  IF p_club IS NULL OR btrim(p_club) = '' THEN
    RETURN jsonb_build_object('processed', 0, 'total_paid', 0);
  END IF;

  SELECT id INTO v_season_id
  FROM public.competition_seasons
  WHERE is_current = true AND status = 'active'
  ORDER BY id DESC
  LIMIT 1;

  IF v_season_id IS NULL THEN
    RETURN jsonb_build_object('processed', 0, 'total_paid', 0, 'reason', 'no_active_season');
  END IF;

  v_active_month := nullif(lower(btrim(coalesce(p_as_of_month, ''))), '');
  IF v_active_month = 'playoffs' THEN
    v_active_month := 'may';
  END IF;
  IF v_active_month IS NULL THEN
    v_active_month := public.club_loan_as_of_gpsl_month(v_season_id);
  END IF;

  IF v_active_month IS NULL THEN
    RETURN jsonb_build_object('processed', 0, 'total_paid', 0, 'reason', 'no_as_of_month');
  END IF;

  FOR v_inst IN
    SELECT i.*, l.season_id AS loan_season_id, l.drawdown_gpsl_month, l.repayment_months
    FROM public.club_loan_installments i
    JOIN public.club_loans l ON l.id = i.loan_id
    WHERE l.club_short_name = btrim(p_club)
      AND l.status = 'active'
      AND i.status = 'pending'
      AND l.drawdown_gpsl_month IS NOT NULL
      AND public.club_loan_installment_is_due_by_no(
        l.season_id,
        l.drawdown_gpsl_month,
        coalesce(l.repayment_months, 20),
        i.installment_no,
        v_season_id,
        v_active_month
      )
    ORDER BY i.installment_no
    LIMIT 1
  LOOP
    BEGIN
      v_paid := v_paid + public.club_loan_settle_scheduled_installment(v_inst.id);
      v_count := v_count + 1;
    EXCEPTION
      WHEN lock_not_available THEN
        v_busy := true;
        EXIT;
      WHEN OTHERS THEN
        v_err := SQLERRM;
        IF v_err ILIKE '%Insufficient balance%' THEN
          v_skipped := v_skipped + 1;
          EXIT;
        END IF;
        v_errors := v_errors + 1;
        EXIT;
    END;
  END LOOP;

  RETURN jsonb_build_object(
    'club', btrim(p_club),
    'processed', v_count,
    'total_paid', v_paid,
    'skipped_insufficient', v_skipped,
    'errors', v_errors,
    'busy', v_busy,
    'active_gpsl_month', v_active_month,
    'game_season_number', public.club_loan_game_season_number(v_season_id)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.club_repay_loan(
  p_amount numeric,
  p_loan_id bigint DEFAULT NULL
)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_club text := public.my_club_shortname();
  v_amount numeric;
  v_loan record;
BEGIN
  PERFORM set_config('lock_timeout', '3s', true);

  IF v_club IS NULL OR v_club = '' THEN
    RAISE EXCEPTION 'No club linked to your account';
  END IF;

  v_amount := round(coalesce(p_amount, 0)::numeric, 2);
  IF v_amount <= 0 THEN
    RAISE EXCEPTION 'Repayment amount must be positive';
  END IF;

  BEGIN
    IF p_loan_id IS NOT NULL THEN
      SELECT *
      INTO v_loan
      FROM public.club_loans
      WHERE id = p_loan_id
        AND club_short_name = v_club
        AND status = 'active'
      FOR UPDATE;
    ELSE
      SELECT *
      INTO v_loan
      FROM public.club_loans
      WHERE club_short_name = v_club
        AND status = 'active'
      ORDER BY created_at
      LIMIT 1
      FOR UPDATE;
    END IF;
  EXCEPTION
    WHEN lock_not_available THEN
      RAISE EXCEPTION 'The bank is still posting another repayment. Try again in a moment.';
  END;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No active loan to repay';
  END IF;

  BEGIN
    RETURN public.club_loan_apply_principal_payment(
      v_loan.id,
      v_amount,
      format('Voluntary loan repayment (loan #%s)', v_loan.id),
      NULL
    );
  EXCEPTION
    WHEN lock_not_available THEN
      RAISE EXCEPTION 'The bank is still posting another repayment. Try again in a moment.';
  END;
END;
$function$;

NOTIFY pgrst, 'reload schema';
