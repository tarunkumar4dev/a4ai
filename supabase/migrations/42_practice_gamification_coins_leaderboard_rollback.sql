-- 42_practice_gamification_coins_leaderboard_rollback.sql
-- Reverts migration 42 objects (keeps profiles.coins / profiles.total_coins_earned / coin_transactions intact).
begin;

drop function if exists public.get_student_leaderboard(text, text, text, integer, integer, text);
drop function if exists public.report_practice_question_issue(bigint, text, text);
drop function if exists public.mark_achievement_seen(text[]);
drop function if exists public.get_my_achievements();
drop function if exists public.get_my_streak_and_calendar(text, integer);
drop function if exists public.get_my_coin_summary();
drop function if exists public.get_my_practice_summary(text);
drop function if exists public.clear_practice_mark(bigint);
drop function if exists public.record_practice_mark(bigint, text);
drop function if exists public.get_practice_history(text, text, integer, integer, integer);
drop function if exists public.get_practice_bookmarks(text, text, integer, integer);
drop function if exists public.toggle_practice_bookmark(bigint);
drop function if exists public.complete_practice_session(uuid, integer, integer);
drop function if exists public.update_practice_session_cursor(uuid, integer, integer);
drop function if exists public.skip_practice_question(uuid, bigint);
drop function if exists public.reveal_practice_answer(uuid, bigint);
drop function if exists public.submit_practice_answer(uuid, bigint, integer, text, text, integer[], text);
drop function if exists public.submit_practice_answer(uuid, bigint, integer, text, text);
drop function if exists public.get_practice_questions(text, text, text, text, text, uuid, boolean, integer, integer);
drop function if exists public.start_or_resume_practice_session(text, text, text, text, text, uuid, boolean);
drop function if exists public.get_practice_chapter_stats(text, text);
drop function if exists public.save_my_student_profile(text, text, text);
drop function if exists public.set_my_practice_class(text);

drop function if exists public.a4_safe_display_name(text, text);
drop function if exists public.a4_recompute_student_stats(uuid, text);
drop function if exists public.a4_student_streak(uuid, text);
drop function if exists public.a4_recompute_practice_session(uuid);
drop function if exists public.a4_ensure_profile(uuid);
drop function if exists public.a4_check_short_answer(text, text);
drop function if exists public.a4_is_question_verifiable(jsonb, text, text, text);
drop function if exists public.a4_question_answer_mode(jsonb, text, text, text);
drop function if exists public.a4_question_answer_mode(jsonb, text, text);
drop function if exists public.a4_match_option_indices(text, text[]);
drop function if exists public.a4_match_option_index(text, text[]);
drop function if exists public.a4_clean_answer(text);
drop function if exists public.a4_parse_options(jsonb, text, text);
drop function if exists public.a4_parse_options(jsonb);
drop function if exists public.a4_norm_text(text);
drop function if exists public.a4_subject_spellings(text);
drop function if exists public.a4_resolve_tz(text);

drop index if exists public.ncert_questions_practice_lookup_idx;
drop index if exists public.ncert_practice_attempts_verified_date_idx;
drop index if exists public.profiles_student_lb_idx;
drop index if exists public.coin_transactions_positive_created_idx;
drop index if exists public.coin_transactions_user_created_idx;
drop index if exists public.coin_transactions_idempotency_uidx;

alter table public.coin_transactions
  drop constraint if exists coin_transactions_event_type_check,
  drop column if exists metadata,
  drop column if exists idempotency_key,
  drop column if exists session_id,
  drop column if exists question_id,
  drop column if exists source,
  drop column if exists event_type;

drop table if exists public.ncert_practice_issue_reports;
drop table if exists public.student_achievement_badges;
drop table if exists public.achievement_badge_definitions;
drop table if exists public.student_practice_stats;
drop table if exists public.ncert_practice_daily_activity;
drop table if exists public.ncert_practice_bookmarks;
drop table if exists public.ncert_practice_rewards;
drop table if exists public.ncert_practice_attempts;
drop table if exists public.ncert_practice_sessions;
drop table if exists public.coin_reward_rules;

alter table public.profiles
  drop constraint if exists profiles_class_grade_check,
  drop column if exists class_grade;

commit;

notify pgrst, 'reload schema';
