-- Club Youth: owner board + live wage bidding (gated by gpsl_club_youth_settings.enabled).
-- Run after club_youth_scaffold + club_youth_star_caps.
NOTIFY pgrst, 'reload schema';

CREATE OR REPLACE FUNCTION public.gpsl_club_youth_my_board()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_club text;
  v_settings public.gpsl_club_youth_settings%ROWTYPE;
  v_cap int;
  v_used int;
  v_window public.gpsl_club_youth_auction_windows%ROWTYPE;
  v_contracts jsonb;
  v_lots jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  v_club := nullif(btrim(public.my_club_shortname()), '');
  IF v_club IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_club');
  END IF;

  SELECT * INTO v_settings FROM public.gpsl_club_youth_settings WHERE id = 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_settings', 'enabled', false);
  END IF;

  v_cap := public.gpsl_club_youth_cap_for_club(v_club);

  SELECT count(*)::int INTO v_used
  FROM public.gpsl_club_youth_contracts c
  WHERE c.club_short_name = v_club
    AND c.status = 'active';

  SELECT * INTO v_window
  FROM public.gpsl_club_youth_auction_windows w
  WHERE w.status = 'open'
  ORDER BY w.id DESC
  LIMIT 1;

  SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.id), '[]'::jsonb)
  INTO v_contracts
  FROM public.gpsl_club_youth_contracts c
  WHERE c.club_short_name = v_club
    AND c.status IN ('active', 'signed', 'returned');

  IF v_window.id IS NULL THEN
    v_lots := '[]'::jsonb;
  ELSE
    SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY l.id), '[]'::jsonb)
    INTO v_lots
    FROM public.gpsl_club_youth_auction_lots l
    WHERE l.window_id = v_window.id
      AND l.status = 'open';
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'enabled', v_settings.enabled,
    'club_short_name', v_club,
    'club_tier', public.competition_club_tier(v_club),
    'cap', v_cap,
    'used', coalesce(v_used, 0),
    'slots_left', greatest(coalesce(v_cap, 0) - coalesce(v_used, 0), 0),
    'max_age', v_settings.max_age,
    'max_ovr', v_settings.max_ovr,
    'sign_month', v_settings.sign_month,
    'window', CASE
      WHEN v_window.id IS NULL THEN NULL
      ELSE jsonb_build_object(
        'id', v_window.id,
        'season_label', v_window.season_label,
        'status', v_window.status,
        'opens_at', v_window.opens_at,
        'closes_at', v_window.closes_at
      )
    END,
    'contracts', coalesce(v_contracts, '[]'::jsonb),
    'lots', coalesce(v_lots, '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_club_youth_bid(
  p_lot_id bigint,
  p_wage bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_club text;
  v_settings public.gpsl_club_youth_settings%ROWTYPE;
  v_lot public.gpsl_club_youth_auction_lots%ROWTYPE;
  v_window public.gpsl_club_youth_auction_windows%ROWTYPE;
  v_cap int;
  v_used int;
  v_wage bigint := coalesce(p_wage, 0);
  v_min bigint;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  SELECT * INTO v_settings FROM public.gpsl_club_youth_settings WHERE id = 1;
  IF NOT FOUND OR NOT v_settings.enabled THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'inactive', 'message', 'Club Youth Setup is off.');
  END IF;

  v_club := nullif(btrim(public.my_club_shortname()), '');
  IF v_club IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_club');
  END IF;

  SELECT * INTO v_lot FROM public.gpsl_club_youth_auction_lots WHERE id = p_lot_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'lot_missing');
  END IF;
  IF v_lot.status IS DISTINCT FROM 'open' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'lot_closed');
  END IF;

  SELECT * INTO v_window FROM public.gpsl_club_youth_auction_windows WHERE id = v_lot.window_id;
  IF NOT FOUND OR v_window.status IS DISTINCT FROM 'open' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'window_closed');
  END IF;

  IF v_window.closes_at IS NOT NULL AND v_window.closes_at <= now() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'window_closed');
  END IF;

  v_cap := public.gpsl_club_youth_cap_for_club(v_club);
  SELECT count(*)::int INTO v_used
  FROM public.gpsl_club_youth_contracts c
  WHERE c.club_short_name = v_club AND c.status = 'active';

  -- Cap only blocks a new win if you are already full and are not currently high bidder on this lot.
  IF coalesce(v_used, 0) >= coalesce(v_cap, 0)
     AND coalesce(v_lot.high_bidder_club, '') IS DISTINCT FROM v_club THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'cap',
      'message', format('Youth cap reached (%s / %s).', v_used, v_cap)
    );
  END IF;

  v_min := greatest(
    coalesce(v_lot.min_wage, 0),
    coalesce(v_lot.high_bid_wage, 0) + CASE WHEN v_lot.high_bid_wage IS NULL THEN 0 ELSE 1 END
  );
  IF v_wage < v_min THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'wage_low',
      'message', format('Bid at least ₿%s.', v_min),
      'min_wage', v_min
    );
  END IF;

  UPDATE public.gpsl_club_youth_auction_lots
  SET high_bid_wage = v_wage,
      high_bidder_club = v_club,
      high_bidder_user = v_uid
  WHERE id = v_lot.id
    AND status = 'open'
    AND (
      high_bid_wage IS NULL
      OR v_wage > high_bid_wage
    );

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'outbid', 'message', 'Someone bid higher — refresh.');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'lot_id', v_lot.id,
    'wage', v_wage,
    'club_short_name', v_club
  );
