-- =============================================================================
-- Owner alert Discord DMs (first wave)
-- Scheduling reply/propose warnings, personal calendar deadlines, outbid,
-- draft auction open, special auction scheduled.
-- Reuses gpsl_discord_dm_owner → feed queue (dm_only). Safe re-run.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.gpsl_discord_dm_club(
  p_club text,
  p_headline text,
  p_body text,
  p_dedupe_key text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_owner uuid;
BEGIN
  IF nullif(btrim(coalesce(p_club, '')), '') IS NULL THEN
    RETURN;
  END IF;
  SELECT c.owner_id INTO v_owner
  FROM public."Clubs" c
  WHERE c."ShortName" = upper(btrim(p_club))
  LIMIT 1;
  IF v_owner IS NULL THEN
    RETURN;
  END IF;
  IF to_regprocedure('public.gpsl_discord_dm_owner(uuid,text,text,text)') IS NULL THEN
    RETURN;
  END IF;
  BEGIN
    PERFORM public.gpsl_discord_dm_owner(v_owner, p_headline, p_body, p_dedupe_key);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'owner DM club %: %', p_club, SQLERRM;
  END;
END;
$function$;

CREATE OR REPLACE FUNCTION public.gpsl_discord_dm_all_club_owners(
  p_headline text,
  p_body text,
  p_dedupe_key text
)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_owner uuid;
  v_n int := 0;
BEGIN
  IF to_regprocedure('public.gpsl_discord_dm_owner(uuid,text,text,text)') IS NULL THEN
    RETURN 0;
  END IF;
  IF nullif(btrim(coalesce(p_headline, '')), '') IS NULL THEN
    RETURN 0;
  END IF;

  FOR v_owner IN
    SELECT DISTINCT c.owner_id
    FROM public."Clubs" c
    WHERE c.owner_id IS NOT NULL
      AND coalesce(c.is_archived, false) = false
  LOOP
    BEGIN
      PERFORM public.gpsl_discord_dm_owner(
        v_owner,
        p_headline,
        p_body,
        coalesce(nullif(btrim(p_dedupe_key), ''), 'dm_all') || ':' || v_owner::text
      );
      v_n := v_n + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'owner DM all %: %', v_owner, SQLERRM;
    END;
  END LOOP;
  RETURN v_n;
END;
$function$;

REVOKE ALL ON FUNCTION public.gpsl_discord_dm_club(text, text, text, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gpsl_discord_dm_all_club_owners(text, text, text)
  FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Scheduling reply + propose-soon warnings → inbox + DM
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.competition_notify_scheduling_deadline_warnings(
  p_season_id bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_row record;
  v_sent int := 0;
  v_hours numeric;
  v_prior text;
  v_title text;
  v_body text;
  v_href text;
  v_dedupe text;
  v_base text := 'https://gpsuperleague.github.io/GPSL/';
BEGIN
  FOR v_row IN
    SELECT
      s.fixture_id,
      s.response_required_club_short_name AS club,
      s.response_due_at,
      f.gpsl_month,
      f.matchday
    FROM public.competition_fixture_schedule s
    JOIN public.competition_fixtures f ON f.id = s.fixture_id
    WHERE f.season_id = p_season_id
      AND f.status = 'scheduled'
      AND s.status = 'negotiating'
      AND s.response_due_at IS NOT NULL
      AND s.response_required_club_short_name IS NOT NULL
      AND s.response_due_at > now()
      AND s.response_due_at <= now() + interval '12 hours'
  LOOP
    v_hours := extract(epoch FROM (v_row.response_due_at - now())) / 3600.0;
    v_title := 'Reply deadline soon';
    v_body := format(
      'Reply to the pending match time for MD%s (%s) within about %s hours or face a ₿2.5m missed-response fine at month lock. Negotiation continues if you miss — fines can repeat each lock until you reply.',
      v_row.matchday,
      public.competition_gpsl_month_label(v_row.gpsl_month),
      greatest(1, ceil(v_hours))::int
    );
    v_href := 'fixture_schedule.html?fixture=' || v_row.fixture_id::text;
    v_dedupe := 'sched_due_warn:' || v_row.fixture_id::text || ':' || to_char(v_row.response_due_at, 'YYYYMMDDHH24');
    IF public.owner_inbox_send(
      'match_response_deadline_warning',
      v_title,
      v_body,
      v_row.club, NULL, v_row.fixture_id,
      NULL, NULL, NULL,
      v_href,
      v_dedupe,
      v_row.gpsl_month, p_season_id, NULL
    ) IS NOT NULL THEN
      v_sent := v_sent + 1;
      PERFORM public.gpsl_discord_dm_club(
        v_row.club,
        v_title,
        v_body || E'\n' || v_base || v_href,
        'dm:' || v_dedupe
      );
    END IF;
  END LOOP;

  FOR v_row IN
    SELECT
      f.id AS fixture_id,
      f.home_club_short_name AS club,
      f.gpsl_month,
      f.matchday,
      cal.unlock_at
    FROM public.competition_fixtures f
    JOIN public.competition_season_calendar cal
      ON cal.season_id = f.season_id AND cal.gpsl_month = f.gpsl_month
    WHERE f.season_id = p_season_id
      AND f.competition_type = 'league'
      AND f.status = 'scheduled'
      AND cal.unlock_at > now()
      AND cal.unlock_at <= now() + interval '48 hours'
      AND NOT public.match_schedule_home_has_proposed(f.id, cal.unlock_at)
      AND EXISTS (
        SELECT 1 FROM public."Clubs" c
        WHERE c."ShortName" = f.home_club_short_name AND c.owner_id IS NOT NULL
      )
  LOOP
    SELECT c.gpsl_month INTO v_prior
    FROM public.competition_season_calendar c
    WHERE c.season_id = p_season_id
      AND public.competition_gpsl_month_sort(c.gpsl_month)
        = public.competition_gpsl_month_sort(v_row.gpsl_month) - 1
    LIMIT 1;

    IF v_prior IS NOT NULL
       AND public.match_schedule_club_on_holiday_for_month(p_season_id, v_row.club, v_prior)
    THEN
      CONTINUE;
    END IF;

    v_title := 'Propose match time soon';
    v_body := format(
      'As home for MD%s (%s), propose a kick-off before the play month opens. No proposal when the month opens is a strike: ₿500,000. Each later lock with still no proposal is another.',
      v_row.matchday,
      public.competition_gpsl_month_label(v_row.gpsl_month)
    );
    v_href := 'fixture_schedule.html?fixture=' || v_row.fixture_id::text;
    v_dedupe := 'sched_arr_warn:' || v_row.fixture_id::text || ':' || to_char(v_row.unlock_at, 'YYYYMMDD');
    IF public.owner_inbox_send(
      'match_arrangement_deadline_warning',
      v_title,
      v_body,
      v_row.club, NULL, v_row.fixture_id,
      NULL, NULL, NULL,
      v_href,
      v_dedupe,
      v_row.gpsl_month, p_season_id, NULL
    ) IS NOT NULL THEN
      v_sent := v_sent + 1;
      PERFORM public.gpsl_discord_dm_club(
        v_row.club,
        v_title,
        v_body || E'\n' || v_base || v_href,
        'dm:' || v_dedupe
      );
    END IF;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'sent', v_sent);
END;
$function$;

REVOKE ALL ON FUNCTION public.competition_notify_scheduling_deadline_warnings(bigint)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.competition_notify_scheduling_deadline_warnings(bigint)
  TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Personal calendar deadline tick → inbox + DM
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.owner_deadline_warning_tick()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_club text;
  v_item jsonb;
  v_at timestamptz;
  v_kind text;
  v_tz text;
  v_when text;
  v_sent int := 0;
  v_season bigint;
  v_title text;
  v_body text;
  v_href text;
  v_dedupe text;
  v_base text := 'https://gpsuperleague.github.io/GPSL/';
BEGIN
  IF NOT (
    coalesce(auth.role(), '') = 'service_role'
    OR coalesce(public.is_gpsl_admin(), false)
    OR session_user IN ('postgres', 'supabase_admin')
  ) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;

  SELECT id INTO v_season
  FROM public.competition_seasons
  WHERE is_current = true AND status = 'active'
  ORDER BY id DESC
  LIMIT 1;

  FOR v_club IN
    SELECT c."ShortName"
    FROM public."Clubs" c
    WHERE c.owner_id IS NOT NULL
      AND nullif(btrim(c."ShortName"), '') IS NOT NULL
  LOOP
    FOR v_item IN
      SELECT elem
      FROM jsonb_array_elements(public.owner_personal_deadlines(v_club)) AS elem
    LOOP
      v_kind := v_item->>'kind';
      IF v_kind IN ('propose', 'late_fee', 'reply', 'video_suspend') THEN
        CONTINUE;
      END IF;

      BEGIN
        v_at := (v_item->>'at')::timestamptz;
      EXCEPTION WHEN OTHERS THEN
        CONTINUE;
      END;

      IF v_at IS NULL OR v_at <= now() OR v_at > now() + interval '24 hours' THEN
        CONTINUE;
      END IF;

      v_tz := 'Europe/London';
      BEGIN
        v_tz := coalesce(public.match_schedule_club_timezone(v_club), 'Europe/London');
      EXCEPTION WHEN OTHERS THEN
        v_tz := 'Europe/London';
      END;
      v_when := to_char(v_at AT TIME ZONE v_tz, 'Dy DD Mon HH24:MI')
        || ' ' || replace(v_tz, '_', ' ');

      v_title := coalesce(v_item->>'title', 'Deadline soon');
      v_body := format(
        E'%s\nDue %s.\n%s',
        coalesce(v_item->>'detail', 'This deadline is on your calendar.'),
        v_when,
        'Open My Calendar for the full list.'
      );
      v_href := coalesce(v_item->>'href', 'owner_calendar.html');
      v_dedupe := 'owner_deadline_warn:' || coalesce(v_item->>'id', v_kind) || ':' || v_club;

      BEGIN
        IF public.owner_inbox_send(
          'owner_deadline_warning',
          v_title,
          v_body,
          v_club,
          NULL,
          nullif(v_item->>'fixture_id', '')::bigint,
          NULL, NULL, NULL,
          v_href,
          v_dedupe,
          NULL,
          v_season,
          NULL
        ) IS NOT NULL THEN
          v_sent := v_sent + 1;
          PERFORM public.gpsl_discord_dm_club(
            v_club,
            v_title,
            v_body || E'\n' || v_base || ltrim(v_href, '/'),
            'dm:' || v_dedupe
          );
        END IF;
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'deadline warning % %: %', v_club, v_item->>'id', SQLERRM;
      END;
    END LOOP;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'warned', v_sent);
END;
$function$;

REVOKE ALL ON FUNCTION public.owner_deadline_warning_tick() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_deadline_warning_tick() TO service_role;

-- ---------------------------------------------------------------------------
-- Club Wire outbid → also DM
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.club_wire_push(
  p_owner uuid,
  p_club text,
  p_market text,
  p_kind text,
  p_subject_key text,
  p_subject_name text,
  p_amount numeric,
  p_by text,
  p_href text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_base text := 'https://gpsuperleague.github.io/GPSL/';
  v_link text;
BEGIN
  IF p_owner IS NULL OR p_subject_key IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO public.club_wire_alerts (
    owner_id, club_short_name, market, kind, subject_key,
    subject_name, amount, by_label, href
  )
  VALUES (
    p_owner, p_club, p_market, p_kind, p_subject_key,
    p_subject_name, p_amount, p_by, p_href
  )
  ON CONFLICT (owner_id, market, subject_key, kind) WHERE dismissed_at IS NULL
  DO UPDATE SET
    subject_name = excluded.subject_name,
    amount = excluded.amount,
    by_label = excluded.by_label,
    href = excluded.href,
    club_short_name = excluded.club_short_name,
    updated_at = now();

  DELETE FROM public.club_wire_alerts a
  WHERE a.owner_id = p_owner
    AND a.updated_at < now() - interval '3 days';

  IF lower(coalesce(p_kind, '')) = 'outbid'
     AND to_regprocedure('public.gpsl_discord_dm_owner(uuid,text,text,text)') IS NOT NULL THEN
    v_link := CASE
      WHEN nullif(btrim(coalesce(p_href, '')), '') IS NULL THEN v_base
      WHEN p_href ~* '^https?://' THEN p_href
      ELSE v_base || ltrim(p_href, '/')
    END;
    BEGIN
      PERFORM public.gpsl_discord_dm_owner(
        p_owner,
        'Outbid — ' || coalesce(nullif(btrim(p_subject_name), ''), 'listing'),
        format(
          E'You have been outbid on %s.\nNew high bid: ₿%s%s\n%s',
          coalesce(nullif(btrim(p_subject_name), ''), 'a listing'),
          to_char(coalesce(p_amount, 0), 'FM999,999,999,990'),
          CASE
            WHEN nullif(btrim(coalesce(p_by, '')), '') IS NOT NULL
              THEN E'\nBy: ' || btrim(p_by)
            ELSE ''
          END,
          v_link
        ),
        'dm_outbid:' || coalesce(p_market, '') || ':' || p_subject_key
          || ':' || coalesce(p_amount::text, '0')
      );
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'owner DM outbid: %', SQLERRM;
    END;
  END IF;
END;
$function$;

-- ---------------------------------------------------------------------------
-- Draft auction scheduled → inbox + DM all owners
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.owner_inbox_notify_draft_schedule_from_settings(
  p_old public.global_settings,
  p_new public.global_settings
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_start text;
  v_player_on boolean;
  v_manager_on boolean;
  v_player_notify boolean;
  v_manager_notify boolean;
  v_dedupe_ts text;
  v_player_start_changed boolean;
  v_manager_start_changed boolean;
  v_title text;
  v_body text;
  v_dedupe text;
  v_base text := 'https://gpsuperleague.github.io/GPSL/';
BEGIN
  v_player_on := coalesce(p_new.draft_auction_enabled, false);
  v_manager_on := coalesce(p_new.manager_draft_auction_enabled, false);
  v_player_start_changed :=
    p_new.draft_auction_start_time IS DISTINCT FROM p_old.draft_auction_start_time;
  v_manager_start_changed :=
    p_new.manager_draft_auction_start_time IS DISTINCT FROM p_old.manager_draft_auction_start_time;

  v_player_notify := v_player_on
    AND p_new.draft_auction_start_time IS NOT NULL
    AND (
      v_player_start_changed
      OR (v_player_on AND NOT coalesce(p_old.draft_auction_enabled, false))
    );

  v_manager_notify := v_manager_on
    AND p_new.manager_draft_auction_start_time IS NOT NULL
    AND (
      v_manager_start_changed
      OR (v_manager_on AND NOT coalesce(p_old.manager_draft_auction_enabled, false))
    );

  IF NOT v_player_notify AND NOT v_manager_notify THEN
    RETURN;
  END IF;

  v_dedupe_ts := floor(extract(epoch FROM coalesce(p_new.updated_at, now())))::text;

  IF v_player_notify THEN
    v_start := to_char(
      p_new.draft_auction_start_time AT TIME ZONE 'Europe/London',
      'Dy DD Mon YYYY HH24:MI'
    );
    v_title := 'Player draft auction scheduled';
    v_body := format(
      E'Player draft auction opens %s (UK).\nBidding closes at a secret random time — the countdown on the draft auction page never shows the exact moment in advance.\nCheck GPDB and Draft Auction.',
      v_start
    );
    v_dedupe := 'draft_scheduled:player:' || p_new.draft_auction_start_time::text || ':' || v_dedupe_ts;
    PERFORM public.owner_inbox_notify_all_clubs(
      'draft_scheduled',
      v_title,
      v_body,
      'draftauction.html',
      v_dedupe,
      NULL
    );
    PERFORM public.gpsl_discord_dm_all_club_owners(
      v_title,
      v_body || E'\n' || v_base || 'draftauction.html',
      'dm:' || v_dedupe
    );
  END IF;

  IF v_manager_notify THEN
    v_start := to_char(
      p_new.manager_draft_auction_start_time AT TIME ZONE 'Europe/London',
      'Dy DD Mon YYYY HH24:MI'
    );
    v_title := 'Manager draft auction scheduled';
    v_body := format(
      E'Manager draft auction opens %s (UK).\nBidding closes at a secret random time — the countdown on MGDB never shows the exact moment in advance.\nCheck MGDB and Manager Draft Auction.',
      v_start
    );
    v_dedupe := 'draft_scheduled:manager:' || p_new.manager_draft_auction_start_time::text || ':' || v_dedupe_ts;
    PERFORM public.owner_inbox_notify_all_clubs(
      'draft_scheduled',
      v_title,
      v_body,
      'manager_draftauction.html',
      v_dedupe,
      NULL
    );
    PERFORM public.gpsl_discord_dm_all_club_owners(
      v_title,
      v_body || E'\n' || v_base || 'manager_draftauction.html',
      'dm:' || v_dedupe
    );
  END IF;
END;
$function$;

-- ---------------------------------------------------------------------------
-- Special auction scheduled → inbox + DM all owners
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.special_auction_notify_scheduled(
  p_auction_id bigint,
  p_force boolean DEFAULT false
)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  a public.special_auctions%rowtype;
  v_start text;
  v_title text;
  v_body text;
  v_type_label text;
  v_count int := 0;
  v_dedupe text;
  v_href text;
  v_base text := 'https://gpsuperleague.github.io/GPSL/';
BEGIN
  IF to_regprocedure('public.owner_inbox_notify_all_clubs(text,text,text,text,text,bigint)') IS NULL THEN
    RAISE EXCEPTION 'owner_inbox_notify_all_clubs missing — run owner_inbox_notifications.sql';
  END IF;

  SELECT * INTO a FROM public.special_auctions WHERE id = p_auction_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Auction not found';
  END IF;

  IF a.status NOT IN ('scheduled', 'active') THEN
    RAISE EXCEPTION 'Auction must be scheduled or active to notify (status=%)', a.status;
  END IF;

  v_start := to_char(a.start_time AT TIME ZONE 'Europe/London', 'Dy DD Mon YYYY HH24:MI');
  v_type_label := CASE a.auction_type
    WHEN 'lowest_unique' THEN 'Lowest unique bid auction'
    WHEN 'snap' THEN 'Snap auction'
    WHEN 'blind_gauntlet' THEN 'Blind Gauntlet'
    ELSE 'Special auction'
  END;

  v_title := format('%s scheduled', v_type_label);

  IF a.auction_type = 'snap' THEN
    v_body := format(
      E'%s — %s\n\nOpens %s (UK).\nRuns about one hour; bidding ends at a secret random time in the final 10 minutes.\nClues unlock during the auction; the player identity is revealed when it ends.\n\nOpen Special Auction to take part.',
      v_type_label,
      coalesce(nullif(btrim(a.title), ''), 'Special auction'),
      v_start
    );
  ELSIF a.auction_type = 'blind_gauntlet' THEN
    v_body := format(
      E'%s — %s\n\nOpens %s (UK).\nTwo blind phases (Phase 1 → reveal → Phase 2). Check Special Auction / Blind Gauntlet for rules and fees.\n\nOpen Blind Gauntlet to take part.',
      v_type_label,
      coalesce(nullif(btrim(a.title), ''), 'Special auction'),
      v_start
    );
  ELSIF a.auction_type = 'lowest_unique' THEN
    v_body := format(
      E'%s — %s\n\nBidding window: %s (UK) until %s (UK).\nOne secret bid per club (nearest ₿1m). Lowest unique bid wins.\n\nOpen Special Auction to take part.',
      v_type_label,
      coalesce(nullif(btrim(a.title), ''), 'Special auction'),
      v_start,
      to_char(a.end_time AT TIME ZONE 'Europe/London', 'Dy DD Mon YYYY HH24:MI')
    );
  ELSE
    v_body := format(
      E'%s — %s\n\nOpens %s (UK)%s.\n\nOpen Special Auction to take part.',
      v_type_label,
      coalesce(nullif(btrim(a.title), ''), 'Special auction'),
      v_start,
      CASE
        WHEN a.end_time IS NOT NULL THEN
          ' until ' || to_char(a.end_time AT TIME ZONE 'Europe/London', 'Dy DD Mon YYYY HH24:MI') || ' (UK)'
        ELSE ''
      END
    );
  END IF;

  v_dedupe := 'special_auction_scheduled:' || a.id::text;
  IF p_force THEN
    v_dedupe := v_dedupe || ':resent:' || floor(extract(epoch FROM now()))::text;
  END IF;

  v_href := CASE
    WHEN a.auction_type = 'blind_gauntlet' THEN 'special_auction_gauntlet.html'
    ELSE 'special_auction.html'
  END;

  v_count := public.owner_inbox_notify_all_clubs(
    'special_auction_scheduled',
    v_title,
    v_body,
    v_href,
    v_dedupe,
    NULL
  );

  PERFORM public.gpsl_discord_dm_all_club_owners(
    v_title,
    v_body || E'\n' || v_base || v_href,
    'dm:' || v_dedupe
  );

  RETURN v_count;
END;
$function$;

SELECT jsonb_build_object(
  'dm_club', to_regprocedure('public.gpsl_discord_dm_club(text,text,text,text)') IS NOT NULL,
  'dm_all', to_regprocedure('public.gpsl_discord_dm_all_club_owners(text,text,text)') IS NOT NULL,
  'sched', to_regprocedure('public.competition_notify_scheduling_deadline_warnings(bigint)') IS NOT NULL,
  'deadline', to_regprocedure('public.owner_deadline_warning_tick()') IS NOT NULL,
  'wire', to_regprocedure('public.club_wire_push(uuid,text,text,text,text,text,numeric,text,text)') IS NOT NULL
) AS wired;
