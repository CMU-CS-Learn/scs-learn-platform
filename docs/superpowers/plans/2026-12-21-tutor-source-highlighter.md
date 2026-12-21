# Tutor Source Highlighter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Clicking a tutor source chip for a slide/PDF or notes chunk opens the document inside the tutor with the chunk's words highlighted.

**Architecture:** Chips carry the chunk id. A new route returns the chunk's document (PDF URL + page range + chunk text, or notes text). A client `SourceViewer` draws the PDF pages with pdf.js (canvas + `TextLayer`), locates the chunk's words with a pure matcher, and adds a highlight class to the matching text-layer spans.

**Tech Stack:** Next.js 16 route handler, `pdfjs-dist` 6.3 (browser build, `TextLayer`), Supabase service-role client, React 19 client component, `node --test` via `npm run test:tutor`.

**Spec:** `docs/superpowers/specs/2026-12-21-tutor-source-highlighter-design.md`

## Global Constraints

- Read `node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md` before writing the route; dynamic params are `await ctx.params`.
- `lib/tutor/*.ts` modules used by scripts or tests stay alias-free (no `@/`), with `.ts` import suffixes like the existing files.
- Captions (`source_type = 'caption'`) and outline chunks (`metadata.outline === true`) get no viewer; their chips keep today's snippet behaviour.
- Never return or open a file where `isAnswerFile(name) || isAnswerFile(storage_path)`.
- No Supabase schema/data change, no ingestion re-run, no push. Never stage `proxy.ts` or `lib/auth/session.ts`; stage files by name.
- Page words must be built exactly like ingestion: text items joined with `" "`, control chars → space, whitespace collapsed, split on whitespace, each word cut into 30-char pieces (`MAX_WORD_CHARS`), build pages dropped with `dropBuildPages`.

## Review Focus

1. A chunk spanning pages where ingestion dropped animation-build pages must still match (test in Task 1).
2. A chunk starting or ending mid text item highlights the whole item and doesn't crash (Task 1).
3. No match (scanned page, changed file) returns `null`; the viewer shows the pages with the note "Couldn't pinpoint the passage; it's on pages X–Y." (Task 1, Task 4 manual check).
4. Repeated text (the same words twice in range) highlights the first occurrence only (Task 1).
5. Caption, outline, answer-file and unknown chunk ids get a 404 from the route (Task 2).

---

### Task 1: Pure matcher

**Files:**
- Create: `lib/tutor/highlight.ts`
- Test: `lib/tutor/highlight.test.ts`
- Modify: `lib/tutor/course-content.ts` (export `MAX_WORD_CHARS`, add `splitWords`)

**Interfaces:**
- Produces:
  - `splitWords(text: string): string[]` in `course-content.ts`: whitespace split + 30-char cutting; `chunkPages` refactored to use it.
  - `type PageItems = { page: number; items: string[] }` (one entry per pdf.js text item, in order).
  - `type ItemRef = { page: number; item: number }`.
  - `locateChunk(chunkText: string, pages: PageItems[]): { refs: ItemRef[]; exact: boolean } | null` in `highlight.ts`.
  - `locateInText(chunkText: string, fullText: string): { start: number; end: number } | null` (character offsets into `fullText`, for notes).

Algorithm for `locateChunk`: clean each page's joined text like ingestion; apply `dropBuildPages` on `{page, text}`; for surviving pages build the word list from items (each word remembers `{page, item}`); compare words after `normalize = lowercase + strip non-alphanumerics` (skip words that normalize to empty on both sides). First try the full chunk word sequence (first occurrence); if absent, find the longest contiguous run of chunk words present in the page words (first occurrence on ties), accept it when it is at least `min(20, ceil(chunkWords/4))` words, `exact: false`; else `null`. Return the unique `ItemRef`s covering the matched words, in order.

