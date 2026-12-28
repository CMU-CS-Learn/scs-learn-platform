# Tutor Marks Up the Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** While the tutor answers, it highlights, underlines, circles or points at words and diagram areas on the lesson's slide PDF or notes.

**Architecture:** Claude writes mark tags (`⟦mark …⟧`) inside its streamed answer. The client strips them with a pure stream parser, places each mark on the lesson viewer (open block) or on a chip that opens the tutor's source viewer (other lesson), and draws it on feature 1's per-page overlay as SVG. The server adds the open page (text + full-page JPEG) as excerpt 0. One Claude call per question; no agent.

**Tech Stack:** Next.js 16.3 (read `node_modules/next/dist/docs/` before Next code), React, pdfjs-dist ^6.3, inline SVG, Anthropic SDK (Haiku 5.5), node test runner (`npm run test:tutor`).

**Spec:** `docs/superpowers/specs/2026-12-24-tutor-markup-design.md` (builds on `2026-12-24-circle-to-ask-design.md`; feature 1 is committed, `54e092e`…`cb63aee`).

## Global Constraints

- No commits unless Spandan says so; never stage `proxy.ts` or `lib/auth/session.ts`; no push; no branch switch, stash or reset (another session shares this folder).
- No production Supabase, ingestion or embedding change.
- Tag format exactly: `⟦mark <n> <style> "<exact words>"⟧` or `⟦mark 0 <style> box=<x0>,<y0>,<x1>,<y1>⟧`; styles `highlight|underline|circle|arrow`; words 1–12; box fractions 0–1, top-left origin, only for `n = 0`.
- At most 3 marks per answer (`MARKUP.maxMarks`).
- `TUTOR.maxOutputTokens` default 600 → 700.
- `view.pageText` ≤ 4,000 chars; `view.image` long side ≤ 1,000 px, base64 ≤ 400,000 chars.
- Switches: `TUTOR_MARKUP=off` disables tags and `view`; `TUTOR_MARKUP_IMAGES=off` drops the page image. Both on by default.
- Never auto-scroll the lesson or auto-open the source viewer.
- `question_group` blocks never send or accept `view`.
- Tag text is never visible to the student and never stored in history.

## Review Focus

1. A tag split across two stream deltas (`⟦mark 2 cir` + `cle "x"⟧`) → nothing of it shows, the mark still draws (Task 1 test).
2. Answer cut at `max_tokens` mid-tag, or a stray `⟦` in normal text → text after it appears once the stream ends, unclosed tag dropped (Task 1 test).
3. Misquoted phrase (different case, punctuation, a hyphen split by pdf.js) → normalized match finds it; truly absent → mark skipped, no error (Task 1 test).
4. Student scrolls or zooms after marks drew → marks stay aligned (fractions of the page) and reappear when a released page redraws (Task 5 browser check).
5. `view` naming a block from another course, or a quiz block → ignored, question still answered normally (Task 2 test).

---

### Task 1: Mark parser and phrase matching (pure)

**Files:**
- Create: `lib/tutor/marks.ts`
- Test: `lib/tutor/marks.test.ts`
- Modify: `lib/tutor/config.ts` (add `MARKUP`, change `maxOutputTokens` default to 700)

**Interfaces:**
- Produces (all exported from `lib/tutor/marks.ts`, alias-free like `circle.ts`):
  - `type MarkStyle = "highlight" | "underline" | "circle" | "arrow"`
  - `type Box = { x0: number; y0: number; x1: number; y1: number }`
  - `type Mark = { n: number; style: MarkStyle; words?: string; box?: Box }` (exactly one of `words`/`box`)
  - `parseMarkTag(tag: string): Mark | null` (tag including `⟦ ⟧`)
  - `createMarkStream(maxMarks?: number): { push(chunk: string): { text: string; marks: Mark[] }; end(): { text: string; marks: Mark[] } }`
  - `stripMarks(text: string): string`
  - `findPhrase(boxes: WordBox[], phrase: string): number[] | null` (indices into `boxes`, reading order)
  - `lineRects(boxes: WordBox[], indices: number[]): { x: number; y: number; w: number; h: number }[]` (one union rect per `line`)
- Produces in `config.ts`: `MARKUP = { enabled: process.env.TUTOR_MARKUP !== "off", images: process.env.TUTOR_MARKUP_IMAGES !== "off", maxMarks: 3, maxPageTextChars: 4000, imageMaxSide: 1000, maxImageChars: 400_000, maxTagChars: 200 }`
- Consumes: `WordBox` from `lib/tutor/circle.ts`.

