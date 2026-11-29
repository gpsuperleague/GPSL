-- A GPSL admin's own club gets 2 Natter posts in every GPSL month.
-- Pre-season, June and July stay at 2 (already the club limit).
-- League posts still do not use the club allowance.
-- Safe re-run.

DO $admin_two$
DECLARE
  v_sig text;
  v_def text;
  v_old text;
  v_new text;
BEGIN
  v_old := replace($old$  v_limit := public.natter_post_limit(v_month);$old$, E'\r\n', E'\n');
  v_new := replace($new$  v_limit := public.natter_post_limit(v_month);
  IF public.is_gpsl_admin() THEN
    v_limit := greatest(v_limit, 2);
  END IF;$new$, E'\r\n', E'\n');

  FOREACH v_sig IN ARRAY ARRAY[
    'public.natter_get_compose_state()',
    'public.natter_create_post(text,text)'
  ]
  LOOP
    v_def := replace(pg_get_functiondef(v_sig::regprocedure), E'\r\n', E'\n');
    IF position('greatest(v_limit, 2)' IN v_def) > 0 THEN
      CONTINUE;
    END IF;
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
      RAISE EXCEPTION 'admin two-post needle not unique in %', v_sig;
    END IF;
    EXECUTE replace(v_def, v_old, v_new);
  END LOOP;
END;
$admin_two$;

NOTIFY pgrst, 'reload schema';

SELECT jsonb_build_object(
  'compose', position('greatest(v_limit, 2)' IN pg_get_functiondef('public.natter_get_compose_state()'::regprocedure)) > 0,
  'create', position('greatest(v_limit, 2)' IN pg_get_functiondef('public.natter_create_post(text,text)'::regprocedure)) > 0
) AS admin_two_club_posts;