- [ ] **Step 1: Write failing tests** in `highlight.test.ts`:
  - `exact match across two pages`: pages `[{page:1,items:["Graph Theory","a cycle is"]},{page:2,items:["a path that","ends where it starts"]}]`, chunk `"a cycle is a path that ends where it starts"` → `exact: true`, refs `[{1,1},{2,0},{2,1}]`.
  - `mid-item start highlights whole item`: items `["intro text a cycle", "is a path"]`, chunk `"a cycle is a path"` → refs `[{1,0},{1,1}]`.
  - `punctuation and case differences still match`: items `["A “cycle” —", "is: a PATH."]`, chunk `"a cycle is a path"` → exact.
  - `build pages are skipped`: pages 1 `"Title A"`, 2 `"Title A B"`, 3 `"Title A B C"` as single items; chunk `"Title A B C"` → refs `[{3,0}]` only.
  - `long tokens split like ingestion`: item with a 70-char DNA string; chunk built with `splitWords` of the same → exact.
  - `first occurrence wins`: items `["x y z", "x y z"]`, chunk `"x y z"` → `[{1,0}]`.
  - `partial fallback`: chunk of 40 words whose last 10 are absent from the pages → `exact: false`, refs cover the 30 present words.
  - `no match returns null`: unrelated chunk → `null`.
  - `locateInText finds offsets`: `locateInText("b c", "a  b\nc d")` → offsets spanning `"b\nc"`; unrelated → `null`.
- [ ] **Step 2:** `npm run test:tutor` → new tests FAIL (module missing).
- [ ] **Step 3:** Implement `splitWords` (and use it in `chunkPages`), then `highlight.ts`.
- [ ] **Step 4:** `npm run test:tutor` → all pass, including existing `course-content.test.ts`.
- [ ] **Step 5:** Commit `lib/tutor/highlight.ts lib/tutor/highlight.test.ts lib/tutor/course-content.ts` — "Add tutor source highlight matcher".

### Task 2: Chips carry the chunk id; source route

**Files:**
- Modify: `lib/tutor/prompt.ts` (`TutorSource` gains `id: string; sourceType: string; viewable: boolean`), `lib/tutor/prompt.test.ts`
- Modify: `lib/tutor/course-content.ts` (add `pdfSourceKey`), `scripts/tutor-ingest-course.mts` (use it)
- Create: `lib/tutor/source.ts` (server-only lookup), `app/api/tutor/source/[chunkId]/route.ts`
- Test: `lib/tutor/course-content.test.ts`

**Interfaces:**
- Consumes: `isAnswerFile`, `displayFileName`, `htmlToText` from `course-content.ts`; `getSessionUser` from `@/lib/auth/session`; `createAdminClient` from `@/lib/supabase/admin`.
- Produces:
  - `pdfSourceKey(courseCode: string, storagePath: string): string` → `` `pdf:${courseCode}:${sha256hex(storagePath).slice(0,16)}` `` (node `crypto`; the route runs on Node).
  - `viewable` = `source_type === "pdf" || (source_type === "notes" && !metadata.outline)`.
  - `type SourceDocument = { kind: "pdf"; url: string; fileName: string; pageStart: number; pageEnd: number; text: string } | { kind: "notes"; title: string; body: string; text: string }`.
  - `getSourceDocument(chunkId: string): Promise<SourceDocument | null>` in `lib/tutor/source.ts`.
  - `GET /api/tutor/source/[chunkId]` → 401 not signed in; 404 when `getSourceDocument` returns null; 200 `SourceDocument` JSON with `Cache-Control: private, max-age=3600`.

`getSourceDocument`: load chunk `id, source_type, source_key, lesson_id, lesson_block_id, chunk_text, metadata`; reject non-UUID ids before querying. `pdf`: load attachments of the lesson's blocks with a `storage_path`, pick the one whose `pdfSourceKey(metadata.course_code, storage_path) === source_key`, reject if none or `isAnswerFile` on name or path; url = `attachments.url` (public `lesson-media` URL). `notes` (not outline): load the block's `body_html`, `body = htmlToText(body_html)`, title = `metadata.lecture_title`. Anything else → null.