- [ ] **Step 1: Write failing tests** in `marks.test.ts`:
  - `parseMarkTag('⟦mark 2 circle "softmax(QK^T)"⟧')` → `{ n: 2, style: "circle", words: "softmax(QK^T)" }`
  - `parseMarkTag('⟦mark 0 arrow box=0.1,0.2,0.3,0.4⟧')` → box `{x0:.1,y0:.2,x1:.3,y1:.4}`
  - returns `null` for: style `"wiggle"`; `box` with `n = 2`; box value > 1 or x1 ≤ x0; 13+ words; empty words; missing quotes.
  - stream: `push('A ⟦mark 1 under')` → text `"A "`, no marks; `push('line "x y"⟧ B')` → text `" B"`, one mark.
  - stream: 4 valid tags → 3 marks, all 4 tags removed from text.
  - stream `end()` drops an unclosed span starting `⟦mark` and returns any other held text as-is: `'x ⟦mark 1 circ'`+end → `"x "`; `'x ⟦ not a tag'`+end → `"x ⟦ not a tag"`.
  - stream: held text longer than `MARKUP.maxTagChars` without `⟧` is released as text.
  - `stripMarks('Hi ⟦mark 1 circle "a"⟧ there')` → `"Hi there"` (collapse the double space left behind).
  - `findPhrase`: boxes for `["The","Soft-","max","function,","f(x)"]` on one line; `"softmax function"` → indices `[1,2,3]`; `"SOFTMAX FUNCTION."` same; `"cosine"` → `null`; phrase of 6 words with one word wrong → fuzzy match when ≥ ceil(0.6·n) consecutive words match, else `null`.
  - `lineRects` for words on two lines → two rects, each the union of that line's boxes.
- [ ] **Step 2: Run** `npm run test:tutor` → new tests FAIL (module not found).
- [ ] **Step 3: Implement.** Normalize words like `highlight.ts`'s `norm` (lowercase, letters/digits only) and match on the concatenation of normalized words so pdf.js splits (`Soft-`+`max`) still match: build a string of normalized words with a position map, find the normalized phrase (spaces removed) by `indexOf`, map back to word indices. Fuzzy fallback: longest run of consecutive normalized phrase words found in order; accept if ≥ `Math.max(2, Math.ceil(0.6 * n))`.
- [ ] **Step 4: Run** `npm run test:tutor` → all PASS.
- [ ] **Step 5: Checkpoint** (commit only if Spandan has approved commits).

### Task 2: Server — `view` payload, excerpt 0, prompt, sources placement

**Files:**
- Modify: `lib/tutor/prompt.ts`, `app/api/tutor/route.ts`, `lib/tutor/server.ts` (rename nothing; reuse `resolveCircleSource`)
- Test: `lib/tutor/prompt.test.ts`

**Interfaces:**
- Consumes: `MARKUP` (Task 1), `stripMarks` (Task 1), existing `parseCircle`, `dropCirclePage`, `resolveCircleSource`, `buildCircleContent`.
- Produces in `prompt.ts`:
  - `type ViewPayload = { lessonBlockId: string; page: number | null; pageText: string; image?: string }`
  - `parseView(raw: unknown): ViewPayload | null` (invalid → `null`, never an error: `view` is optional context)
  - `TutorSource.place: { openBlock: boolean; pageStart: number | null; pageEnd: number | null }`; `toSources(chunks, openSourceKey: string | null = null)`
  - `buildMarkupAddendum(o: { withImage: boolean }): string`
  - `buildViewContent(question: string, chunks: RetrievedChunk[], view: ViewPayload, withImage: boolean): Anthropic content array` (image first if `withImage`, then `<open_page>` labelled "excerpt 0, the page the student is looking at", then the usual excerpts and question)
  - `sanitizeHistory` applies `stripMarks` to assistant turns.
- Produces on the wire: `sources` events' items gain `place`; a `sources` event is sent (possibly empty `[]`) whenever `view` was accepted, so the client knows excerpt 0 is live: add `{ type: "view", accepted: boolean }` event, sent before `sources`.

- [ ] **Step 1: Write failing tests** in `prompt.test.ts`:
  - `parseView` accepts a valid payload; returns `null` for bad UUID, `pageText` > 4,000, image > 400,000 or non-base64, page 0.
  - `toSources(chunks, "pdf:02-180/x.pdf")` → chunk with that `source_key` has `place.openBlock === true` and its `page_start/page_end`; others `false`.
  - `buildMarkupAddendum({ withImage: false })` contains `⟦mark`, `at most 3`, and does not contain `box=`; `withImage: true` contains `box=`.
  - `buildViewContent(..., withImage=true)` → first block `type: "image"`; text contains `<open_page` and escapes a `</open_page>` inside `pageText`.
  - `sanitizeHistory` strips a tag from an assistant turn.
