-- Winter cup fixtures show the owner tag beside the club.
-- This cup is a fun cup: GPSL season strikes and GPSL match fines do not apply.
-- Seeding from the owner's GPSL league place is unchanged.
-- Run this in the Supabase SQL editor. A commit alone does not apply it.
-- Open this file fresh from disk. Do not reuse an old paste buffer.
-- Safe to re-run.

CREATE OR REPLACE FUNCTION public.champions_league_fixture_is_winter(p_fixture_id bigint)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.competition_fixtures f
    WHERE f.id = p_fixture_id
      AND lower(coalesce(f.cup_code, '')) IN ('champions_league', 'europa_league')
  );
$function$;

CREATE OR REPLACE FUNCTION public.match_schedule_add_season_strike(
  p_season_id bigint,
  p_owner_id uuid,
  p_fixture_id bigint,
  p_club_short_name text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_count integer;
  v_href text;
BEGIN
  IF p_season_id IS NULL OR p_owner_id IS NULL THEN
    RETURN 0;
  END IF;

  IF public.champions_league_fixture_is_winter(p_fixture_id) THEN
    SELECT s.strike_count INTO v_count
    FROM public.competition_owner_season_strikes s
    WHERE s.season_id = p_season_id
      AND s.owner_id = p_owner_id;
    RETURN coalesce(v_count, 0);
  END IF;

  INSERT INTO public.competition_owner_season_strikes (season_id, owner_id, strike_count, updated_at)
  VALUES (p_season_id, p_owner_id, 1, now())
  ON CONFLICT (season_id, owner_id) DO UPDATE
    SET strike_count = public.competition_owner_season_strikes.strike_count + 1,
        updated_at = now()
  RETURNING strike_count INTO v_count;

  IF v_count > 0 AND v_count % 5 = 0 THEN
    PERFORM public.competition_apply_club_fine_tariff(
      p_club_short_name,
      'match_strike_season_fifth',
      NULL,
      format('Season strike #%s', v_count),
      p_fixture_id,
      p_season_id
    );
    v_href := 'fixture_schedule.html?fixture=' || p_fixture_id::text;
    PERFORM public.owner_inbox_send(
      'match_noshow_strike_triple',
      'Season strike ' || v_count::text || ' — ₿1m',
      'Season strike ' || v_count::text
        || ' of the season. That strike is also ₿500k. Every 5th (5, 10, 15…) adds ₿1m.',
      p_club_short_name,
      NULL, p_fixture_id, NULL, NULL, NULL, v_href,
      'strike5:' || p_season_id::text || ':' || p_owner_id::text || ':' || v_count::text,
      NULL, p_season_id, NULL
    );
  END IF;

  RETURN v_count;
END;
$function$;

CREATE OR REPLACE FUNCTION public.competition_apply_club_fine_tariff(
  p_club_short_name text,
  p_tariff_code text,
  p_amount_override numeric DEFAULT NULL,
  p_note text DEFAULT NULL,
  p_fixture_id bigint DEFAULT NULL,
  p_season_id bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_tariff public.competition_fine_tariff;
  v_club text := btrim(p_club_short_name);
  v_amount numeric;
  v_ledger_amount numeric;
  v_season_id bigint;
  v_desc text;
  v_ledger_id bigint;
  v_applied_id bigint;
BEGIN
  IF public.champions_league_fixture_is_winter(p_fixture_id) THEN
    RETURN jsonb_build_object(
      'applied_id', NULL,
      'ledger_id', NULL,
      'club_short_name', v_club,
      'tariff_code', p_tariff_code,
      'amount', 0,
      'skipped', true,
      'reason', 'winter_cup'
    );
  END IF;

  IF v_club IS NULL OR v_club = '' THEN
    RAISE EXCEPTION 'Club required';
  END IF;

  SELECT * INTO v_tariff
  FROM public.competition_fine_tariff
  WHERE code = p_tariff_code AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown or inactive tariff: %', p_tariff_code;
  END IF;

  IF v_tariff.amount_mode = 'manual' THEN
    v_amount := coalesce(p_amount_override, v_tariff.amount);
    IF v_amount IS NULL OR v_amount <= 0 THEN
      RAISE EXCEPTION 'Manual amount required for %', v_tariff.label;
    END IF;
  ELSE
    v_amount := coalesce(p_amount_override, v_tariff.amount);
    IF v_amount IS NULL OR v_amount <= 0 THEN
      RAISE EXCEPTION 'Tariff % has no amount configured', v_tariff.label;
    END IF;
  END IF;

  IF v_tariff.direction = 'fine'
     AND NOT public.gpsl_auto_fine_code_active(v_tariff.code)
     AND coalesce(current_setting('gpsl.manual_fine', true), '') <> '1' THEN
    RETURN public.competition_record_waived_fine(
      v_club, v_tariff.code, v_amount, p_note, p_fixture_id, p_season_id
    );
  END IF;

  IF p_season_id IS NULL THEN
    SELECT id INTO v_season_id
    FROM public.competition_seasons
    WHERE is_current = true
    ORDER BY id DESC
    LIMIT 1;
  ELSE
    v_season_id := p_season_id;
  END IF;

  IF v_tariff.direction = 'fine' THEN
    v_ledger_amount := -abs(v_amount);
    v_desc := format('Fine — %s', v_tariff.label);
  ELSE
    v_ledger_amount := abs(v_amount);
    v_desc := format('Compensation — %s', v_tariff.label);
  END IF;

  IF p_note IS NOT NULL AND btrim(p_note) <> '' THEN
    v_desc := v_desc || ' — ' || btrim(p_note);
  END IF;

  v_ledger_id := public.post_club_ledger(
    v_club,
    'gov_fine_compensation',
    v_ledger_amount,
    v_desc,
    jsonb_build_object(
      'tariff_code', v_tariff.code,
      'direction', v_tariff.direction,
      'category', v_tariff.category
    ),
    v_season_id,
    p_fixture_id,
    true,
    true
  );

  INSERT INTO public.competition_fine_applied (
    season_id, tariff_code, club_short_name, amount, direction,
    description, note, fixture_id, ledger_id, applied_by
  )
  VALUES (
    v_season_id, v_tariff.code, v_club, abs(v_amount), v_tariff.direction,
    v_desc, p_note, p_fixture_id, v_ledger_id,
    CASE WHEN public.is_gpsl_admin() THEN 'ADMIN' ELSE 'SYSTEM' END
  )
  RETURNING id INTO v_applied_id;

  RETURN jsonb_build_object(
    'applied_id', v_applied_id,
    'ledger_id', v_ledger_id,
    'club_short_name', v_club,
    'tariff_code', v_tariff.code,
    'amount', abs(v_amount),
    'direction', v_tariff.direction,
    'description', v_desc
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.match_schedule_on_strike(
  p_fixture_id bigint,
  p_club text,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_fixture public.competition_fixtures;
  v_owner uuid;
  v_season_n integer := 0;
  v_fix integer := 0;
  v_href text;
  v_note text;
BEGIN
  SELECT * INTO v_fixture FROM public.competition_fixtures WHERE id = p_fixture_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'missing');
  END IF;

  IF lower(coalesce(v_fixture.cup_code, '')) IN ('champions_league', 'europa_league') THEN
    RETURN jsonb_build_object(
      'ok', true,
      'skipped', true,
      'reason', 'winter_cup'
    );
  END IF;

  IF to_regprocedure('public.fixture_is_discipline_delayed(bigint)') IS NOT NULL
     AND public.fixture_is_discipline_delayed(p_fixture_id) THEN
    RETURN jsonb_build_object(
      'ok', true,
      'skipped', true,
      'reason', 'discipline_delayed'
    );
  END IF;

  v_note := CASE
    WHEN p_reason = 'no_proposal' THEN 'No proposal'
    WHEN p_reason = 'reply' THEN 'Missed reply'
    ELSE 'Missed check-in'
  END;

  PERFORM public.competition_apply_club_fine_tariff(
    p_club,
    'match_strike',
    NULL,
    v_note,
    p_fixture_id,
    v_fixture.season_id
  );

  v_owner := public.match_schedule_club_owner_id(p_club);
  v_season_n := public.match_schedule_add_season_strike(
    v_fixture.season_id, v_owner, p_fixture_id, p_club
  );
  v_fix := public.match_schedule_fixture_strike_count(p_fixture_id, p_club);
  v_href := 'fixture_schedule.html?fixture=' || p_fixture_id::text;

  IF p_reason = 'reply' THEN
    PERFORM public.owner_inbox_send(
      'match_noshow_fine',
      'Reply missed — strike, ₿500k',
      coalesce(public.club_display_name(p_club), p_club)
        || ' missed a reply. Strike ' || v_fix::text
        || ' of 3 on this fixture. Season strikes: ' || v_season_n::text
        || '. Each strike is ₿500k. A third on this fixture forfeits it and adds ₿1m. Either club can propose. The proposal stays open.',
      p_club,
      NULL, p_fixture_id, NULL, NULL, NULL, v_href,
      'replystrike:' || p_fixture_id::text || ':' || p_club || ':' || v_fix::text,
      v_fixture.gpsl_month, v_fixture.season_id, NULL
    );
  END IF;

  IF p_reason = 'no_proposal' THEN
    PERFORM public.owner_inbox_send(
      'match_noshow_fine',
      'No proposal — strike, ₿500k',
      coalesce(public.club_display_name(p_club), p_club)
        || ' has not proposed. Strike ' || v_fix::text
        || ' of 3 on this fixture. Season strikes: ' || v_season_n::text
        || '. Each strike is ₿500k. A third on this fixture forfeits it and adds ₿1m. Either club can propose.',
      p_club,
      NULL, p_fixture_id, NULL, NULL, NULL, v_href,
      'propstrike:' || p_fixture_id::text || ':' || p_club || ':' || v_fix::text,
      v_fixture.gpsl_month, v_fixture.season_id, NULL
    );
  END IF;

  IF v_fix >= 3 AND v_fixture.status = 'scheduled' THEN
    PERFORM public.competition_apply_club_fine_tariff(
      p_club,
      'match_strike_fixture_third',
      NULL,
      'Third strike on this fixture',
      p_fixture_id,
      v_fixture.season_id
    );
    PERFORM public.fixture_apply_forfeit(
      p_fixture_id,
      p_club,
      'match_no_show_fixture_forfeit',
      'Third strike on this fixture'
    );
    PERFORM public.owner_inbox_send(
      'match_noshow_fixture_forfeit',
      'Third strike — match forfeited',
      coalesce(public.club_display_name(p_club), p_club)
        || ' reached 3 strikes on this fixture. ₿1m, and the match is forfeited.',
      v_fixture.home_club_short_name,
      NULL, p_fixture_id, NULL, NULL, NULL, v_href,
      'strike3ff:' || p_fixture_id::text || ':home:' || p_club,
      v_fixture.gpsl_month, v_fixture.season_id, NULL
    );
    PERFORM public.owner_inbox_send(
      'match_noshow_fixture_forfeit',
      'Third strike — match forfeited',
      coalesce(public.club_display_name(p_club), p_club)
        || ' reached 3 strikes on this fixture. ₿1m, and the match is forfeited.',
      v_fixture.away_club_short_name,
      NULL, p_fixture_id, NULL, NULL, NULL, v_href,
      'strike3ff:' || p_fixture_id::text || ':away:' || p_club,
      v_fixture.gpsl_month, v_fixture.season_id, NULL
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'fixture_strikes', v_fix,
    'season_strikes', v_season_n,
    'forfeited', v_fix >= 3
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_board()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_ed public.champions_league_edition;
  v_count integer;
  v_shape record;
  v_uid uuid := auth.uid();
  v_app public.champions_league_applications;
  v_my_entry public.champions_league_entries;
  v_accepting boolean;
BEGIN
  SELECT * INTO v_ed FROM public.champions_league_edition WHERE id = 1;
  SELECT count(*) INTO v_count FROM public.champions_league_entries WHERE edition_id = 1;
  SELECT * INTO v_shape FROM public.champions_league_shape(v_count);
  v_accepting := public.champions_league_accepting_applications();

  IF v_uid IS NOT NULL THEN
    SELECT * INTO v_app
    FROM public.champions_league_applications
    WHERE edition_id = 1 AND owner_id = v_uid;
    SELECT * INTO v_my_entry
    FROM public.champions_league_entries
    WHERE edition_id = 1 AND owner_id = v_uid;
  END IF;

  RETURN jsonb_build_object(
    'status', v_ed.status,
    'entry_open', v_ed.entry_open AND v_accepting,
    'entry_closes_at', v_ed.entry_closes_at,
    'entry_cap', v_ed.entry_cap,
    'joined', v_count,
    'my_club', v_my_entry.club_short_name,
    'my_club_name', (
      SELECT a.name FROM public.champions_league_auth_clubs a
      WHERE a.id = v_my_entry.auth_club_id
    ),
    'my_joined', v_my_entry.club_short_name IS NOT NULL,
    'my_application', CASE
      WHEN v_app.id IS NULL THEN NULL
      ELSE jsonb_build_object(
        'id', v_app.id,
        'status', v_app.status,
        'applied_at', v_app.applied_at,
        'decided_at', v_app.decided_at
      )
    END,
    'can_apply', v_accepting
      AND v_uid IS NOT NULL
      AND v_my_entry.club_short_name IS NULL
      AND (v_app.id IS NULL OR v_app.status IN ('rejected', 'withdrawn')),
    'can_choose', v_ed.status NOT IN ('drawn', 'complete')
      AND v_uid IS NOT NULL
      AND v_my_entry.club_short_name IS NULL
      AND v_app.status = 'approved',
    'admin', public.is_gpsl_admin(),
    'swiss_from', v_ed.swiss_from,
    'swiss_until', v_ed.swiss_until,
    'knock_from', v_ed.knock_from,
    'knock_until', v_ed.knock_until,
    'music_path', v_ed.music_path,
    'video_path', v_ed.video_path,
    'video_url', v_ed.video_url,
    'cl_places', CASE WHEN v_ed.status IN ('drawn', 'complete') THEN v_shape.cl_places ELSE NULL END,
    'el_places', CASE WHEN v_ed.status IN ('drawn', 'complete') THEN v_shape.el_places ELSE NULL END,
    'pool', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id,
        'short', a.short_name,
        'name', a.name,
        'taken', EXISTS (
          SELECT 1 FROM public.champions_league_entries e
          WHERE e.edition_id = 1 AND e.auth_club_id = a.id
        ),
        'taken_by', (
          SELECT r.owner_tag
          FROM public.champions_league_entries e
          LEFT JOIN public.gpsl_owner_registry r ON r.owner_id = e.owner_id
          WHERE e.edition_id = 1 AND e.auth_club_id = a.id
          LIMIT 1
        )
      ) ORDER BY a.sort_order), '[]'::jsonb)
      FROM public.champions_league_auth_clubs a
      WHERE a.active
    ),
    'applications', CASE WHEN public.is_gpsl_admin() THEN (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id,
        'owner_id', a.owner_id,
        'owner_tag', r.owner_tag,
        'status', a.status,
        'applied_at', a.applied_at,
        'decided_at', a.decided_at,
        'has_club', EXISTS (
          SELECT 1 FROM public.champions_league_entries e
          WHERE e.edition_id = 1 AND e.owner_id = a.owner_id
        )
      ) ORDER BY
        CASE a.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,
        a.applied_at
      ), '[]'::jsonb)
      FROM public.champions_league_applications a
      LEFT JOIN public.gpsl_owner_registry r ON r.owner_id = a.owner_id
      WHERE a.edition_id = 1
    ) ELSE '[]'::jsonb END,
    'entries', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'club', e.club_short_name,
        'name', coalesce(ac.name, e.club_short_name),
        'seed', e.seed,
        'owner_tag', r.owner_tag,
        'owner_id', e.owner_id,
        'chosen_at', e.chosen_at
      ) ORDER BY e.seed NULLS LAST, e.chosen_at NULLS LAST, e.joined_at), '[]'::jsonb)
      FROM public.champions_league_entries e
      LEFT JOIN public.champions_league_auth_clubs ac ON ac.id = e.auth_club_id
      LEFT JOIN public.gpsl_owner_registry r ON r.owner_id = e.owner_id
      WHERE e.edition_id = 1
    ),
    'table', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'club', t.club_short_name,
        'name', coalesce(ac.name, t.club_short_name),
        'rank', t.rank,
        'mp', t.mp,
        'pts', t.pts,
        'gf', t.gf,
        'ga', t.ga,
        'gd', t.gd
      ) ORDER BY t.rank), '[]'::jsonb)
      FROM public.champions_league_table() t
      LEFT JOIN public.champions_league_auth_clubs ac
        ON upper(ac.short_name) = upper(t.club_short_name)
      WHERE v_ed.status IN ('drawn', 'complete')
    ),
    'ties', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'cup', t.cup,
        'phase', t.phase,
        'round', t.round_no,
        'match', t.match_no,
        'home', t.home_club,
        'away', t.away_club,
        'home_name', coalesce(hc.name, t.home_club),
        'away_name', coalesce(ac.name, t.away_club),
        'home_owner_tag', hr.owner_tag,
        'away_owner_tag', ar.owner_tag,
        'home_goals', f.home_goals,
        'away_goals', f.away_goals,
        'status', f.status,
        'fixture_id', t.fixture_id
      ) ORDER BY t.cup, t.round_no, t.match_no), '[]'::jsonb)
      FROM public.champions_league_ties t
      LEFT JOIN public.competition_fixtures f ON f.id = t.fixture_id
      LEFT JOIN public.champions_league_auth_clubs hc ON upper(hc.short_name) = upper(t.home_club)
      LEFT JOIN public.champions_league_auth_clubs ac ON upper(ac.short_name) = upper(t.away_club)
      LEFT JOIN public.champions_league_entries he
        ON he.edition_id = 1 AND upper(he.club_short_name) = upper(t.home_club)
      LEFT JOIN public.champions_league_entries ae
        ON ae.edition_id = 1 AND upper(ae.club_short_name) = upper(t.away_club)
      LEFT JOIN public.gpsl_owner_registry hr ON hr.owner_id = he.owner_id
      LEFT JOIN public.gpsl_owner_registry ar ON ar.owner_id = ae.owner_id
      WHERE t.edition_id = 1
    ),
    'paid', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'cup', p.cup,
        'award', p.award,
        'club', p.club_short_name,
        'amount', p.amount
      ) ORDER BY p.created_at), '[]'::jsonb)
      FROM public.champions_league_prizes p
      WHERE p.edition_id = 1
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.champions_league_fixture_is_winter(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.champions_league_fixture_is_winter(bigint) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.champions_league_board() TO authenticated;

NOTIFY pgrst, 'reload schema';

SELECT
  position('champions_league_fixture_is_winter' IN pg_get_functiondef('public.match_schedule_add_season_strike(bigint,uuid,bigint,text)'::regprocedure)) > 0 AS strikes_skip_winter_cup,
  position('winter_cup' IN pg_get_functiondef('public.competition_apply_club_fine_tariff(text,text,numeric,text,bigint,bigint)'::regprocedure)) > 0 AS fines_skip_winter_cup,
  position('home_owner_tag' IN pg_get_functiondef('public.champions_league_board()'::regprocedure)) > 0 AS board_shows_owner_tags;
