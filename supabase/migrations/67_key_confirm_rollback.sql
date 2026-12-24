-- 67_key_confirm_rollback.sql — undoes 67_key_confirm.sql.
--
-- Set the stage to "off" and let the backend cache expire (60 s) BEFORE running this: with the stage on, the worker
-- writes check_sheets.key_version / scheme_hash and check_key_versions rows, and those writes would fail once the
-- columns and the table are gone. (With the settings row gone the backend falls back to the CHECKER_KEY_CONFIRM
-- environment variable, default off.)
--
-- Loses the key-version history. The schemes themselves stay in check_sessions.rubric (key_pin and the per-question
-- provenance / key_check fields are extra keys there and are ignored by everything else), and every copy's
-- ai_result.key / ai_result.recheck stay as stored.

begin;

drop function if exists public.checker_key_confirm_stage();
drop table if exists public.check_key_versions;
drop table if exists public.checker_settings;
alter table public.check_sheets drop constraint if exists check_sheets_key_version_positive;
alter table public.check_sheets drop column if exists key_version;
alter table public.check_sheets drop column if exists scheme_hash;

commit;
