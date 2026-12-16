-- AI tutor: vector storage for retrieval-augmented answers.
--
-- Purely additive: enables pgvector and creates one new table plus one search
-- function. No existing table is altered.
--
-- Each row is one ~300-500 word chunk of course content (a slice of a lesson's
-- intro text, a notes block, a PDF, a video's captions, or a quiz prompt) with
-- the vector that represents its meaning. The tutor embeds a student's
-- question, finds the nearest chunks with match_lesson_chunks(), and sends only
-- those to Claude.
--
-- embedding is vector(1536) to match OpenAI text-embedding-3-small. If the
-- embedding model changes, the dimension changes with it; while this table is
-- empty that is a one-line alter.

create extension if not exists vector with schema extensions;

create table public.lesson_embeddings (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid not null references public.lessons (id) on delete cascade,
  -- Which exact source row the chunk came from, when there is one. Both are
  -- null for chunks taken from lessons.content_html. attachment_id is only
  -- needed for files with no block (a slide PDF is already reachable through
  -- its block); it is unused for now and can be dropped.
  lesson_block_id uuid references public.lesson_blocks (id) on delete cascade,
  attachment_id uuid references public.attachments (id) on delete cascade,
  source_type text not null check (
    source_type in ('content_html', 'notes', 'pdf', 'caption', 'quiz_question')
  ),
  -- Position of this chunk within its source, so chunks can be re-ordered.
  chunk_index integer not null default 0,
  chunk_text text not null,
  -- Where in the source the chunk sits, for citations: PDF page number,
  -- caption start/end seconds, slide number, etc.
  metadata jsonb not null default '{}'::jsonb,
  -- Hash of chunk_text, so re-running ingestion skips chunks that have not
  -- changed instead of paying to embed them again.
  content_hash text not null,
  embedding extensions.vector(1536) not null,
  created_at timestamptz not null default now()
);

create index lesson_embeddings_lesson_id_idx
  on public.lesson_embeddings (lesson_id);

create index lesson_embeddings_embedding_idx
  on public.lesson_embeddings
  using hnsw (embedding extensions.vector_cosine_ops);

-- RLS on with no policies: browsers (anon / signed-in students) can read and
-- write nothing here. Only the server, using the service role, touches this
-- table - ingestion writes it and the tutor route searches it.
alter table public.lesson_embeddings enable row level security;

-- Nearest-chunk search. Scoped to one course so a question asked in one course
-- never retrieves another course's material. Quiz prompts are excluded unless
-- the caller asks for them.
create or replace function public.match_lesson_chunks(
  query_embedding extensions.vector(1536),
  filter_course_id uuid,
  match_count integer default 5,
  include_quiz boolean default false
)
returns table (
  id uuid,
  lesson_id uuid,
  source_type text,
  chunk_text text,
  metadata jsonb,
  similarity double precision
)
language sql
stable
set search_path = public, extensions
as $$
  select
    e.id,
    e.lesson_id,
    e.source_type,
    e.chunk_text,
    e.metadata,
    1 - (e.embedding <=> query_embedding) as similarity
  from public.lesson_embeddings e
  join public.lessons l on l.id = e.lesson_id
  join public.units u on u.id = l.unit_id
  where u.course_id = filter_course_id
    and (include_quiz or e.source_type <> 'quiz_question')
  order by e.embedding <=> query_embedding
  limit match_count;
$$;

-- Service role only: the tutor route calls this server-side.
revoke execute on function public.match_lesson_chunks(extensions.vector, uuid, integer, boolean)
  from public, anon, authenticated;
