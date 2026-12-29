-- Which grading engine a course's programming assignments use.
-- null = the server default (GRADING_ENGINE in the environment, else "dummy").
--   dummy   - runs nothing; repeatable made-up scores (demo)
--   tango   - dev option: a local Tango server (Autolab's job runner)
--   autolab - the course's Autolab (not connected yet)
alter table public.courses
  add column if not exists grading_engine text
  check (grading_engine in ('dummy', 'tango', 'autolab'));
