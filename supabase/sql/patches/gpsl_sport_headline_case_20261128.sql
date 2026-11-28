-- Headlines are one case. Club names were staying in title case inside
-- capital-letter lines. Existing packs are unchanged. Safe to re-run.

CREATE OR REPLACE FUNCTION public.gpsl_sport_upper_headlines(p_page jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_page IS NULL OR jsonb_typeof(p_page) <> 'object' THEN p_page
    ELSE coalesce((
      SELECT jsonb_object_agg(
        e.key,
        CASE
          WHEN e.key = 'headline' AND jsonb_typeof(e.value) = 'string'
            THEN to_jsonb(upper(e.value #>> '{}'))
          WHEN e.key = 'stories' AND jsonb_typeof(e.value) = 'array'
            THEN coalesce((
              SELECT jsonb_agg(
                CASE
                  WHEN jsonb_typeof(s.value) = 'object' AND s.value ? 'headline'
                    THEN jsonb_set(
                      s.value,
                      '{headline}',
                      to_jsonb(upper(coalesce(s.value->>'headline', ''))),
                      true
                    )
                  ELSE s.value
                END
                ORDER BY s.ord
              )
              FROM jsonb_array_elements(e.value) WITH ORDINALITY AS s(value, ord)
            ), '[]'::jsonb)
          WHEN e.key = 'lead' AND jsonb_typeof(e.value) = 'object' AND e.value ? 'headline'
            THEN jsonb_set(
              e.value,
              '{headline}',
              to_jsonb(upper(coalesce(e.value->>'headline', ''))),
              true
            )
          ELSE e.value
        END
      )
      FROM jsonb_each(p_page) e
    ), '{}'::jsonb)
  END;
$$;

UPDATE public.gpsl_sport_editions e
SET
  front_page = public.gpsl_sport_upper_headlines(e.front_page),
  back_page = public.gpsl_sport_upper_headlines(e.back_page),
  detail = CASE
    WHEN e.detail IS NULL OR jsonb_typeof(e.detail) <> 'object' THEN e.detail
    ELSE coalesce((
      SELECT jsonb_object_agg(
        d.key,
        CASE
          WHEN d.key IN ('stats_page', 'match_page', 'internationals_page', 'friendlies_page')
            THEN public.gpsl_sport_upper_headlines(d.value)
          ELSE d.value
        END
      )
      FROM jsonb_each(e.detail) d
    ), e.detail)
  END;

SELECT e.gpsl_month, e.front_page->>'headline' AS headline
FROM public.gpsl_sport_editions e
WHERE e.season_id = 1
  AND e.gpsl_month = 'january';