- [ ] **Step 1: Failing tests:** `pdfSourceKey("02-180","a/b.pdf")` equals `"pdf:02-180:" + sha256("a/b.pdf").slice(0,16)`; `toSources` output includes `id`, `sourceType`, and `viewable` false for `caption`, false for notes with `metadata.outline: true`, true for `pdf`.
- [ ] **Step 2:** `npm run test:tutor` → FAIL.
- [ ] **Step 3:** Implement `pdfSourceKey`, switch the ingest script's key line to it, extend `toSources`, write `source.ts` and the route.
- [ ] **Step 4:** `npm run test:tutor` and `npx tsc --noEmit` pass.
- [ ] **Step 5: Route check against the dev server** (with the local auth bypass): `curl -s localhost:3000/api/tutor/source/<a Graph Theory Primer chunk id>` → `kind: "pdf"`, `pageStart`/`pageEnd` 1–2 for chunk 1; a caption chunk id → 404; a "Theory 2 Exercises 7 8" chunk id → 404; `not-a-uuid` → 404.
- [ ] **Step 6:** Commit the listed files — "Add tutor source document route".

### Task 3: SourceViewer and chat wiring

**Files:**
- Create: `components/tutor/SourceViewer.tsx`
- Modify: `components/tutor/TutorChat.tsx`, `app/globals.css` (highlight + text-layer styles)

**Interfaces:**
- Consumes: `GET /api/tutor/source/[chunkId]`, `locateChunk`, `locateInText`, `type PageItems` (import from `@/lib/tutor/highlight`), `TutorSource` fields `id`, `viewable`.
- Produces: `SourceViewer({ chunkId, label, onClose }: { chunkId: string; label: string; onClose: () => void })`.

Behaviour:
- `TutorChat` keeps a `viewing: { chunkId: string; label: string } | null` state. Clicking a chip (list item or inline `[n]`) whose source is `viewable` sets it; non-viewable chips keep today's snippet toggle. While `viewing` is set, the conversation area is replaced by `SourceViewer` (turns state untouched, so Back restores the chat; scroll position restored to the clicked turn).
- PDF: dynamic-import `pdfjs-dist` in the client; set `GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString()`. Render pages `max(1,pageStart-1) .. min(numPages,pageEnd+1)` sequentially, each as a `<canvas>` plus a `TextLayer` container (`textContentSource: page.streamTextContent()`), scaled to container width. Run `locateChunk` over the rendered pages that fall within `pageStart..pageEnd` using `textLayer.textContentItemsStr`; add class `tutor-hl` to `textLayer.textDivs[ref.item]`; scroll the first highlighted div into view. On `null` show the note from Review Focus 3. Header: back button, file name, "pages X–Y". Loading and error states ("Couldn't load this document.").
- Notes: render `body` as `whitespace-pre-wrap` text with `locateInText` range wrapped in `<mark class="tutor-hl">`, scrolled into view.
- CSS: pdf.js text layer needs `position:absolute; inset:0; line-height:1; transform-origin:0 0` on spans with `color: transparent`, and the `--scale-factor` variable set on the container; `.tutor-hl { background: rgb(253 224 71 / .5); border-radius: 2px; }`.

- [ ] **Step 1:** Implement `SourceViewer` and wire `TutorChat`.
- [ ] **Step 2:** `npx tsc --noEmit` and `npx eslint components/tutor` pass.
- [ ] **Step 3: Manual check in the browser** (dev server, 02-180 lesson `5418c972-a9a5-4783-8322-4a3a5a5a5ca1` and `1b782a02-34de-49da-ac41-54d25b596f62`): ask a question in the floating panel and on `/student/tutor?course=02-180`; click a PDF chip → pages drawn, yellow over the chunk, scrolled to it; Back → answer still there; click a notes chip → highlighted passage; a lecture (caption) course's chip → snippet as before.
- [ ] **Step 4:** Commit `components/tutor/SourceViewer.tsx components/tutor/TutorChat.tsx app/globals.css` — "Show tutor sources in a highlighting document viewer".

### Task 4: Record it

**Files:** Modify `../PROGRESS.md` (outside the repo; not committed).

- [ ] **Step 1:** Add the highlighter to "Current state", a Session-log line, and follow-ups: store `attachment_id` in chunk metadata at next re-ingest; delete the 6 "Theory 2 Exercises 7 8" chunks (awaiting Spandan); sentence-level highlighting later.
