-- Rollback of 68_result_links.sql (was 66_result_links.sql before the 24 Dec 2026 renumbering). Every /r/ link stops working (the backend shows "link expired"); the send-queue
-- state and number confirmations are lost. 52's /p/ links are not affected.
begin;
drop function if exists public.result_link_viewed(text);
drop function if exists public.result_link_resolve(text);
drop function if exists public.confirm_parent_phone(uuid, text);
drop function if exists public.result_link_confirm_name(text);
drop function if exists public.result_link_revoke(text);
drop function if exists public.result_link_opened(text, text, numeric, numeric, boolean);
drop function if exists public.result_links_ensure(uuid);
drop function if exists public.a4_parent_e164(text);
drop function if exists public.a4_result_token();
drop table if exists public.parent_phone_confirmations;
drop table if exists public.result_links;
notify pgrst, 'reload schema';
commit;
