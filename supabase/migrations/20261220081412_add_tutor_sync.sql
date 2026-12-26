-- Drive transcript sync: bookkeeping tables.
-- See docs/superpowers/specs/2026-12-16-drive-transcript-sync-design.md.
-- Content stays in lesson_embeddings and tutor_courses; these tables only
-- record what the sync has checked. Server (service role) access only.

-- One row per lecture found in a "Final (after QA)" folder, embedded or not.
create table if not exists public.tutor_sources (
  source_key       text primary key,            -- e.g. caption:F26_10-423_L04
  tutor_course_id  uuid references public.tutor_courses(id) on delete set null,
  status           text not null
                   check (status in ('imported', 'held', 'failed', 'removed')),
  fingerprint      text,                        -- srtMd5|publishMd5|finalMd5; null = unknown
  reason           text,                        -- why held or failed
  attempts         int not null default 0,      -- failed tries on this fingerprint
  missing_count    int not null default 0,      -- consecutive complete runs it was absent
  drive_folder     text,                        -- course folder name, for the admin page
  last_seen_at     timestamptz,
  last_imported_at timestamptz,
  updated_at       timestamptz not null default now()
);

-- Exactly one row: run lock, daily embedding spend, last run report.
create table if not exists public.tutor_sync_state (
  id              int primary key check (id = 1),
  locked_until    timestamptz not null default 'epoch',
  last_started_at timestamptz,
  last_success_at timestamptz,
  last_error      text,
  last_report     jsonb,
  spend_day       date,
  spend_usd       numeric(10, 6) not null default 0
);

insert into public.tutor_sync_state (id) values (1) on conflict do nothing;

alter table public.tutor_sources    enable row level security;
alter table public.tutor_sync_state enable row level security;

-- Adopt lectures already embedded by the laptop ingest script. A null
-- fingerprint makes the first sync re-check them; their source_hash is
-- unchanged, so nothing is re-embedded.
insert into public.tutor_sources (source_key, tutor_course_id, status, fingerprint, last_imported_at)
select source_key, min(tutor_course_id::text)::uuid, 'imported', null, max(created_at)
from public.lesson_embeddings
where source_type = 'caption'
group by source_key
on conflict do nothing;
