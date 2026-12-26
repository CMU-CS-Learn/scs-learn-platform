-- AI tutor MVP: retrieval storage, course scoping and usage metering.
--
-- Supersedes the draft in add-lesson-embeddings.sql. That table was empty, so
-- this drops and recreates it rather than migrating data.
--
-- Embedding model: OpenAI text-embedding-3-small at its native 1536 dimensions,
-- stored as halfvec (2 bytes per number instead of 4), which halves the vectors
-- and their index without a measurable ranking change. embedding_model on every
-- row records which model produced it, so a later switch can re-embed from the
-- stored chunk_text without re-extracting anything.
--
-- Every table here has RLS on and no policies: only the server (service role)
-- reads or writes them. Browsers never touch them directly.

create extension if not exists vector with schema extensions;

drop function if exists public.match_lesson_chunks(extensions.vector, uuid, integer, boolean);
drop table if exists public.lesson_embeddings;

-- The courses the tutor can answer about. Lecture transcripts come from the
-- video pipeline, whose courses (e.g. F26 10-423) are not yet courses on the
-- platform, so the tutor has its own small course list. platform_course_id
-- links one to a real platform course once that course exists.
create table if not exists public.tutor_courses (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,            -- e.g. 'F26_10-423' (term_number)
  term text not null,                   -- e.g. 'F26'
  course_number text not null,          -- e.g. '10-423'
  title text not null,                  -- e.g. 'Generative AI'
  platform_course_id uuid references public.courses (id) on delete set null,
  lecture_count integer not null default 0,
  created_at timestamptz not null default now()
);
alter table public.tutor_courses enable row level security;

create table public.lesson_embeddings (
  id uuid primary key default gen_random_uuid(),
  -- Scope of every search. A question in one course never sees another's chunks.
  tutor_course_id uuid not null references public.tutor_courses (id) on delete cascade,
  -- Optional links into platform content, for sources that live there.
  lesson_id uuid references public.lessons (id) on delete cascade,
  lesson_block_id uuid references public.lesson_blocks (id) on delete cascade,
  source_type text not null check (
    source_type in ('caption', 'pdf', 'notes', 'quiz_question', 'content_html')
  ),
  -- Stable id of the source this chunk came from, e.g. 'caption:F26_10-423_L04'.
  -- Re-ingesting a source replaces its chunks by this key.
  source_key text not null,
  chunk_index integer not null,
  chunk_text text not null,
  -- Citation details: lecture number, t0/t1 seconds, page, etc.
  metadata jsonb not null default '{}'::jsonb,
  content_hash text not null,           -- sha256 of chunk_text
  source_hash text not null,            -- sha256 of the whole source at ingestion
  embedding_model text not null,        -- e.g. 'text-embedding-3-small'
  embedding extensions.halfvec(1536) not null,
  created_at timestamptz not null default now(),
  unique (source_key, chunk_index)
);

create index lesson_embeddings_embedding_idx
  on public.lesson_embeddings
  using hnsw (embedding extensions.halfvec_cosine_ops) with (m = 16, ef_construction = 64);
create index lesson_embeddings_course_idx
  on public.lesson_embeddings (tutor_course_id, source_type);
create index lesson_embeddings_source_idx
  on public.lesson_embeddings (source_key);

alter table public.lesson_embeddings enable row level security;

-- One row per tutor request, for rate limits, the daily budget kill switch and
-- cost tracking. Holds numbers only, never the question or answer text.
create table if not exists public.tutor_usage (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  tutor_course_id uuid references public.tutor_courses (id) on delete set null,
  outcome text not null check (outcome in ('answered', 'not_covered', 'refused', 'error')),
  model text,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  embedding_tokens integer not null default 0,
  cost_usd numeric(10, 6) not null default 0,
  top_similarity real,
  latency_ms integer,
  created_at timestamptz not null default now()
);
create index if not exists tutor_usage_user_time_idx on public.tutor_usage (user_id, created_at desc);
create index if not exists tutor_usage_time_idx on public.tutor_usage (created_at desc);
alter table public.tutor_usage enable row level security;

-- Nearest chunks within one tutor course. Iterative index scans keep scanning
-- the HNSW graph until enough rows pass the course filter, so filtered search
-- stays correct as the table grows across many courses. relaxed_order can
-- return candidates slightly out of order, so the outer query re-sorts them.
create or replace function public.match_tutor_chunks(
  query_embedding extensions.halfvec(1536),
  filter_tutor_course_id uuid,
  match_count integer default 5
)
returns table (
  id uuid,
  source_type text,
  source_key text,
  chunk_index integer,
  chunk_text text,
  metadata jsonb,
  similarity double precision
)
language sql
stable
set search_path = public, extensions
set hnsw.iterative_scan = relaxed_order
set hnsw.ef_search = 100
as $$
  select * from (
    select
      e.id,
      e.source_type,
      e.source_key,
      e.chunk_index,
      e.chunk_text,
      e.metadata,
      1 - (e.embedding <=> query_embedding) as similarity
    from public.lesson_embeddings e
    where e.tutor_course_id = filter_tutor_course_id
      and e.source_type <> 'quiz_question'
    order by e.embedding <=> query_embedding
    limit match_count
  ) hits
  order by similarity desc;
$$;

revoke execute on function public.match_tutor_chunks(extensions.halfvec, uuid, integer)
  from public, anon, authenticated;
