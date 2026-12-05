-- Qualifying friendlies: accept optional @ before owner tags.
-- Example: @yuma 2-1 @opponent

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
BEGIN
  v_raw := regexp_replace(v_raw, E'[\\u2013\\u2014\\u2212\\u2010\\u2011]', '-', 'g');
  v_raw := regexp_replace(v_raw, E'[\\u200B-\\u200D\\uFEFF]', '', 'g');
  v_raw := btrim(v_raw);

  -- A) @tag score - score @tag
  v_m := regexp_match(
    v_raw,
    '^@?([A-Za-z0-9]{2,32})\s+(\d{1,2})\s*-\s*(\d{1,2})\s+@?([A-Za-z0-9]{2,32})$'
  );
  IF v_m IS NOT NULL THEN
    v_l := upper(v_m[1]);
    v_sl := v_m[2]::int;
    v_sr := v_m[3]::int;
    v_r := upper(v_m[4]);
  ELSE
    -- B) @tag score - @tag score
    v_m := regexp_match(
      v_raw,
      '^@?([A-Za-z0-9]{2,32})\s+(\d{1,2})\s*-\s*@?([A-Za-z0-9]{2,32})\s+(\d{1,2})$'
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
  'Parse qualifying friendlies: "@tag 2-1 @tag" or "tag 2-1 tag" (optional @, en-dashes ok).';
