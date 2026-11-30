SELECT i.status, count(*) AS n
FROM public.club_loan_installments i
WHERE i.loan_id = 17
GROUP BY i.status;