- [ ] **Step 2: Run** `npm run test:tutor` → FAIL.
- [ ] **Step 3: Implement prompt pieces.** Addendum rules: may add up to 3 marks when pointing helps; place each right after the sentence it illustrates; words copied exactly from the numbered excerpt (or excerpt 0), 1–12 words; `box=` only for excerpt 0 and only to point at a picture region without words; never mark to reveal a quiz answer; marks are optional. Add `open_page` to `escapeTags`. With a circle, excerpt 0 is the circle's `<page_text>` (no `view`, no `box=`).
- [ ] **Step 4: Implement the route.**
  - Body adds `view`. If `!MARKUP.enabled` or a `circle` is present, ignore `view`.
  - Resolve `view.lessonBlockId` with `resolveCircleSource` (already rejects other courses and non-slide/notes blocks, so quiz blocks are ignored); on `null` ignore `view` (no 400).
  - `withImage = MARKUP.images && Boolean(view.image) && view.page !== null`.
  - Drop duplicates of the open page with `dropCirclePage(chunks, { sourceKey, page: view.page }, TUTOR.matchCount)`.
  - Gate: skip "not covered" when `view` was accepted (spec decision 2: Claude's rules decline off-topic).
  - System prompt = base (+ circle addendum when circle) + markup addendum when `MARKUP.enabled`.
  - Send `{type:"view",accepted}` then `sources` with `toSources(relevant, openSourceKey)` (with a circle, `openSourceKey` = circle target's key).
- [ ] **Step 5: Run** `npm run test:tutor` and `npx tsc --noEmit` → PASS.
- [ ] **Step 6: Checkpoint.**

### Task 3: Client context — open view registry and placed marks

**Files:**
- Create: `components/tutor/MarkupContext.tsx`
- Modify: `app/student/[courseCode]/layout.tsx` (wrap inside `CircleProvider`, same `enabled`), `components/tutor/circle-dom.ts` (`cropToJpeg(canvas, bounds, maxSide = CIRCLE.imageMaxSide, maxChars = CIRCLE.maxImageChars)`)

**Interfaces:**
- Produces:
  - `type PlacedMark = Mark & { id: string; blockId: string; pages: [number, number] | null }` (`null` = notes)
  - `type ViewSource = { blockId: string; el: HTMLElement; read: () => ViewPayload | null }`
  - `useMarkup(): { enabled: boolean; register(v: ViewSource): () => void; currentView(): ViewPayload | null; marks: PlacedMark[]; setMarks(m: PlacedMark[]): void; addMark(m: PlacedMark): void; clear(): void; scrollTo: ((m: PlacedMark) => void) | null }`
  - `currentView()` picks the registered source whose `el` rect overlaps the viewport and whose centre is closest to the viewport's vertical middle; returns its `read()`.
- Consumes: `ViewPayload` (Task 2), `Mark` (Task 1).

- [ ] **Step 1: Implement** the provider (state for marks; a `Map` ref for registrations). No unit test (DOM); covered by Task 7 checks.
- [ ] **Step 2: Register viewers.**
  - `PdfSlideViewer`: register `{ blockId, el: pagesRef.current, read }`; `read` finds the drawn page `[data-page="${current}"]` inside `pagesRef`, returns `pageText` from `wordBoxesFromTextLayer` in reading order (cap `MARKUP.maxPageTextChars`) and `image` = `cropToJpeg(canvas, {x:0,y:0,w:1,h:1}, MARKUP.imageMaxSide, MARKUP.maxImageChars)` when `MARKUP.images`; `null` if the page isn't drawn.
  - Notes (`LessonContentPanel`): `read` returns `{ page: null, pageText: notesEl.innerText` capped, no image }.
- [ ] **Step 3: Run** `npx tsc --noEmit` → PASS.
- [ ] **Step 4: Checkpoint.**

### Task 4: TutorChat — send view, parse stream, place marks, chips

**Files:**
- Modify: `components/tutor/TutorChat.tsx`

**Interfaces:**
- Consumes: `createMarkStream`, `stripMarks` (Task 1); `view`/`sources.place` events (Task 2); `useMarkup` (Task 3).
- Produces: `Turn.remoteMarks: { mark: Mark; source: Source }[]` shown as chips; `SourceViewer` gets `marks?: Mark[]` (Task 6).

- [ ] **Step 1: Implement.**
  - On `ask`: `markup.clear()`; if no circle, `view = markup.currentView()` and add to the body.
  - One `createMarkStream(MARKUP.maxMarks)` per turn; feed each `delta` through `push`, append only `.text` to `answer`; on stream end call `end()`.
  - Placement per mark: `n === 0` → `{ blockId: view.lessonBlockId (or circle block), pages: view.page ? [page,page] : null }`; `n ≥ 1` → find source `n`; if `place.openBlock` → `{ blockId: open block, pages: [pageStart,pageEnd] or null }` via `addMark`; else push to `turn.remoteMarks` (only if `source.viewable`); unknown `n` → drop.
  - Marks arriving before `sources` wait in a per-turn queue until `sources` arrives (sources are sent first today, but don't rely on it).
  - History uses `stripMarks(t.answer)` (answer is already clean; belt and braces).
  - Chip under the answer: "Marked in {lectureTitle}, slide {pageStart}" → `setViewing({ chunkId, label, turnId, marks: [mark] })`.
  - "On slide N ↓" chip for open-block marks on a page other than the viewer's current page → `markup.scrollTo?.(m)`.
- [ ] **Step 2: Run** `npx tsc --noEmit` → PASS.
- [ ] **Step 3: Checkpoint.**

### Task 5: Drawing — `MarksOverlay` on lesson PDFs and notes

**Files:**
- Create: `components/tutor/MarksOverlay.tsx`
- Modify: `components/lesson/PdfSlideViewer.tsx` (overlay renders `CircleOverlay` and `MarksOverlay` together; toolbar "Clear marks" button when marks exist; provide `scrollTo` for its block), `components/lesson/TopicLessonViewer.tsx` (notes overlay), `app/globals.css` (draw-in animation)

**Interfaces:**
- Produces: `MarksOverlay({ pageEl, textEl, page, marks }: { pageEl: HTMLElement; textEl: HTMLElement; page: number | null; marks: PlacedMark[] })` — absolutely fills the page, `pointer-events: none`, SVG `viewBox="0 0 1 1" preserveAspectRatio="none"`.
- Consumes: `findPhrase`, `lineRects` (Task 1); `wordBoxesFromTextLayer` / `wordBoxesFromElement`.

- [ ] **Step 1: Implement.** Filter `marks` to this page (`pages` range contains `page`, or notes). Word marks: `findPhrase` on this page's boxes; not found → nothing. Box marks: only when `page` equals the mark's single page. Shapes: highlight = translucent rect per line rect; underline = line under each line rect; circle = wobbly closed path around the union rect with 1.5% padding; arrow = path from outside the union rect (upper-left, or nearest free side) to its edge, with head. `vector-effect: non-scaling-stroke` so strokes stay even. Draw-in via `stroke-dasharray`/`stroke-dashoffset` CSS animation (~400 ms); `prefers-reduced-motion` → no animation. A mark whose phrase matches on more than one page of its range draws on each matching page (ranges are 1–3 pages; accepted, comment it in code).
- [ ] **Step 2: Recompute** word boxes when `textEl` changes (zoom redraw) and on resize (`ResizeObserver` on `pageEl`).
- [ ] **Step 3: Run** `npx tsc --noEmit` and `npm run lint` → PASS.
- [ ] **Step 4: Checkpoint.**

### Task 6: Source viewer draws marks

**Files:**
- Modify: `components/tutor/SourceViewer.tsx`

**Interfaces:**
- Consumes: `MarksOverlay` (Task 5), `Mark`.
- Produces: `SourceViewer({ chunkId, label, onClose, marks? }: { …; marks?: Mark[] })`.

- [ ] **Step 1: Implement.** For PDFs, after each page renders, mount `MarksOverlay` into the page `wrap` with `createPortal` (marks given `pages` = the doc's `pageStart..pageEnd`); scroll the first drawn mark into view instead of the chunk highlight when marks are present. Notes: same over the notes text element.
- [ ] **Step 2: Run** `npx tsc --noEmit` → PASS.
- [ ] **Step 3: Checkpoint.**

### Task 7: Verify end to end

- [ ] **Step 1:** `npm run test:tutor`, `npx tsc --noEmit`, `npm run lint` → all PASS.
- [ ] **Step 2: Browser, `npm run dev`, real 02-180 slides** (dev auth bypass): ask about the open slide → word mark appears as the sentence streams; ask about a diagram → box mark lands on the right region; mark on another page of the deck → "On slide N ↓" scrolls; other-lesson mark → chip opens source viewer with the mark; notes block mark; zoom in/out → marks stay aligned; scroll far away and back → marks redraw; "Clear marks" and asking again clear them; `TUTOR_MARKUP=off` → no tags, answers unchanged; `TUTOR_MARKUP_IMAGES=off` → no `box=` marks.
- [ ] **Step 3: Prompt eval:** 10 diagram/slide questions on one course; record per question: marks placed / found / on-topic, and output tokens. Pass bar: ≥ 7 of 10 answers have at least one correctly placed mark, no visible tag text, no answer cut short. Note results in `PROGRESS.md`.
- [ ] **Step 4: Report** to Spandan; commit only on their OK.
