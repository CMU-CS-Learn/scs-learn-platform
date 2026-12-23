-- Programming assignments captured by the course import, stored so that only
-- the grading engine is left to build: everything it needs to grade a
-- submission is here. Safe on a database that already has the tables.
--
-- Shapes of the jsonb columns are the TypeScript types in
-- lib/programming/types.ts - keep the two in step.
--
-- Access: service role only (RLS on, no policies). Grader files and
-- solutions must never reach students; starter files are served to them
-- later through short-lived signed URLs created on the server.

-- 1. Private storage. Not public: no URL works without a signed link.
insert into storage.buckets (id, name, public)
values ('course-private', 'course-private', false)
on conflict (id) do nothing;

-- 2. The assignment as students see it.
create table if not exists public.programming_assignments (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses (id) on delete cascade,
  -- The lesson holding the writeup. Null when the writeup wasn't imported.
  lesson_id uuid references public.lessons (id) on delete set null,
  title text not null,
  -- The code bundle's sourceRef ("github-repo:owner/repo", an archive's file id);
  -- a re-import skips bundles already stored for the course.
  source_ref text not null,
  source_url text,
  -- The writeup file's sourceRef, when one was matched.
  writeup_source_ref text,
  language text,
  -- What students upload: SubmissionSpec.
  submission jsonb not null default '{}'::jsonb,
  points numeric,
  -- [{ name, maxScore }]
  score_categories jsonb not null default '[]'::jsonb,
  -- Starter files students download: a zip in course-private. Null when the
  -- assignment has none (e.g. a Gradescope autograder with no handout).
  starter_storage_path text,
  starter_file_count integer,
  -- ready: everything the engine needs is known. needs_review: the instructor
  -- should check something first (see review_notes).
  status text not null default 'needs_review' check (status in ('ready', 'needs_review')),
  review_notes text[] not null default '{}',
  -- How the import read it (AssignmentDetails): role, summary, confidence.
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (course_id, source_ref)
);
alter table public.programming_assignments enable row level security;
create index if not exists programming_assignments_lesson_idx on public.programming_assignments (lesson_id);

-- 3. The grader: private files plus how to run them.
create table if not exists public.autograder_artifacts (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.programming_assignments (id) on delete cascade,
  format text not null check (format in ('autolab', 'gradescope', 'github_classroom', 'tests', 'none')),
  -- The bundle exactly as found (zip/tar), in course-private. Holds the
  -- grader files, and solutions when the bundle had them.
  storage_path text not null,
  archive_format text not null check (archive_format in ('zip', 'tar')),
  sha256 text not null,
  size_bytes bigint not null,
  file_count integer not null,
  -- Paths inside the archive: grader, tests, solutions.
  grader_files text[] not null default '{}',
  test_files text[] not null default '{}',
  solution_files text[] not null default '{}',
  -- RunSpec: image, setup, run command, timeout, where submissions go, how to read the score.
  run_spec jsonb not null default '{}'::jsonb,
  -- Filled in by the grading engine.
  image_ref text,
  smoke_test jsonb,
  created_at timestamptz not null default now()
);
alter table public.autograder_artifacts enable row level security;
create index if not exists autograder_artifacts_assignment_idx on public.autograder_artifacts (assignment_id);

-- 4. Explicit grants, whatever the project's default table privileges are.
revoke all on table public.programming_assignments, public.autograder_artifacts from anon, authenticated;
grant all on table public.programming_assignments, public.autograder_artifacts to service_role;
