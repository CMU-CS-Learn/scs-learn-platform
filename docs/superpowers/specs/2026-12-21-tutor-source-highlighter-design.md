# Tutor source highlighter: design

Approved by Spandan, 2026-12-21.

## Intent

When the AI tutor answers from a course's slides or PDF documents, a student
should be able to see exactly where in the real document the supporting
material sits. Clicking a source chip opens that document inside the tutor
panel, at the chunk's pages, with the chunk's words highlighted.

## Goals

- Clicking a source chip whose chunk is a `pdf` chunk opens a viewer inside the
  tutor (floating course panel and `/student/tutor`), showing the chunk's pages
  with the chunk's words highlighted, scrolled to the first highlighted word.
- `notes` chunks open the same viewer in text form: the lesson's notes with the
  passage highlighted.
- "Back" returns to the answer; the conversation is kept.

## Non-goals

- Lecture transcripts (`caption` chunks): chips keep today's snippet.
- Highlighting only the sentences the answer used (later step).
- Changing the lesson page's slide viewer (stays the browser's built-in viewer).
- Any ingestion, schema or Supabase change.

## Anti-goals

- The viewer must never open an answer-key or exercise-walkthrough file.
- No new AI calls or per-click cost.

## Approaches considered

- **A. Viewer inside the tutor (chosen).** Student stays in the chat; lesson
  page untouched; works for every course the tutor covers.
- B. Jump to the lesson page and highlight there. Rebuilds the slide viewer every
  student uses; more risk; only for platform courses.
- C. Open the PDF in a new tab at `#page=N`. Cannot highlight; rejected.

## Design

- **Why pdf.js:** the lesson page shows PDFs in an `<iframe>`, which the browser
  draws with its own sealed viewer; the page cannot reach its word positions.
  pdf.js (`pdfjs-dist` v6, already a dependency) draws the PDF inside our page
  with a text layer of positioned words that our code can mark.
- **Chips carry the chunk id.** `toSources` adds `id` and `sourceType`.
- **Route `GET /api/tutor/source/[chunkId]`:** signed-in user required. Loads the
  chunk (service role). For `pdf`, finds the attachment among the lesson's
  attachments whose `pdf:<course>:<sha256(storage_path)[:16]>` equals the
  chunk's `source_key`, refuses when `isAnswerFile(name)`, and returns
  `{kind:"pdf", url, fileName, pageStart, pageEnd, text}`. For `notes`, returns
  `{kind:"notes", title, html-free text, chunk text}`. Captions and unknown
  types: 404.
- **Viewer:** loads the PDF with pdf.js, renders `pageStart-1 .. pageEnd+1`
  (clamped), each as canvas + text layer.
- **Matching (pure, unit-tested):** normalise both sides (lowercase, strip
  punctuation and whitespace, split words the same way ingestion did, including
  30-character splitting of long tokens), find the chunk's word sequence in the
  pages' word sequence; if no exact match, take the longest contiguous matching
  run; if nothing reasonable (under a small threshold), show pages with no
  highlight and a note "Couldn't pinpoint the passage; it's on pages X-Y."
  Highlight is applied per text-layer span covering matched words.

## Constraints

- Next.js 16: read bundled docs before writing route code (`AGENTS.md`).
- `lib/tutor/` modules imported by scripts stay alias-free.
- Local only on `feature/ai-tutor`; no push, no Supabase change. Never commit
  `proxy.ts` or `lib/auth/session.ts`.

## Left to the builder

- Viewer styling, loading state, page scale.
- Exact match threshold.

## Follow-ups (not in this change)

- Store `attachment_id` / `storage_path` in chunk metadata at next re-ingest
  instead of fingerprint matching.
- Delete the 6 "Theory 2 Exercises 7 8" chunks (awaiting Spandan).
