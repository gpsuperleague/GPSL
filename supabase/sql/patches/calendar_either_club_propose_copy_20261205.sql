-- Calendar + Club Wire: either-club propose, play-month lock, ₿500k both.
-- Removes retired ₿2.5m / home-must-propose / late-fee propose cards. Safe re-run.

DO $cal$
DECLARE
  v_oid oid;
  v_def text;
BEGIN
  SELECT p.oid INTO v_oid
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'owner_personal_deadlines'
  ORDER BY length(p.prosrc) DESC
  LIMIT 1;
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'owner_personal_deadlines missing';
  END IF;

  v_def := replace(pg_get_functiondef(v_oid), E'\r\n', E'\n');

  -- Either club; anyone proposed.
  v_def := replace(
    v_def,
    'v_home_proposed := public.match_schedule_home_has_proposed(r.id, now());',
    'v_home_proposed := public.match_schedule_anyone_has_proposed(r.id, now());'
  );
  v_def := replace(
    v_def,
    'WHEN v_side = ''home'' AND NOT v_home_proposed THEN ''propose''' || E'\n' ||
    '      ELSE ''waiting_home''',
    'WHEN NOT v_home_proposed THEN ''propose''' || E'\n' ||
    '      ELSE ''waiting'''
  );

  -- Drop retired late-fee propose card (48h before unlock).
  IF position('''late_fee:''' IN v_def) > 0 AND position('avoid late fee' IN v_def) > 0 THEN
    v_def := regexp_replace(
      v_def,
      E'\\s*IF r\\.unlock_at - interval ''48 hours'' > now\\(\\) THEN\\n' ||
      E'\\s*v_out := v_out \\|\\| jsonb_build_array\\(jsonb_build_object\\([\\s\\S]*?''late_fee:''[\\s\\S]*?\\)\\);\\n' ||
      E'\\s*END IF;\\n',
      E'\n',
      'g'
    );
  END IF;

  -- Propose card copy + pin to play-month lock when available.
  v_def := replace(
    v_def,
    'format(''Propose vs %s (avoid ₿2.5m)'', v_opp)',
    'format(''Propose vs %s (avoid ₿500k strike)'', v_opp)'
  );
  v_def := replace(
    v_def,
    '''detail'', ''Home must propose a kick-off before this GPSL month opens.''',
    '''detail'', ''Either club can propose. No proposal by the end of this play month is a ₿500k strike on both clubs.'''
  );

  -- Prefer calendar lock_at for the propose deadline stamp when the row has it.
  -- (Query already joins competition_season_calendar as cal on the fixture month.)
  IF position('cal.unlock_at,' IN v_def) > 0 AND position('cal.lock_at,' IN v_def) = 0 THEN
    v_def := replace(v_def, 'cal.unlock_at,', 'cal.unlock_at,' || E'\n' || '      cal.lock_at,');
  END IF;
  v_def := replace(
    v_def,
    E'''id'', ''propose:'' || r.id::text,\n' ||
    E'        ''kind'', ''propose'',\n' ||
    E'        ''at'', r.unlock_at,',
    E'''id'', ''propose:'' || r.id::text,\n' ||
    E'        ''kind'', ''propose'',\n' ||
    E'        ''at'', coalesce(r.lock_at, r.unlock_at),'
  );

  -- Reply copy: no ₿2.5m cascade.
  v_def := replace(
    v_def,
    '''detail'', ''Reply before this deadline. First overdue month lock warns; later locks while still overdue are ₿2,500,000.''',
    '''detail'', ''Reply within 48 hours. Missing it is a ₿500k strike. Still silent at the next month lock is another.'''
  );

  -- Show propose deadlines through the play lock, not only until month unlock.
  v_def := replace(
    v_def,
    E'AND cal.unlock_at > now()\n' ||
    E'      AND cal.unlock_at <= now() + interval ''150 days''',
    E'AND coalesce(cal.lock_at, cal.unlock_at) > now()\n' ||
    E'      AND coalesce(cal.unlock_at, cal.lock_at) <= now() + interval ''150 days'''
  );

  EXECUTE v_def;
END
$cal$;

DO $wire$
DECLARE
  v_def text;
BEGIN
  v_def := replace(pg_get_functiondef('public.club_wire_cutoffs()'::regprocedure), E'\r\n', E'\n');

  v_def := replace(
    v_def,
    '''Home should propose before this GPSL month opens. No proposal then is a strike on the home club: ₿500,000. After that, the away club can open it.''',
    '''Either club can propose. No proposal by the end of the play month is a ₿500k strike on both clubs.'''
  );
  v_def := replace(
    v_def,
    '''Either club can propose once this GPSL month opens. No proposal when it locks is a strike on the home club: ₿500,000.''',
    '''Either club can propose. No proposal by the end of the play window is a ₿500k strike on both clubs.'''
  );
  v_def := replace(
    v_def,
    'format(''Propose vs %s (avoid ₿2.5m)'', v_opp)',
    'format(''Propose vs %s (avoid ₿500k strike)'', v_opp)'
  );
  v_def := replace(
    v_def,
    '''Home must propose a kick-off before this GPSL month opens.''',
    '''Either club can propose. No proposal by the end of the play month is a ₿500k strike on both clubs.'''
  );

  EXECUTE v_def;
END
$wire$;

NOTIFY pgrst, 'reload schema';

SELECT jsonb_build_object(
  'calendar_old_gone', (
    SELECT position('avoid ₿2.5m' IN pg_get_functiondef(p.oid)) = 0
       AND position('Home must propose' IN pg_get_functiondef(p.oid)) = 0
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'owner_personal_deadlines'
    ORDER BY length(p.prosrc) DESC LIMIT 1
  ),
  'wire_home_should_gone', position(
    'Home should propose before this GPSL month opens'
    IN pg_get_functiondef('public.club_wire_cutoffs()'::regprocedure)
  ) = 0
) AS ok;
