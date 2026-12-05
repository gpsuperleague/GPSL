-- RETIRED / NO-OP.
-- Do not patch GPSL fixture_schedule_accept for winter cup.
-- Winter cup must stay separate from GPSL match scheduling.
-- The earlier string-replace into accept broke GPSL accepts (p_fixture_id).
-- Stripped by gpsl_schedule_strip_cl_hooks_20261205.sql.

SELECT false AS cl_must_not_patch_gpsl_accept;
