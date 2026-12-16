# SCS Learn AI Tutor: Retrieval Backend Design

**Status:** Draft for review. Nothing in this document has been built or applied. No code, migration, or production Supabase change has been made.
**Date:** 2026-11-26
**Author:** Spandan Chandra (technical and product lead for the tutor), with Claude
**Reviewer:** Professor Phillip Compeau

---

## 1. Summary

The AI tutor answers a student's question using the course's own material (lecture captions, slides, notes) instead of generic knowledge. This document designs the **retrieval backend**: the part that, given a question, finds the few most relevant pieces of course material quickly and cheaply, so Claude only reads those.

**The design in one paragraph.** Course content is cut ahead of time into ~250-word chunks and each chunk is converted into a vector (a list of 768 numbers that encodes its meaning) using the open-weight model `BAAI/bge-base-en-v1.5`. Chunks, vectors, and a keyword index live in **one Postgres table in the existing Supabase project** (pgvector). When a student asks a question, the question is embedded with the same model, and **one database call** runs a semantic (meaning) search inside that student's course and returns the top ~5 chunks. A keyword search can be merged in, but our first local test (Section 11.5) showed that a plain merge did *not* improve results, so it is optional until it proves a gain. Those chunks, plus the question, go to Claude, which writes the answer and streams it back. A similarity check lets the system skip the Claude call entirely when nothing relevant exists. Nothing in this design needs a new paid service beyond a tiny hosted embedding call per question, and every choice is made so it still works, or can be changed cheaply, at 10x to 100x today's data.

**Why this matters for cost.** At question time the vector search is a few milliseconds and costs nothing extra. The dominant per-question cost is the Claude call, which is controlled by sending only ~5 short chunks, using a small model tier, capping output, rate limiting, and skipping the call when retrieval finds nothing. Section 8 gives estimates.

### Key decisions at a glance

| Topic | Decision | Who decided |
|---|---|---|
| Embedding model | `BAAI/bge-base-en-v1.5`, 768 dimensions, MIT licence | Spandan (from retrieval test) |
| Chunking | ~250 words, ~15% overlap | Spandan (from retrieval test) |
| Planned later move | `bge-small-en-v1.5` (384 dims) or half-precision when storage nears the free-tier limit | Spandan |
| Keep switching cheap | Keep raw chunk text, add `embedding_model` column, store `course_id` on each chunk | Spandan |
| Vector store | Postgres + pgvector in the existing Supabase project | Proposed, agreed in discussion |
| Search style | Semantic search first; keyword leg optional until it proves a gain (11.5) | Hybrid proposed in discussion; revised after the local test |
| Vector storage type | `halfvec(768)` from day one | Claude's call, pending Spandan's OK (Section 4.3) |
| Query-time embedding | Hosted inference API for the same bge-base model | Claude's call, pending verification (Section 6.3) |
| Final context size | 5 chunks to start, tuned down if quality allows | Claude's call (Section 6.5) |

---

## 2. Goals, non-goals, anti-goals

### Goals
1. **Low latency.** Time to first word of an answer under about 2 seconds typical; retrieval itself (embed + search) under about 300 ms at the 95th percentile. These are targets to be measured, not measurements.
2. **Near-zero marginal cost.** The tutor is free to students. Cost per question must be small enough that unexpected usage cannot create a bill nobody planned for.
3. **Grounded answers.** Answers come from the student's own course material, with enough metadata (lesson, timestamp, page) to cite the source.
4. **Ready for 10x to 100x more data** (more courses, semesters, and above all lecture captions) without a rewrite: filtered search that stays fast, incremental and resumable ingestion, re-embedding that does not mean re-paying for everything.
5. **UI-agnostic.** The backend serves the tutor wherever it appears in the student experience; it does not assume a single page.

