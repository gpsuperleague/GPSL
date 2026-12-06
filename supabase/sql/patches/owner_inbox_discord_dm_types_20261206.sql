-- =============================================================================
-- Discord DM from owner_inbox_send for action-needed message types.
-- One place covers every sender. Deduped via 'dm:' || inbox dedupe_key.
-- Also strips duplicate DMs from wave-1 helpers that called DM separately.
-- Outbid stays on club_wire_push (not inbox). Safe re-run.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.owner_inbox_send(
  p_message_type text,
  p_title text,
  p_body text,
  p_recipient_club text DEFAULT NULL,
  p_owner_id uuid DEFAULT NULL,
  p_fixture_id bigint DEFAULT NULL,
  p_submission_id bigint DEFAULT NULL,
  p_transfer_history_id bigint DEFAULT NULL,
  p_transfer_listing_id bigint DEFAULT NULL,
  p_action_href text DEFAULT NULL,
  p_dedupe_key text DEFAULT NULL,
  p_gpsl_month text DEFAULT NULL,
  p_season_id bigint DEFAULT NULL,
  p_schedule_proposal_id bigint DEFAULT NULL
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_id bigint;
  v_club text := nullif(btrim(p_recipient_club), '');
  v_owner uuid := p_owner_id;
  v_base text := 'https://gpsuperleague.github.io/GPSL/';
  v_link text;
  v_dm_body text;
BEGIN
  IF v_club IS NULL AND p_owner_id IS NULL THEN
    RETURN NULL;
  END IF;
  IF v_club = 'FOREIGN' THEN
    RETURN NULL;
  END IF;

  IF p_dedupe_key IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.competition_inbox i WHERE i.dedupe_key = p_dedupe_key
  ) THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.competition_inbox (
    recipient_club_short_name, owner_id, message_type,
    fixture_id, submission_id, transfer_history_id, transfer_listing_id,
    title, body, action_href, dedupe_key, gpsl_month, season_id,
    schedule_proposal_id
  )
  VALUES (
    v_club, p_owner_id, p_message_type,
    p_fixture_id, p_submission_id, p_transfer_history_id, p_transfer_listing_id,
    p_title, p_body, p_action_href, p_dedupe_key, p_gpsl_month, p_season_id,
    p_schedule_proposal_id
  )
  RETURNING id INTO v_id;

  -- Action-needed / time-sensitive alerts → Discord DM the affected owner
  IF v_id IS NOT NULL
     AND p_message_type = ANY (ARRAY[
       -- scheduling
       'match_response_deadline_warning',
       'match_arrangement_deadline_warning',
       'match_time_proposed',
       'match_time_countered',
       'match_time_accepted',
       'match_time_proposal_sent',
       'match_time_counter_sent',
       'match_mutual_override_requested',
       'match_mutual_override_applied',
       'owner_deadline_warning',
       -- results
       'result_to_confirm',
       'result_rejected',
       -- matchday / checklist
       'matchday_squad_warning',
       'matchday_checklist',
       'club_checklist_issues',
       'match_checkin_open',
       -- discipline
       'fine_applied',
       'points_deduction',
       'match_forfeit_applied',
       'match_noshow_warning',
       'match_noshow_fine',
       'match_noshow_repeat_fine',
       'match_noshow_recorded',
       'match_noshow_both_miss',
       'match_noshow_fixture_forfeit',
       'match_noshow_open_play',
       'match_noshow_open_play_resolved',
       'match_noshow_strike_triple',
       -- transfers / auctions
       'transfer_signed',
       'transfer_sold',
       'draft_scheduled',
       'special_auction_scheduled'
     ])
     AND to_regprocedure('public.gpsl_discord_dm_owner(uuid,text,text,text)') IS NOT NULL
  THEN
    IF v_owner IS NULL AND v_club IS NOT NULL THEN
      SELECT c.owner_id INTO v_owner
      FROM public."Clubs" c
      WHERE c."ShortName" = v_club
      LIMIT 1;
    END IF;

    IF v_owner IS NOT NULL AND nullif(btrim(coalesce(p_title, '')), '') IS NOT NULL THEN
      v_link := CASE
        WHEN nullif(btrim(coalesce(p_action_href, '')), '') IS NULL THEN NULL
        WHEN p_action_href ~* '^https?://' THEN p_action_href
        ELSE v_base || ltrim(p_action_href, '/')
      END;
      v_dm_body := coalesce(p_body, '');
      IF v_link IS NOT NULL THEN
        v_dm_body := v_dm_body || E'\n' || v_link;
      END IF;

      BEGIN
        PERFORM public.gpsl_discord_dm_owner(
          v_owner,
          p_title,
          v_dm_body,
          'dm:' || coalesce(nullif(btrim(p_dedupe_key), ''), 'inbox:' || v_id::text)
        );
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'owner inbox DM %: %', p_message_type, SQLERRM;
      END;
    END IF;
  END IF;

  RETURN v_id;
