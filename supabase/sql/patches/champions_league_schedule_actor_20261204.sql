-- RETIRED / NO-OP.
-- Do not patch GPSL fixture_schedule_propose (or other shared schedule RPCs) for winter cup.
-- Winter cup must stay separate from GPSL match scheduling.
-- Stripped by gpsl_schedule_strip_cl_hooks_20261205.sql.

SELECT false AS cl_must_not_patch_gpsl_propose;