END;
$$;

-- Staff: open (or reuse) an open wage-auction window for a season label.
CREATE OR REPLACE FUNCTION public.gpsl_club_youth_staff_open_window(
  p_season_label text DEFAULT 'Season 1',
  p_closes_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_id bigint;
  v_label text := nullif(btrim(coalesce(p_season_label, '')), '');
BEGIN
  IF v_uid IS NULL OR NOT public.is_gpsl_admin_or_mod() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'staff_only');
  END IF;
  IF v_label IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'season_label');
  END IF;

  SELECT id INTO v_id
  FROM public.gpsl_club_youth_auction_windows
  WHERE status = 'open'
  ORDER BY id DESC
  LIMIT 1;

  IF v_id IS NOT NULL THEN
    UPDATE public.gpsl_club_youth_auction_windows
    SET closes_at = coalesce(p_closes_at, closes_at)
    WHERE id = v_id;
    RETURN jsonb_build_object('ok', true, 'window_id', v_id, 'reused', true);
  END IF;

  INSERT INTO public.gpsl_club_youth_auction_windows (
    season_label, opens_at, closes_at, status, created_by
  ) VALUES (
    v_label, now(), p_closes_at, 'open', v_uid
  )
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'window_id', v_id, 'reused', false);
END;
$$;

-- Staff: add up to p_limit eligible free agents as open lots on the open window.
CREATE OR REPLACE FUNCTION public.gpsl_club_youth_staff_seed_lots(
  p_limit int DEFAULT 12,
  p_min_wage bigint DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_settings public.gpsl_club_youth_settings%ROWTYPE;
  v_window_id bigint;
  v_added int := 0;
  r record;
BEGIN
  IF v_uid IS NULL OR NOT public.is_gpsl_admin_or_mod() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'staff_only');
  END IF;

  SELECT * INTO v_settings FROM public.gpsl_club_youth_settings WHERE id = 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_settings');
  END IF;

  SELECT id INTO v_window_id
  FROM public.gpsl_club_youth_auction_windows
  WHERE status = 'open'
  ORDER BY id DESC
  LIMIT 1;
  IF v_window_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_open_window');
  END IF;

  FOR r IN
    SELECT
      p."Konami_ID"::text AS player_id,
      p."Name" AS player_name,
      nullif(regexp_replace(coalesce(btrim(p."Rating"::text), ''), '[^0-9]', '', 'g'), '')::int AS overall,
      nullif(regexp_replace(coalesce(btrim(p."Age"::text), ''), '[^0-9]', '', 'g'), '')::int AS age
    FROM public."Players" p
    WHERE coalesce(nullif(btrim(p."Contracted_Team"), ''), '') = ''
      AND nullif(regexp_replace(coalesce(btrim(p."Age"::text), ''), '[^0-9]', '', 'g'), '')::int
          <= coalesce(v_settings.max_age, 21)
      AND nullif(regexp_replace(coalesce(btrim(p."Rating"::text), ''), '[^0-9]', '', 'g'), '')::int
          <= coalesce(v_settings.max_ovr, 65)
      AND NOT EXISTS (
        SELECT 1 FROM public.gpsl_club_youth_auction_lots l
        WHERE l.window_id = v_window_id
          AND l.player_id = p."Konami_ID"::text
          AND l.status = 'open'
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.gpsl_club_youth_contracts c
        WHERE c.player_id = p."Konami_ID"::text
          AND c.status = 'active'
      )
    ORDER BY overall DESC NULLS LAST, p."Name"
    LIMIT greatest(least(coalesce(p_limit, 12), 40), 1)
  LOOP
    INSERT INTO public.gpsl_club_youth_auction_lots (
      window_id, player_id, player_name, overall, age, min_wage, status
    ) VALUES (
      v_window_id, r.player_id, r.player_name, r.overall, r.age,
      greatest(coalesce(p_min_wage, 0), 0), 'open'
    );
    v_added := v_added + 1;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'window_id', v_window_id, 'added', v_added);
END;
$$;

REVOKE ALL ON FUNCTION public.gpsl_club_youth_my_board() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_club_youth_bid(bigint, bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_club_youth_staff_open_window(text, timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_club_youth_staff_seed_lots(int, bigint) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.gpsl_club_youth_my_board() TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_club_youth_bid(bigint, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_club_youth_staff_open_window(text, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_club_youth_staff_seed_lots(int, bigint) TO authenticated;