END;
$function$;

-- ---------------------------------------------------------------------------
-- Remove duplicate DMs from wave-1 helpers (inbox_send now handles them)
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
    IF public.owner_inbox_send(
      'match_response_deadline_warning',
      'Reply deadline soon',
      format(
        'Reply to the pending match time for MD%s (%s) within about %s hours or face a ₿2.5m missed-response fine at month lock. Negotiation continues if you miss — fines can repeat each lock until you reply.',
        v_row.matchday,
        public.competition_gpsl_month_label(v_row.gpsl_month),
        greatest(1, ceil(v_hours))::int
      ),
      v_row.club, NULL, v_row.fixture_id,
      NULL, NULL, NULL,
      'fixture_schedule.html?fixture=' || v_row.fixture_id::text,
      'sched_due_warn:' || v_row.fixture_id::text || ':' || to_char(v_row.response_due_at, 'YYYYMMDDHH24'),
      v_row.gpsl_month, p_season_id, NULL
    ) IS NOT NULL THEN
      v_sent := v_sent + 1;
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

    IF public.owner_inbox_send(
      'match_arrangement_deadline_warning',
      'Propose match time soon',
      format(
        'As home for MD%s (%s), propose a kick-off before the play month opens. No proposal when the month opens is a strike: ₿500,000. Each later lock with still no proposal is another.',
        v_row.matchday,
        public.competition_gpsl_month_label(v_row.gpsl_month)
      ),
      v_row.club, NULL, v_row.fixture_id,
      NULL, NULL, NULL,
      'fixture_schedule.html?fixture=' || v_row.fixture_id::text,
      'sched_arr_warn:' || v_row.fixture_id::text || ':' || to_char(v_row.unlock_at, 'YYYYMMDD'),
      v_row.gpsl_month, p_season_id, NULL
    ) IS NOT NULL THEN
      v_sent := v_sent + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'sent', v_sent);
END;
$function$;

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

      BEGIN
        IF public.owner_inbox_send(
          'owner_deadline_warning',
          coalesce(v_item->>'title', 'Deadline soon'),
          format(
            E'%s\nDue %s.\n%s',
            coalesce(v_item->>'detail', 'This deadline is on your calendar.'),
            v_when,
            'Open My Calendar for the full list.'
          ),
          v_club,
          NULL,
          nullif(v_item->>'fixture_id', '')::bigint,
          NULL, NULL, NULL,
          coalesce(v_item->>'href', 'owner_calendar.html'),
          'owner_deadline_warn:' || coalesce(v_item->>'id', v_kind) || ':' || v_club,
          NULL,
          v_season,
          NULL
        ) IS NOT NULL THEN
          v_sent := v_sent + 1;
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
    PERFORM public.owner_inbox_notify_all_clubs(
      'draft_scheduled',
      'Player draft auction scheduled',
      format(
        E'Player draft auction opens %s (UK).\nBidding closes at a secret random time — the countdown on the draft auction page never shows the exact moment in advance.\nCheck GPDB and Draft Auction.',
        v_start
      ),
      'draftauction.html',
      'draft_scheduled:player:' || p_new.draft_auction_start_time::text || ':' || v_dedupe_ts,
      NULL
    );
  END IF;

  IF v_manager_notify THEN
    v_start := to_char(
      p_new.manager_draft_auction_start_time AT TIME ZONE 'Europe/London',
      'Dy DD Mon YYYY HH24:MI'
    );
    PERFORM public.owner_inbox_notify_all_clubs(
      'draft_scheduled',
      'Manager draft auction scheduled',
      format(
        E'Manager draft auction opens %s (UK).\nBidding closes at a secret random time — the countdown on MGDB never shows the exact moment in advance.\nCheck MGDB and Manager Draft Auction.',
        v_start
      ),
      'manager_draftauction.html',
      'draft_scheduled:manager:' || p_new.manager_draft_auction_start_time::text || ':' || v_dedupe_ts,
      NULL
    );
  END IF;
END;
$function$;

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

  v_count := public.owner_inbox_notify_all_clubs(
    'special_auction_scheduled',
    v_title,
    v_body,
    CASE
      WHEN a.auction_type = 'blind_gauntlet' THEN 'special_auction_gauntlet.html'
      ELSE 'special_auction.html'
    END,
    v_dedupe,
    NULL
  );

  RETURN v_count;
END;
$function$;

SELECT 'owner_inbox_send DM types wired'::text AS ok;
