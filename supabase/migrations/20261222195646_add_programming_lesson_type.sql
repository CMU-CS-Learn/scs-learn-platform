-- Programming assignments become a lesson type of their own: the handout is
-- the lesson's writeup and the submission box comes with it. Its code,
-- grader and run spec live in programming_assignments
-- (20261222195645_add_programming_assignments.sql), linked by lesson_id.
alter table public.lessons drop constraint if exists lessons_type_check;
alter table public.lessons
  add constraint lessons_type_check check (type in ('lesson', 'quiz', 'external', 'programming'));