### Non-goals (for this design)
- The chat UI, and where the tutor appears in the product.
- Caption/transcript production (that is the video pipeline's job).
- Fine-tuning or training any model.
- A dedicated vector database, a re-ranking model, or query rewriting by an LLM. These are noted as future levers (Section 10) but not built now.

### Anti-goals (would make this a failure even if it "works")
- Leaking another course's material into an answer.
- Revealing quiz answers (`answer_key`) or answer files.
- Surprise cost: an unbounded Claude bill from abuse or a loop.
- A design that forces re-paying to re-process all content whenever one thing changes.
- Publishing student speech or identities from lecture transcripts (Section 12).

---

## 3. Context and constraints

- **Platform:** Next.js (a newer version than commonly known; `scs-learn-platform/AGENTS.md` requires reading the bundled docs in `node_modules/next/dist/docs/` before writing Next.js code) on **Vercel**, with **Supabase** (Postgres + Auth + Storage). Anthropic SDK is already a dependency.
- **Supabase project:** "SCS Learn" (the only SCS project; app not yet live). pgvector 0.8.2 is already enabled and an empty `lesson_embeddings` table plus a draft search function already exist from an earlier draft (1536-dimension). Because the table is empty, changing it now is cheap.
- **Data volume today (per project notes, verify against the live database before relying on it):** roughly 258 attachments, a few hundred lesson blocks. About 147 video blocks (YouTube links only; the words are not in the database), 64 slide-file blocks, 5 course-notes blocks, plus quiz question groups. `lessons.content_html` is empty for every lesson.
- **Content structure:** `courses > units > lessons > lesson_blocks`. A block's `kind` decides where its content lives (video, slide_file, course_notes, question_group).
- **Transcripts** are produced by the video pipeline on national supercomputers (PSC Bridges-2, NCSA Delta) and currently do not reach the platform database.
- **Access model:** Supabase Auth users (students, instructors, admins). Sign-ups are paused (Phillip's decision; do not change).
- **Free to run.** Every choice is weighed against cost at larger scale, not just today.
- **Credentials needed later (not present yet):** `SUPABASE_SERVICE_ROLE_KEY`, `ANTHROPIC_API_KEY`, and an embeddings-hosting key. Server-side only; never exposed to the browser.
- **Local dev auth bypass** (uncommitted edits to `proxy.ts` and `lib/auth/session.ts`) must not be pushed. The tutor route must not depend on it.

---

## 4. Data model

### 4.1 What changes from the earlier draft

The draft migration (`supabase/migrations/add-lesson-embeddings.sql`) is superseded by the following. Because the live table is empty, this is a drop-and-recreate (or a replacement migration), not a data migration.

| Draft | This design | Why |
|---|---|---|
| `embedding vector(1536)` | `embedding halfvec(768)` | Matches bge-base; half precision roughly halves vector storage (4.3) |
| no `course_id` on the table | `course_id` stored on every chunk | Course filter becomes a direct index lookup instead of two joins; works with the vector index (4.4) |
| no keyword index | generated `tsv` column + GIN index | Exact-term matching that vectors miss (4.5) |
| no model record | `embedding_model` column | Know which model produced each vector; makes a later model switch safe |
| `content_hash` only | adds `source_key` and `source_hash` | Skip unchanged chunks *and* unchanged whole sources; replace a source's chunks atomically |
| `attachment_id` (unused) | dropped | Not needed; slide PDFs are reachable through their block |

### 4.2 Proposed table (illustrative sketch, not applied)

```sql
-- ILLUSTRATIVE. To be validated on a local/dev Supabase before any production change.
create table public.lesson_embeddings (
  id               uuid primary key default gen_random_uuid(),
  course_id        uuid not null references public.courses (id) on delete cascade,
  lesson_id        uuid not null references public.lessons (id) on delete cascade,
  lesson_block_id  uuid references public.lesson_blocks (id) on delete cascade,
  source_type      text not null check (source_type in
                     ('notes','pdf','caption','quiz_question','content_html')),
  source_key       text not null,        -- stable id of the source, e.g. 'block:<uuid>:caption'
  chunk_index      integer not null,
  chunk_text       text not null,        -- raw text kept so we can re-embed without re-extracting
  metadata         jsonb not null default '{}'::jsonb,  -- {t0,t1} seconds, page, slide, lecture...
  content_hash     text not null,        -- sha256 of chunk_text
  source_hash      text not null,        -- sha256 of the full source text at ingestion time
  embedding_model  text not null,        -- e.g. 'BAAI/bge-base-en-v1.5'
  embedding        extensions.halfvec(768) not null,
  tsv              tsvector generated always as (to_tsvector('english', chunk_text)) stored,
  created_at       timestamptz not null default now(),
  unique (source_key, chunk_index)
);

create index lesson_embeddings_embedding_idx on public.lesson_embeddings
  using hnsw (embedding extensions.halfvec_cosine_ops) with (m = 16, ef_construction = 64);
create index lesson_embeddings_tsv_idx    on public.lesson_embeddings using gin (tsv);
create index lesson_embeddings_course_idx on public.lesson_embeddings (course_id, source_type);

alter table public.lesson_embeddings enable row level security;   -- no policies: server (service role) only
```

Which `source_type` values are actually embedded is covered in Section 5.1. `content_html` stays in the allowed list only because the earlier draft had it; it is empty today.

### 4.3 Why half precision (`halfvec`) from day one

Each vector is 768 numbers. Full precision stores each number in 4 bytes; half precision stores it in 2. Search only depends on the *ranking* of closeness, which the lost trailing digits almost never change. Changing the column type later means rewriting a large table and rebuilding the index, so it is cheapest to choose now. pgvector 0.7 and later support `halfvec`, and 0.8.2 is already installed.

Honest sizing: the vector and its index halve, but chunk text and the keyword index are also stored, so the **total per-chunk saving is about a third**, not a half (4.6).

### 4.4 Why `course_id` lives on every chunk

A chunk is the smallest unit: `course > unit > lesson > block > chunk`. In the draft, a chunk only knew its `lesson_id`, so finding its course meant joining `lessons` and `units` for every candidate. Stamping `course_id` on the chunk lets the database apply "this course only" as a plain filter **during** the vector search.

Why this matters at scale: an approximate (HNSW) vector index that is filtered *after* it returns candidates can come back with fewer results than requested, and slower. pgvector 0.8 adds **iterative index scans** (`hnsw.iterative_scan`), which keep scanning until enough rows pass the filter. Combined with a direct `course_id` column this stays correct and fast as the table grows.

Why course and not lesson or unit: the course is the boundary of what a student may ask about, and a good answer often comes from an earlier lesson. A `unit_id` can be added later for "ask about this week" features at negligible cost. Only the labels the filter needs are copied down, because each copied label must be kept in sync (if a lesson is ever moved to another course, its chunks must be updated; this is rare).

### 4.5 Keyword index

Vectors capture topic but blur exact terms ("Dijkstra" vs "Prim", a function name, "HW3 problem 2", "BWT"). Postgres full-text search adds a second index over the actual words:

- **Ahead of time:** each chunk's text is normalised (lower-cased, stemmed, filler words dropped) into the `tsv` column; a GIN index maps each word to the chunks containing it (like a book's back-of-book index).
- **At question time:** the question gets the same normalisation, matching chunks are looked up in the index, and they are ranked.

**Important caveat (a correction to an earlier explanation in our discussion):** Postgres's built-in ranking functions (`ts_rank`, `ts_rank_cd`) score by how often query words appear and how close together they are. They do **not** automatically give extra weight to rare words (no inverse-document-frequency weighting, as BM25 does). So "rare words count more" is **not** free in plain Postgres. Options, to be decided by evaluation (Section 11):

1. Plain `ts_rank_cd` with an OR query (baseline; simplest).
2. Add rare-word weighting ourselves using per-word document counts (`ts_stat`, refreshed after ingestion).
3. Use a true BM25 extension if Supabase offers one (availability not yet checked).

Measured locally (11.5): Postgres `ts_rank_cd` reached 47% top-5 against 56% for BM25 on our set, consistent with the missing rare-word weighting. The keyword leg is currently optional (see Section 11.5).

Also: Postgres's `websearch_to_tsquery` ANDs all words, so a natural-language question rarely matches anything. The keyword leg must build an **OR** query from the question's content words. And the `english` text-search configuration stems words, which can mangle technical terms; the builder should compare it with the `simple` configuration on the evaluation set.

### 4.6 Storage estimates (assumptions stated; must be measured after first ingestion)

Assumptions: a 75-minute lecture is about 11,000 words, so about 52 chunks at 250 words with 15% overlap. Per chunk, approximately: vector 1.5 KB, text 1.5 KB, keyword column 0.8 KB, row overhead 0.2 KB, HNSW index 1.8 KB, GIN index 0.8 KB, so **about 6.6 KB per chunk** with `halfvec(768)`.

| Scale | Chunks (approx) | Estimated DB size, bge-base halfvec(768) | Notes |
|---|---|---|---|
| Today's first ingest (147 videos + 64 slide PDFs + notes) | ~10,000 | ~70 MB | Well within free tier |
| ~1,000 lectures | ~52,000 | ~340 MB | Close to the 500 MB free-tier database limit once other app data is counted |
| 10x that (~10,000 lectures) | ~520,000 | ~3.4 GB | Needs a paid Supabase plan (Pro includes 8 GB) |
| 100x lecture volume | ~5,000,000 | ~34 GB | Needs bge-small, partitioning, or a dedicated vector service (Section 10) |

For comparison, full-precision vectors would be about 9.5 KB per chunk (~495 MB at 52,000 chunks, i.e. at the free-tier limit), and `bge-small` at 384 dimensions with half precision about 5.1 KB per chunk (~265 MB). Supabase's free tier lists 500 MB database size and Pro 8 GB (verify current terms and whether limits are per project or per organisation before relying on them).

---

## 5. Ingestion (building the index)

Ingestion runs **offline and incrementally**, not in the request path.

### 5.1 What gets embedded

| Source | Where the text is | Embed? | Notes |
|---|---|---|---|
| Video lecture captions | Pipeline outputs in the shared Drive folder "Renders" (an English `.srt` per lecture); not in DB | **Yes (biggest source)** | Only privacy-cleared, QA-approved English captions. **Student speech must never be stored** (5.6). Metadata: lecture, `t0`/`t1` seconds, chapter title. |
| Slide PDFs (`pdf_embed`) | Supabase storage | **Yes, if the PDFs have real text** | Unknown whether they do; if they are scanned images, text extraction/OCR is a separate cost. Metadata: page/slide number. |
| Course notes (`body_html`) | `lesson_blocks.body_html` | **Yes** | Strip HTML to text. Small today (5 blocks). |
| Slide text in `body_html` | `lesson_blocks.body_html` | **Yes** | Same as notes. |
| Quiz questions (`prompt_text`) | `questions` | **Optional, off by default** | `prompt_text` only, **never** `answer_key`. Excluded from search unless a caller opts in, so the tutor does not hand out quiz material. |
| `lessons.content_html` | empty everywhere | No | Not a real source today. |
| Loose Drive attachments (~194 of 258) | Google Drive links | **No, by default** | Source files and answer files (`*_Answers*`); purpose unknown (open question). |

### 5.2 Pipeline

```
extract text → chunk (250 words, 15% overlap) → hash → skip unchanged → embed → upsert
```

1. **Extract** plain text per source (HTML to text, PDF to text per page, captions with timestamps).
2. **Chunk** with the same scheme as the evaluation (`rag-eval/chunker.py`: ~250 words, 15% overlap). For captions, keep each chunk's start/end time in `metadata`. The chunking scheme is **locked** for the first ingest because changing it later means re-embedding everything.
3. **Hash.** Compute `source_hash` (whole source) and `content_hash` (each chunk).
4. **Skip unchanged.** If a source's `source_hash` matches what is stored for its `source_key`, skip the whole source. If it changed, replace that source's chunks (delete by `source_key`, insert new) in one transaction, re-embedding only chunks whose `content_hash` is new.
5. **Embed** in batches with the same model and runtime used at query time (see 5.3).
6. **Upsert** with the service role. Batches are idempotent and resumable: re-running after a failure repeats no completed work.

**Cost:** embedding is run on your own hardware (laptop, lab machine, or the same supercomputer that produces captions) with the open-weight model, so ingestion embedding is free. If it were run on a hosted API instead, 52,000 chunks of about 330 tokens is roughly 17 million tokens, on the order of a dollar at current hosted bge-base pricing.

### 5.3 Query/ingestion model parity (must be tested)

Chunks and questions must be embedded by the **same model, same weights, same pooling and normalisation**, or their vectors are not comparable. The evaluation used `fastembed`, whose `bge-base-en-v1.5` entry appears to load a **quantised ONNX** copy (`Qdrant/bge-base-en-v1.5-onnx-Q`), whereas a hosted API typically runs full precision. These should give nearly identical vectors, but this is an **acceptance test, not an assumption**: embed ~100 sample chunks and all 32 test questions both ways and confirm cosine similarity between the two versions is very close to 1 and that top-5 results do not change. If they differ, ingest with the same implementation that serves queries.

### 5.4 The query prefix

BGE v1.5 models document an optional instruction sentence ("Represent this sentence for searching relevant passages: ") that can be put in front of *questions* (not chunks). The evaluation did **not** use it (fastembed's `query_embed` embeds the question unchanged for these models). **Decision: production uses no prefix, to match the measured 72%.** Re-testing with the prefix on the 32 questions is a cheap optional experiment; whatever is chosen must be identical in evaluation and production.

### 5.5 Recording the model

Each row stores `embedding_model` as a precise identifier (model name plus revision, and precision if relevant). This is what makes a later model change auditable and lets two models coexist during a migration.

### 5.6 Caption source and student privacy

**What the shared Drive folder "Renders" contains** (inspected 2026-11-26: the file listing and two small metadata files only; no caption text was read or copied into this document). Per lecture, named `<term>_<course>_L<NN>` (for example `S26_10-423_L02`):

- the rendered `.mp4`;
- an English `.srt` caption file, plus translated `.srt` files (es, fr, ar, hi, zh-Hans);
- `.timeline.json` (not yet inspected);
- `.publish.json`: title, summary, **chapters with start times**, tags, playlist, instructors;
- `.final.json`: render checks (`checks.ok`, mute check), consent mode, and `status` fields including `final_approved` and `youtube_video_id`.

Other observations: at least four courses appear (15-110, 17-445, 10-423, 11-768) across S26 and F26 terms, which also gives us more than one course for evaluation (Section 11). The folder is updated continuously and lectures are re-rendered. The same lecture can exist in several places ("First cut", "Final (after QA)", "Archive", a "Consented no-blur trial", and files marked "(TO DELETE)").

**Student speech is not safe to store.** One lecture's metadata showed a "consented" render mode in which student-speech mutes, caption redaction, and question cards were deliberately *skipped* because those students had signed a recording release (scoped to that course and term). Captions from such renders contain student speech. A release for publishing a video is not obviously permission to place students' words in a database that an AI then quotes, so this design does not rely on it.

**Rules for caption ingestion (a proposal for the builder and the pipeline owner to confirm):**

1. Ingest only **English** captions from lectures whose `.final.json` shows the privacy checks passed and an approval recorded (`status.final_approved` set), taken from the final location and never from "First cut", "Archive", trial folders, or "(TO DELETE)" files.
2. **Exclude consented-mode renders by default.** Including any of them requires an explicit decision from Phillip/CMU, separately from the video release.
3. Prefer instructor-only text. If `timeline.json` carries speaker roles, build chunks from instructor-labelled segments only. If it does not, first confirm with the pipeline owner exactly what "caption redaction" removes before anything is stored.
4. Skip translated captions (bge-base-en is English-only, and translations would duplicate content).
5. Join each lecture to its platform lesson through `youtube_video_id` and the video block's `video_url`.
6. Because the folder keeps changing, detect changes by Drive modified time or checksum, then rely on `source_hash` to replace a lecture's chunks when it is re-rendered (timestamps shift on re-render).
7. Store the chapter title and start time from `.publish.json` in each chunk's `metadata`, so answers can cite "Scaled Dot-Product Attention, 23:34". A one-chunk lecture summary (summary plus chapter list) could help broad questions; treat it as an experiment for the evaluation, not a decision. The chunking scheme (250 words, 15% overlap) stays unchanged.
8. Reading the folder needs a Drive credential with access to the shared drive; who owns that credential is part of open question 5 in Section 12.

**Status of the folder as inspected on 2026-11-26:** the "Final (after QA)" folder holds four lectures from 17-445 Machine Learning in Production (Fall 2026). All four passed the pipeline's mute and privacy checks and are not consented-mode, but **none has `status.final_approved` set**, so under rule 1 none qualifies for production ingestion yet. Two pitfalls for the builder: file numbers do not match lecture numbers (`F26_17-445_L05` is titled "Lecture 4: Model Quality", because the file number is the recording number), so lectures must be joined by `youtube_video_id`, never by the number; and `.final.json` flag notes quote fragments of the lecture, so only `.srt` and `.publish.json` should ever be read for ingestion, not `.final.json` text.

---

## 6. Query path (answering a question)

### 6.1 Flow

```
Student question (any page of the app)
 │
 ▼
[Vercel route handler]  POST /api/tutor
 ├─ 1. Authenticate (real signed-in user), validate course_id, rate-limit
 ├─ 2. Cap and normalise the question
 ├─ 3. (later) exact-match answer cache lookup
 ├─ 4. Embed the question (hosted bge-base)  ───────────────┐
 ├─ 5. ONE database call: match_course_chunks(...)  ◄───────┘
 │       ├─ semantic: nearest ~20 chunks in this course (HNSW)
 │       ├─ keyword : best ~20 chunks in this course (GIN)
 │       └─ merge by rank (reciprocal rank fusion) → top ~5
 ├─ 6. Gate: nothing relevant? → short "can you tell me more?" reply, NO Claude call
 ├─ 7. Build prompt: instructions + excerpts + (trimmed) history + question
 └─ 8. Claude → stream answer to the student, plus source citations
```

Steps 4 and 5 are the "retrieval" the design optimises. Steps 6 to 8 are where cost is controlled.

### 6.2 The one database call (illustrative sketch, not applied)

A single SQL function does both searches and the merge, so there is one round trip. Rough shape:

```sql
-- ILLUSTRATIVE. Validate on dev. Called server-side only (service role).
create or replace function public.match_course_chunks(
  query_embedding  extensions.halfvec(768),
  query_text       text,
  filter_course_id uuid,
  match_count      int     default 5,
  candidate_count  int     default 20,
  include_quiz     boolean default false
)
returns table (id uuid, lesson_id uuid, lesson_block_id uuid, source_type text,
               chunk_text text, metadata jsonb,
               similarity double precision, rrf_score double precision)
language sql stable
set search_path = public, extensions
set hnsw.iterative_scan = 'relaxed_order'   -- keep scanning until the filter is satisfied
set hnsw.ef_search = 100
as $$
  with sem as (
    select e.id, 1 - (e.embedding <=> query_embedding) as sim,
           row_number() over (order by e.embedding <=> query_embedding) as r
    from lesson_embeddings e
    where e.course_id = filter_course_id
      and (include_quiz or e.source_type <> 'quiz_question')
    order by e.embedding <=> query_embedding
    limit candidate_count
  ),
  kw as (
    -- OR-style query from the question's content words (not websearch's AND)
    select e.id,
           row_number() over (order by ts_rank_cd(e.tsv, q.tsq) desc) as r
    from lesson_embeddings e,
         lateral (select replace(plainto_tsquery('english', query_text)::text, ' & ', ' | ')::tsquery as tsq) q
    where e.course_id = filter_course_id
      and (include_quiz or e.source_type <> 'quiz_question')
      and e.tsv @@ q.tsq
    order by ts_rank_cd(e.tsv, q.tsq) desc
    limit candidate_count
  ),
  fused as (
    select coalesce(s.id, k.id) as id,
           coalesce(1.0/(60 + s.r), 0) + coalesce(1.0/(60 + k.r), 0) as rrf,
           s.sim
    from sem s full outer join kw k on k.id = s.id
  )
  select e.id, e.lesson_id, e.lesson_block_id, e.source_type, e.chunk_text, e.metadata,
         f.sim, f.rrf
  from fused f join lesson_embeddings e on e.id = f.id
  order by f.rrf desc
  limit match_count;
$$;

revoke execute on function public.match_course_chunks(extensions.halfvec, text, uuid, int, int, boolean)
  from public, anon, authenticated;     -- service role only
```

Notes for the builder:
- Given the local test (11.5), this hybrid function is the **optional variant**. The baseline to build first is the `sem` CTE alone, with the same course filter, returning the top 5. Add the keyword leg only if it beats that baseline on the extended question set.
- **Reciprocal rank fusion (RRF)** scores each chunk by `1/(60 + rank)` in each list and sums them; a chunk ranking well in both rises to the top. It needs no tuning between the two score scales. The constant 60 is the conventional default.
- With iterative scans in `relaxed_order`, results can be slightly out of order; re-sort (as the final `order by` does) or use `strict_order`. Validate behaviour on the installed pgvector 0.8.2.
- When a course has few chunks the planner may prefer an exact scan over the index; that is fine and accurate.
- The function returns raw `similarity` (cosine) as well as `rrf_score`, because the relevance gate (6.4) needs the raw similarity; RRF scores are rank-based and cannot say "nothing relevant".
- Passing the vector through the Supabase client's RPC call is by string or array parameter; confirm the exact format on dev.

### 6.3 Where the question is embedded (decision and verification needed)

The model must run somewhere at question time. A Vercel function is a poor home for it (no GPU, slow cold starts, large model files). Supabase's built-in edge runtime ships only `gte-small`, not bge-base, and bge-base would likely exceed edge function memory/CPU limits. Options:

| Option | Cost | Latency | Catch |
|---|---|---|---|
| **A. Hosted inference API for bge-base-en-v1.5** (Cloudflare Workers AI lists this exact model; Hugging Face endpoints are an alternative) | Cloudflare lists about $0.067 per million input tokens with a free allowance of 10,000 neurons/day (about 1.65 M tokens/day for this model, by our arithmetic). A question is ~30 tokens, so 100,000 questions is about 3 M tokens, around $0.20. | One short HTTPS call | Extra vendor; confirm pricing, limits and that the hosted weights match (5.3). Cloudflare indicates it may move away from "neuron" pricing; re-check. |
| B. Run quantised bge-base inside the Vercel function (transformers.js/ONNX) | Function compute time | Slow cold starts (seconds) | Heavy, fragile, close to bundle size limits |
| C. Small always-on server (Fly, Railway, a Hugging Face Space) | Free tiers sleep; paid tiers cost monthly | Fast when awake | Most to maintain |

**Recommendation: A.** It is the cheapest at this volume, adds no server to maintain, and uses the model that was tested. **This must be verified before commitment:** current price and limits, free-tier behaviour at the limit (Cloudflare states operations fail past the free allowance without a paid plan), region and latency from Vercel, and embedding parity (5.3). Put the embedding call behind a thin interface (`embedQuery(text) -> number[]`) so the provider or model can change without touching the search function.

**Graceful degradation:** if the embedding service is down or slow, the route falls back to **keyword-only** retrieval (the keyword leg needs no vector) rather than failing.

### 6.4 The relevance gate (skip Claude when nothing relevant exists)

If the best semantic hit's cosine similarity is below a threshold, return a short "I couldn't find that in this course's materials; can you tell me more about what you're asking?" reply with **no Claude call**. This protects both cost and correctness (it stops the tutor inventing an answer when the course does not cover the question).

Do **not** include "the keyword search found nothing" in the gate: an OR keyword query still matched 11 of 12 off-topic questions in the local test (11.5). In that test a threshold near 0.6 separated answerable questions (top-1 cosine 0.605 to 0.805) from off-topic ones (0.399 to 0.594), but the off-topic questions were obviously unrelated. The threshold must be calibrated on a larger set that includes **near-miss questions** (a real topic the course does not cover), which the evaluation set does not yet contain (Section 11).

### 6.5 Context size

The measured metric (72%) is **top-5** retrieval. Sending 4 chunks would mean running below what was measured. **Start at 5 chunks** (about 1,650 tokens of context at ~330 tokens per chunk), and tune down to 4 or 3 only if the evaluation shows quality holds. Fewer chunks is the single biggest per-question input cost lever.

### 6.6 Short or vague questions

The vector length is fixed (768 numbers) regardless of input length, so nothing is "unfilled". A very short question like "recursion?" simply carries little meaning, so its vector lands in a vague spot. Mitigations, cheapest first: the keyword leg handles single distinctive terms; the relevance gate asks for clarification; for follow-up questions in a chat, embed the previous user message together with the new one; optionally bias toward the lesson the student is currently on (the API accepts an optional `lessonId` hint, Section 7).

### 6.7 Latency budget (targets, to be measured)

| Step | Target (p95) |
|---|---|
| Auth + validation + rate limit check | under 30 ms |
| Embed the question (hosted API) | under 150 ms |
| Database function (both searches + merge) | under 50 ms at current scale |
| Network between Vercel and Supabase | keep in the same region |
| **Retrieval subtotal** | **under about 300 ms** |
| Claude time to first token (streamed) | about 0.5 to 1.5 s, dominated by model tier |

Levers: set the Vercel function region to match the Supabase region; use the Supabase client over HTTPS (stateless, suitable for serverless; avoids exhausting direct database connections); stream the answer so the student sees words immediately.

---

## 7. API contract (UI-agnostic)

```
POST /api/tutor
Request:  { courseId, message, history?: [{role, content}] (last <= 6 turns),
            context?: { lessonId? } }
Response: streamed. First event: sources [{lessonId, lessonBlockId, sourceType, metadata}],
          then text deltas, then a final event with usage and latency.
Errors:   401 not signed in; 400 bad input; 429 rate limited; 503 temporary failure.
```

- It takes a `courseId` and an optional `lessonId` hint, so it works from any page (lesson, dashboard, course home) without assuming one location.
- The `sources` event lets any UI render citations ("Lecture 5, 12:34", "Slide deck, page 7") from chunk metadata.
- Read the bundled Next.js docs in `node_modules/next/dist/docs/` before writing the route handler or streaming response (project rule).

---

## 8. Cost model

### 8.1 Per-question cost (estimates from current list prices; verify at launch)

Embedding the question and the database search are effectively free at this scale. The Claude call dominates.

Assumed token budget per question: system instructions ~400, five chunks ~1,650, trimmed history ~400, question ~40, so **about 2,500 input tokens**, and about **300 output tokens** (answers capped).

| Model tier (cached list price) | Input $/M | Output $/M | Approx. cost per question | Approx. per 10,000 questions |
|---|---|---|---|---|
| Claude Haiku 5.5 | $0.10 | $0.50 | about $0.0004 | about $4 |
| Claude Sonnet 5.5 | $2.00 | $10.00 | about $0.008 | about $80 |
| Claude Opus 5.5 | $4.00 | $20.00 | about $0.016 | about $160 |

Caveats:
- Figures exclude "thinking" tokens, which bill as output. Haiku 5.5 and Sonnet 5.5 think by default; set a low effort level and cap output to keep this small, and measure real usage from `response.usage`.
- Haiku 5.5 prices are for prompts up to 100K tokens, far above our 2,500.
- **Model tier is an open decision** that needs a quality check: the cheapest tier that gives accurate, grounded answers on real course questions should be used. Starting with Haiku 5.5, falling back to Sonnet 5.5 only if quality is insufficient, is the cost-first path.
- Prompt caching helps only if the repeated prefix exceeds the model's minimum cacheable length; our system prompt is short and the chunks change on every question, so **do not count on caching** for savings. Verify with `usage.cache_read_input_tokens`.

### 8.2 Cost controls (all cheap to build; priority order)

1. **Relevance gate**: no Claude call when retrieval finds nothing (6.4).
2. **Small context**: 5 chunks, tuned down; trimmed history (last few turns only).
3. **Output cap** (`max_tokens`) and a concise-answer instruction.
4. **Smallest adequate model tier**, chosen by evaluation.
5. **Per-student rate limit** (for example a daily question cap), stored in a small Postgres counter table via RPC (no extra service).
6. **Global daily budget kill switch**: when the day's token spend passes a set amount, the tutor returns a polite "try again tomorrow" message.
7. **Answer cache (later, optional):** exact-match cache keyed on (course, normalised question, content version) for standalone first-turn questions. Not built initially; add only if logs show repeated questions.

### 8.3 Fixed and growing costs

| Item | Today | At 10x | At 100x |
|---|---|---|---|
| Ingestion embedding | free (own hardware) | free | free |
| Question embedding | free allowance or cents | about a dollar | about tens of dollars |
| Supabase storage | free tier | paid plan likely (about $25/month Pro plan listed; verify) | larger compute and plan, or smaller vectors |
| Claude answers | the dominant cost; see 8.1 | scales with usage | scales with usage, controlled by 8.2 |

---

## 9. Security and access

- **RLS on, no policies, execute revoked** on the search function from `public`, `anon`, `authenticated`: only the server (service role) touches the table. The service role key is server-only and never carries a `NEXT_PUBLIC_` prefix.
- **Authentication:** the route requires a real signed-in user and validates that `courseId` exists. Rate limiting keys on the real user id. (The local dev bypass uses a fake zero-UUID user; it is dev-only and must never be pushed.)
- **No cross-course leakage:** the course filter is part of the one SQL function and is covered by a test (Section 11).
- **No quiz-answer leakage:** `answer_key` is never embedded; quiz prompts are excluded from search by default; `*_Answers*` attachment files are not ingested.
- **Prompt injection:** the question is untrusted, and course text may contain odd instructions. Excerpts are delimited and the system prompt states that excerpts and the question are data, that answers come only from the excerpts, and that the system prompt is not to be revealed.
- **Privacy of logs:** student questions are personal data. Log metadata (course, timing, chunk ids, top similarity, token counts, error type) by default; whether to store question text is Phillip's decision (Section 12).

---

## 10. Scaling plan

The design should still work, or change cheaply, at 10x to 100x. What changes and when:

| Trigger | Lever | Cost to do it |
|---|---|---|
| Storage near plan limit | Move to `bge-small-en-v1.5` (384 dims) and/or stay on `halfvec`; re-embed from stored raw text (free, own hardware) | Blue/green: create a new table with the new dimension, backfill from `chunk_text`, switch the function, drop the old. No re-chunking and no re-extraction because raw text is kept. |
| Vector search slows (p95 over about 100 ms) | Tune `ef_search`/`m`; keep the HNSW index in memory (larger Supabase compute) | Config change / compute upgrade |
| One huge course dominates | Partition by `course_id` or build partial HNSW indexes per large course | Migration, no app change |
| Keyword quality plateaus | Document-frequency weighting or a BM25 extension (4.5) | Contained in the SQL function |
| Retrieval quality plateaus | Add a re-ranker over the top 20, or query rewriting for follow-ups | New step in the route; adds latency and cost, so only if measured gains justify it |
| Tens of millions of chunks | Dedicated vector service, binary quantisation with re-scoring | Large; not needed for foreseeable scale |
| Repeated questions are common | Exact-match, then semantic, answer cache | Small table and a lookup step |

**Hard-to-undo decisions, made now deliberately:** embedding model and dimension (cheap while the table is empty, expensive later); chunking scheme (locked at 250 words / 15% for the first ingest); `halfvec` vs full precision (chosen now to avoid a table rewrite). **Cheap to change later:** `m`/`ef_search`, k, thresholds, answer model tier, rate limits, keyword ranking method.

**Do not over-build now:** no re-ranker, no semantic cache, no dedicated vector database, no LLM query rewriting. Each is a noted lever with a trigger above.

---

## 11. Evaluation and acceptance

### 11.1 What exists

A harness in `rag-eval/` (chunker, 32 anchored questions, scoring script). Reported retrieval of the correct lecture segment within the top 5: **bge-base 72%, bge-small 63%, plain keyword search 56%.**

### 11.2 Limits of that evidence (stated plainly)

- Small: 32 questions over 8 lectures from **one course**; differences of a few points are within noise.
- `nomic-embed-text-v1.5` was never tested (a model download exists locally; no results were recorded) and no OpenAI comparison was run.
- Only lecture **captions** were tested. Slides and notes were not.
- No unanswerable or off-topic questions, which the relevance gate needs.
- The "keyword 56%" implementation (likely a BM25-style library) may not match Postgres `ts_rank_cd`; confirm and re-measure the actual SQL.
- Quantised ONNX embeddings were used (5.3).

### 11.3 Plan to firm it up (before or during build)

1. Re-run the harness through the **real** SQL function: semantic-only vs keyword-only vs hybrid, at k = 3, 4, 5.
2. Extend the set: more questions, more than one course (the "Renders" folder holds captions from at least four), some slide/notes questions, and about 20 **unanswerable/off-topic** questions to calibrate the gate threshold.
3. Embedding parity test, hosted vs local (5.3).
4. Prefix on/off test (5.4), optional.
5. A small answer-quality check: for ~30 questions, does the chosen Claude tier give correct, grounded answers from the 5 chunks (and decline when it should)?

### 11.4 Acceptance criteria for "retrieval backend done"

- Hybrid retrieval is **at least as good as** semantic-only on the extended set (target: at or above 72% top-5 on the original 32).
- p95 retrieval latency (embed + database) under about 300 ms at current scale, measured end to end from Vercel.
- Zero cross-course results in an automated test; zero `answer_key` text anywhere in the table.
- Re-running ingestion on unchanged content embeds nothing new (idempotence); an interrupted run resumes without redoing completed sources.
- Hosted-vs-local embedding parity confirmed.
- Measured per-question cost reported against the estimates in 8.1.

### 11.5 Local test results (2026-11-26): hybrid did not beat semantic-only

A throwaway local experiment (nothing in Supabase, no platform code touched). Same data and chunking as the earlier harness: 333 chunks (250 words, 15% overlap) from the 8 lectures, the same 32 anchored questions, `bge-base-en-v1.5` via the same quantised fastembed model (no query prefix). Semantic search was an exact cosine search over all chunks (HNSW approximates this). The keyword legs ran in a real local Postgres 16 with the GIN index and the design's OR-query. pgvector was not available locally. Scripts live in the session scratchpad, not in the repo.

| Method | Top-1 | Top-3 | **Top-5** | MRR |
|---|---|---|---|---|
| **Semantic only** | 37.5% | 56.2% | **71.9%** | 0.502 |
| Keyword: BM25 (rare-word weighted, Python) | 34.4% | 46.9% | 56.2% | 0.447 |
| Keyword: Postgres `ts_rank` (frequency only) | 34.4% | 50.0% | 53.1% | 0.432 |
| Keyword: Postgres `ts_rank_cd`, `english` | 28.1% | 46.9% | 46.9% | 0.392 |
| Keyword: Postgres `ts_rank_cd`, `simple` | 18.8% | 21.9% | 25.0% | 0.241 |
| Keyword: Postgres AND query | 0% | 0% | 0% | 0.001 |
| Hybrid: semantic + Postgres `ts_rank_cd` (equal-weight RRF) | 40.6% | 50.0% | 53.1% | 0.490 |
| Hybrid: semantic + BM25 (equal-weight RRF) | 37.5% | 50.0% | 65.6% | 0.484 |
| Best weighted hybrids tried (keyword weight 0.25 to 0.5, 5 to 10 keyword results) | 34 to 41% | 47 to 59% | 56 to 69% | 0.46 to 0.51 |

**What it shows**

1. **Semantic-only reproduces the earlier numbers**: 71.9% top-5 here against the reported 72%, and BM25 at 56.2% against the reported 56%. So the earlier "plain keyword" baseline was BM25-like, and this test is consistent with it.
2. **No hybrid variant beat semantic-only** on this set. Equal-weight fusion with Postgres keyword ranking dropped top-5 from 72% to 53%; the best weighted variants reached at most 69%. The keyword leg pushed keyword-only matches into the top 5 and displaced correct semantic hits.
3. **Postgres's built-in ranking is weaker than BM25** (47% vs 56% top-5), consistent with its lack of rare-word weighting (Section 4.5).
4. **The AND query is unusable**: every answerable question got zero matches. The keyword leg must use OR (as the sketch does).
5. **The "no keyword hit" half of the relevance gate does not work**: with an OR query, 11 of 12 off-topic questions still matched at least one chunk. The gate must rest on semantic similarity alone (6.4).
6. **A similarity gate separated the questions cleanly**: top-1 cosine was 0.605 to 0.805 for answerable questions and 0.399 to 0.594 for off-topic ones, so a threshold near 0.6 sorted all 44 correctly. Treat this as encouraging, not settled: the 12 off-topic questions were obviously unrelated (pizza, passports), and near-miss questions would score closer.
7. **A top-20 candidate list is too short on this corpus**: the correct chunk was in the semantic top 20 only 75% of the time, which caps any fusion that starts from 20 candidates. Candidate list size is a tuning parameter to revisit on a larger corpus.

**Caveats:** 32 questions, so one question is 3.1 points and differences under about 6 points are noise; one course, 333 chunks; the questions are natural-language paraphrases, which favour semantic search, and **exact-term questions (a name, an acronym, a function) are barely represented, which is precisely where keyword search is meant to help**; the BM25 here is a Python proxy; the 12 off-topic questions were written for this test.

**Consequence for the design:** semantic search alone is the starting point. The keyword leg stays in the design as an optional, low-weight addition that must earn its place on an extended question set that includes exact-term questions. This also removes the keyword index from the critical path of the first build, though adding it later is cheap.

---

## 12. Open questions and risks

**For Phillip / the team**
1. **Caption coverage and access.** Captions now exist in the shared "Renders" folder. Which lectures are final-approved, which are consented-mode, and how will ingestion read the folder (a Drive credential, or an export to somewhere else)?
2. **Student speech in transcripts.** Decided: it is **not safe to store**. Still to confirm: exactly what the pipeline's caption redaction removes, whether `timeline.json` carries speaker roles (so we can keep instructor text only), and what happens to consented-mode lectures (excluded by default, Section 5.6).
3. **Slide PDFs:** do they contain real text or are they scanned images?
4. **Loose Drive attachments:** what are the ~194 unattached files for, and should any be searchable? (Default: no; answer files never.)
5. **Ownership of the embeddings-hosting account, the Anthropic API key, and the Drive read credential.** This decides who is billed, who can set spend caps and rotate or revoke a key, who is accountable if usage spikes, and whether the tutor keeps working when a student or staff member leaves.
6. **Supabase plan tier and region; Vercel plan and function duration limits**, which affect streaming and latency.
7. **Question logging and privacy:** may student question text be stored, for how long, and who may read it?
8. **Who may use the tutor:** only signed-in students of that course, or any signed-in user?

**Technical risks to verify**
- Hosted bge-base embedding parity and current pricing/limits (6.3, 5.3).
- pgvector 0.8.2 iterative-scan behaviour with a course filter on `halfvec` (6.2); test on a dev database before any production change.
- Keyword ranking quality without rare-word weighting (4.5).
- Evidence is small; conclusions about model choice are provisional (11.2).
- Storage figures are estimates until measured (4.6).

---

## 13. Approaches considered

### Vector store
| Option | Verdict |
|---|---|
| **A. Postgres + pgvector in the existing Supabase project** | **Chosen.** No new service or bill; filtered, fast search; fits the scale plan; one place to operate. |
| B. Dedicated vector database | Rejected for now: a second service to pay for and keep in sync; only pays off at tens of millions of chunks. |
| C. Per-course index held in server memory | Rejected for now: cold-start and sync problems on serverless; possible later escape hatch. |

### Search method
| Option | Verdict |
|---|---|
| **Semantic only** | **Chosen as the starting point.** Best in the local test (11.5) and simplest. Its weakness on exact terms (names, codes) is expected but not yet measured. |
| Keyword only | Measured lowest (56%). |
| Hybrid (semantic + keyword, merged by rank) | **Not supported by the first test** (11.5): plain merging lowered top-5 accuracy. Kept as an option to retest, especially on exact-term questions. |

### Where chunk text and vectors live
| Option | Verdict |
|---|---|
| **One table (text, metadata, keyword column, vector)** | **Chosen**, matching Spandan's decision. Simple; no joins on the hot path. A model/dimension change is handled by blue/green table replacement from stored raw text. |
| Separate chunks table and per-model embeddings table | Cleaner for running several models at once, but extra joins and more moving parts than today's data needs. Revisit if multiple models must coexist long-term. |

### Where the question is embedded
See 6.3 (hosted API chosen, verification pending).

---

## 14. Implementation phases (for the plan that follows; nothing started)

0. **Confirm** open items needed to start: embeddings host and key, `SUPABASE_SERVICE_ROLE_KEY`, `ANTHROPIC_API_KEY`, and approval to change the production Supabase project (or use a dev database first).
1. **Schema:** replace the draft migration with the design in Section 4 (on a dev database first; the live table is empty).
2. **Ingestion for one course** (slides + notes first; captions once export and the student-speech question are settled), including the parity test.
3. **Search function** and the **evaluation re-run** (Section 11), to fix k, the gate threshold, and the keyword ranking method.
4. **Tutor API route** (Section 7), streaming, gate, rate limiting, cost logging.
5. **Hardening:** daily budget kill switch, logging, load/latency measurement, optional answer cache.
6. The **chat UI** is a separate design.

---

## 15. Glossary

- **Embedding / vector:** a list of numbers representing the meaning of a piece of text; similar meanings give nearby vectors.
- **Chunk:** a short slice of course content (about 250 words) that is embedded and retrieved as one unit.
- **RAG (retrieval-augmented generation):** find relevant chunks first, then give only those to the language model to answer from.
- **Semantic search:** find chunks whose vectors are closest to the question's vector.
- **Keyword (full-text) search:** find chunks containing the question's words, using an index from words to chunks.
- **HNSW:** an index structure that finds near vectors quickly without comparing the question to every chunk.
- **GIN:** the index structure Postgres uses for keyword search.
- **Reciprocal rank fusion (RRF):** merging two ranked lists by adding `1/(60 + rank)` from each.
- **`halfvec`:** pgvector's half-precision vector type (2 bytes per number instead of 4).
- **Quantisation:** storing numbers at lower precision to save space and time.
- **Service role:** Supabase's server-only credential that bypasses row-level security; never sent to browsers.
