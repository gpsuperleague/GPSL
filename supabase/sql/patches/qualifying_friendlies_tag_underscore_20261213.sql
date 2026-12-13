-- Qualifying friendlies: owner tags may contain _ and . (Flip_Klopps, mirec.official).
-- Also accept a Discord nick after the tag: Flip_Klopps - Barcelona | BAR 6 - 1 v2lu3
-- Run in the Supabase SQL editor. Safe to re-run.
-- Redeploy discord-friendlies-ingest so the channel scan uses the same rule.

CREATE OR REPLACE FUNCTION public.qualifying_friendlies_parse_scoreline(p_content text)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
AS $function$
DECLARE
  v_raw text := btrim(coalesce(p_content, ''));
  v_m text[];
  v_l text;
  v_r text;
  v_sl int;
  v_sr int;
  v_token text := '[A-Za-z0-9._]{2,32}';
  v_nick text := '(?:\s+-\s+[^|]+\|\s*[A-Za-z0-9]{2,8})?';
BEGIN
  v_raw := regexp_replace(v_raw, E'[\\u2013\\u2014\\u2212\\u2010\\u2011]', '-', 'g');
  v_raw := regexp_replace(v_raw, E'[\\u200B-\\u200D\\uFEFF]', '', 'g');
  v_raw := btrim(v_raw);

  -- A) @tag [ - Club | CODE] score - score @tag [ - Club | CODE]
  v_m := regexp_match(
    v_raw,
    '^@?(' || v_token || ')' || v_nick || '\s+(\d{1,2})\s*-\s*(\d{1,2})\s+@?(' || v_token || ')' || v_nick || '$'
  );
  IF v_m IS NOT NULL THEN
    v_l := upper(v_m[1]);
    v_sl := v_m[2]::int;
    v_sr := v_m[3]::int;
    v_r := upper(v_m[4]);
  ELSE
    -- B) @tag [ - Club | CODE] score - @tag [ - Club | CODE] score
    v_m := regexp_match(
      v_raw,
      '^@?(' || v_token || ')' || v_nick || '\s+(\d{1,2})\s*-\s*@?(' || v_token || ')' || v_nick || '\s+(\d{1,2})$'
    );
    IF v_m IS NULL THEN
      RETURN NULL;
    END IF;
    v_l := upper(v_m[1]);
    v_sl := v_m[2]::int;
    v_r := upper(v_m[3]);
    v_sr := v_m[4]::int;
  END IF;

  IF v_l IS NULL OR v_r IS NULL OR v_l = v_r THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'tag_left', v_l,
    'score_left', v_sl,
    'tag_right', v_r,
    'score_right', v_sr
  );
END;
$function$;

COMMENT ON FUNCTION public.qualifying_friendlies_parse_scoreline(text) IS
  'Parse qualifying friendlies. Tags may include _ and . Optional @. Optional Discord nick " - Club | CODE" after a tag.';
