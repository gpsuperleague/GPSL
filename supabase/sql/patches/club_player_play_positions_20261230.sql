-- Owner-only extra positions a player can play fully.
-- Players.Position stays the registered position shown on the database and listings.
-- Marks are cleared when the player's club changes, including release and sale.
-- Safe to re-run. Does not change any lineup.

CREATE TABLE IF NOT EXISTS public.club_player_play_positions (
  club_short_name text NOT NULL,
  player_id text NOT NULL,
  positions text[] NOT NULL DEFAULT '{}'::text[],
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT club_player_play_positions_pkey PRIMARY KEY (club_short_name, player_id)
);

CREATE INDEX IF NOT EXISTS club_player_play_positions_player_idx
  ON public.club_player_play_positions (player_id);

ALTER TABLE public.club_player_play_positions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS club_player_play_positions_owner ON public.club_player_play_positions;
CREATE POLICY club_player_play_positions_owner
  ON public.club_player_play_positions
  FOR ALL
  TO authenticated
  USING (upper(btrim(club_short_name)) = upper(btrim(coalesce(public.my_club_shortname(), ''))))
  WITH CHECK (upper(btrim(club_short_name)) = upper(btrim(coalesce(public.my_club_shortname(), ''))));

DROP POLICY IF EXISTS club_player_play_positions_admin_read ON public.club_player_play_positions;
CREATE POLICY club_player_play_positions_admin_read
  ON public.club_player_play_positions
  FOR SELECT
  TO authenticated
  USING (public.is_gpsl_admin());

REVOKE ALL ON public.club_player_play_positions FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.club_player_play_positions TO authenticated;

CREATE OR REPLACE FUNCTION public.club_save_player_play_positions(
  p_player_id text,
  p_positions text[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_club text := upper(btrim(coalesce(public.my_club_shortname(), '')));
  v_player text := btrim(coalesce(p_player_id, ''));
  v_owner text;
  v_main text;
  v_clean text[] := '{}'::text[];
  v_item text;
  v_allowed text[] := ARRAY[
    'GK', 'CB', 'LB', 'RB', 'DMF', 'CMF', 'AMF', 'LMF', 'RMF', 'LWF', 'RWF', 'SS', 'CF'
  ];
BEGIN
  IF v_club = '' THEN
    RAISE EXCEPTION 'No club linked to your account';
  END IF;
  IF v_player = '' THEN
    RAISE EXCEPTION 'player_id required';
  END IF;

  SELECT upper(btrim(coalesce(p."Contracted_Team", ''))),
         upper(btrim(coalesce(p."Position", '')))
    INTO v_owner, v_main
  FROM public."Players" p
  WHERE p."Konami_ID"::text = v_player;

  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'Player not found';
  END IF;
  IF v_owner IS DISTINCT FROM v_club THEN
    RAISE EXCEPTION 'That player is not in your squad';
  END IF;

  IF p_positions IS NOT NULL THEN
    FOREACH v_item IN ARRAY p_positions LOOP
      v_item := upper(btrim(coalesce(v_item, '')));
      v_item := CASE v_item
        WHEN 'LW' THEN 'LWF'
        WHEN 'RW' THEN 'RWF'
        WHEN 'LM' THEN 'LMF'
        WHEN 'RM' THEN 'RMF'
        WHEN 'ST' THEN 'CF'
        WHEN 'CM' THEN 'CMF'
        WHEN 'DM' THEN 'DMF'
        WHEN 'AM' THEN 'AMF'
        ELSE v_item
      END;
      IF v_item = '' OR v_item = v_main OR NOT (v_item = ANY (v_allowed)) THEN
        CONTINUE;
      END IF;
      IF NOT (v_item = ANY (v_clean)) THEN
        v_clean := array_append(v_clean, v_item);
      END IF;
    END LOOP;
  END IF;

  IF coalesce(array_length(v_clean, 1), 0) = 0 THEN
    DELETE FROM public.club_player_play_positions
    WHERE player_id = v_player
      AND upper(btrim(club_short_name)) = v_club;
  ELSE
    INSERT INTO public.club_player_play_positions (club_short_name, player_id, positions, updated_at)
    VALUES (v_club, v_player, v_clean, now())
    ON CONFLICT (club_short_name, player_id)
    DO UPDATE SET positions = EXCLUDED.positions, updated_at = now();
  END IF;

  RETURN jsonb_build_object('ok', true, 'player_id', v_player, 'positions', to_jsonb(v_clean));
END;
$function$;

REVOKE ALL ON FUNCTION public.club_save_player_play_positions(text, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.club_save_player_play_positions(text, text[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.trg_players_clear_play_positions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_old text := upper(nullif(btrim(coalesce(OLD."Contracted_Team", '')), ''));
  v_new text := upper(nullif(btrim(coalesce(NEW."Contracted_Team", '')), ''));
BEGIN
  IF v_new IS NOT DISTINCT FROM v_old THEN
    RETURN NEW;
  END IF;
  DELETE FROM public.club_player_play_positions
  WHERE player_id = NEW."Konami_ID"::text;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS players_clear_play_positions ON public."Players";
CREATE TRIGGER players_clear_play_positions
  AFTER UPDATE OF "Contracted_Team" ON public."Players"
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_players_clear_play_positions();

SELECT
  to_regclass('public.club_player_play_positions') IS NOT NULL AS table_ready,
  EXISTS (
    SELECT 1 FROM pg_proc
    WHERE proname = 'club_save_player_play_positions'
  ) AS save_ready,
  EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'players_clear_play_positions'
  ) AS reset_ready,
  position(
    'DELETE FROM public.club_player_play_positions'
    IN pg_get_functiondef('public.trg_players_clear_play_positions()'::regprocedure)
  ) > 0 AS reset_deletes_marks,
  position(
    'That player is not in your squad'
    IN pg_get_functiondef('public.club_save_player_play_positions(text, text[])'::regprocedure)
  ) > 0 AS owner_only_save;
