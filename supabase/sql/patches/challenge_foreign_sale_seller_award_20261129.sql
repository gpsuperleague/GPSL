-- Export Business counts foreign sales, but the transfer trigger returned
-- immediately when the buyer was FOREIGN and never checked the seller.
-- The board still showed the challenge done. Cash never posted.

CREATE OR REPLACE FUNCTION public.trg_transfer_history_challenge_award()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_season_id bigint;
  v_buyer text := nullif(btrim(NEW.buyer_club_id), '');
  v_seller text := nullif(btrim(NEW.seller_club_id), '');
BEGIN
  SELECT id INTO v_season_id
  FROM public.competition_seasons
  WHERE is_current = true
  ORDER BY id DESC
  LIMIT 1;

  IF v_season_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF v_buyer IS NULL OR upper(v_buyer) = 'FOREIGN' THEN
    IF v_seller IS NOT NULL AND upper(v_seller) <> 'FOREIGN' THEN
      PERFORM public.competition_try_award_challenges(v_season_id, v_seller);
    END IF;
    RETURN NEW;
  END IF;

  PERFORM public.competition_try_award_challenges(v_season_id, v_buyer);
  RETURN NEW;
END;
$function$;

-- Pay Export Business where the sales already happened.
DO $pay$
DECLARE
  r record;
  v_ok boolean;
BEGIN
  FOR r IN
    SELECT c.id AS challenge_id,
           s.club,
           public.competition_challenge_stat_value(
             c.season_id, s.club, c.stat_type, c.gpsl_month_from, c.gpsl_month_to,
             c.include_league, c.include_cup, c.stat_param
           ) AS stat_val,
           c.target_value
    FROM public.competition_challenge_config c
    JOIN (
      SELECT DISTINCT upper(btrim(h.seller_club_id)) AS club
      FROM public."Transfer_History" h
      WHERE upper(btrim(h.buyer_club_id)) = 'FOREIGN'
        AND h.transfer_time >= '2026-11-26 19:00:00+00'
        AND nullif(btrim(h.seller_club_id), '') IS NOT NULL
    ) s ON true
    WHERE c.stat_type = 'transfer_sell_foreign_window'
      AND c.is_active = true
      AND c.season_id = (
        SELECT id FROM public.competition_seasons
        WHERE is_current = true
        ORDER BY id DESC
        LIMIT 1
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.competition_challenge_awarded a
        WHERE a.challenge_id = c.id
          AND a.club_short_name = s.club
      )
  LOOP
    IF coalesce(r.stat_val, 0) >= r.target_value THEN
      v_ok := public.competition_award_challenge(
        r.challenge_id, r.club, r.stat_val, false
      );
    END IF;
  END LOOP;
END;
$pay$;

SELECT coalesce(jsonb_agg(jsonb_build_object(
  'club', a.club_short_name,
  'title', a.metadata->>'title',
  'amount', a.amount,
  'stat', a.stat_value,
  'at', a.awarded_at
) ORDER BY a.club_short_name), '[]'::jsonb) AS paid
FROM public.competition_challenge_awarded a
WHERE a.challenge_id = 125
  AND a.awarded_at >= now() - interval '10 minutes';
