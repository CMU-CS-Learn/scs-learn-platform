-- Allow "rubric" graders: grader projects that draft a per-assignment rubric
-- (e.g. assignments/<id>/config.yaml + checks, often LLM-assisted) from a
-- student's repository. The import stores them in autograder_artifacts.
alter table public.autograder_artifacts drop constraint if exists autograder_artifacts_format_check;
alter table public.autograder_artifacts
  add constraint autograder_artifacts_format_check
  check (format in ('autolab', 'gradescope', 'github_classroom', 'rubric', 'tests', 'none'));
