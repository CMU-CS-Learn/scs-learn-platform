# Circle to ask (slides and notes): design

Status: draft for Spandan's review, 2026-12-24. Local only until Spandan says to push.

## Intent

Today the AI tutor is a chat box. Circle to ask lets a student draw a loop around
anything on a lesson's slides or notes (a sentence, an equation, a diagram) and ask
the tutor about it. The tutor answers about exactly what was circled, grounded in
the course's own material. It is the first of the "feel like a real tutor"
capabilities in the feature plan (Claude Doc "AI tutor: feature plan").

## Goals

- A student can circle part of a slide PDF page or a notes block, optionally type a
  question, and get a streamed answer in the tutor panel.
- The answer uses: the circled words, the rest of that page as background, other
  course material found by search, and the circled picture when words are not
  enough.
- Low cost per question (target under $0.01), inside the existing limits and budget.

## Non-goals (this version)

- Video. Circling a YouTube lecture needs screen capture plus a timestamp to
  transcript lookup and video-to-transcript matching; designed later.
- Slides shown as images (`slide_card_images`, `slide_rendered_images`, 12 blocks).
- An agent (Claude choosing its own searches). Fixed pipeline for cost; code shaped
  so a tool-using loop can replace step 4 later.
- Rebuilding the diagram with animations (parked for the whiteboard feature).
- Quiz hint mode. Not built yet anywhere in the tutor; slides and notes are not
  quizzes, so it does not block this. Tracked as its own item.

## Anti-goals

- A blank or broken slide for any student, tutor or not.
- Any change to production Supabase, ingestion, or stored embeddings.
- Sending answer keys or quiz prompts to Claude.
- Pushing before Spandan approves; pushing the dev auth bypass.

## Constraints

- Next.js 16.3 (read `node_modules/next/dist/docs/` before writing Next code).
- `pdfjs-dist` ^6.3 is already a dependency and already used in
  `components/tutor/SourceViewer.tsx` (canvas + text layer) and in
  `scripts/tutor-ingest-course.mts` (server-side text extraction).
- Lesson PDFs are public URLs in the `lesson-media` bucket; SourceViewer already
  fetches them from the browser, so CORS works.
- Tutor limits, budget and logging live in `/api/tutor` and `lib/tutor/server.ts`.
- afoyer's release-04 (PR #71, not merged) adds a CSP on `/student` and
  `/instructor`; the pdf.js worker must be allowed there once both land.

## Approaches considered

**Display (A).**
1. *pdf.js renders the lesson PDF* (chosen). We own the canvas and text layer, so
   we can draw on it, crop pixels and find words. Cost: the browser viewer's
   toolbar goes away; we rebuild scroll, zoom and a download link.
2. Keep the browser's `<iframe>` viewer. Impossible: page code cannot draw on it or
   read its pixels or text.
3. Pre-render slide images on the server. Adds a storage and ingestion step; no
   word positions.

**Drawing (B).**
1. *Our own SVG overlay with Pointer Events* (chosen). ~100 lines; mouse, touch and
   stylus through one event type.
2. A canvas library (Fabric.js, Konva). Far more than one loop needs; heavier page.

**Server (C).**
1. *Extend `POST /api/tutor` with an optional `circle` payload* (chosen). One copy
   of sign-in, limits, budget, history and logging.
2. New `/api/tutor/circle` route. Duplicates those and lets them drift.

**Pipeline vs agent.** Fixed pipeline chosen for cost; an agent adds Claude calls
per question for a modest gain on our data.

## Student experience

1. In a course with the tutor, slide and notes blocks show a "Circle to ask" button.
   The tutor panel has the same button for the block in view.
2. Clicking it dims the content slightly and turns on drawing mode.
3. The student presses and draws a loop. A colored line follows the pointer.
4. On release the loop closes itself (straight line back to the start) and an ask
   card appears next to it: a thumbnail of the circled area, chips "Explain this",
   "Simpler", "Why it matters", a text box, and Redraw / Cancel. Esc cancels.
5. Sending opens the tutor panel. The student's message shows the thumbnail and
   their question; the answer streams in as usual, with sources.
6. The loop stays drawn on the page until the next circle or until the student
   clears it.
7. Courses without the tutor see the new viewer but no button.

## How it works

### 1. Viewer (pdf.js), with fallback

- New client component `components/lesson/PdfSlideViewer.tsx` replaces the
  `<iframe>` in `SlideFileContent` (`components/lesson/TopicLessonViewer.tsx`) for
  `pdf_embed` blocks, on student and instructor-preview pages alike.
- Pages stacked vertically, each a canvas plus a pdf.js text layer, rendered
  lazily as they scroll into view. Toolbar: zoom −/+, download link to the PDF.
- pdf.js loads only on pages that have a PDF (dynamic import).
- **Fallback:** if the document fails to load or render (fetch error, worker
  blocked, bad file), render the old `<iframe src={pdfUrl}>`. Students always see
  the slides.
- Reuse what SourceViewer already does (loading, worker setup, text layer); pull
  shared pieces into a small helper rather than copying.

### 2. Drawing (SVG overlay)

- In drawing mode, a transparent `<svg>` sits over the page being drawn on.
- Pointer Events (`pointerdown/move/up`, pointer capture) record points.
- Points are stored as fractions of the page's width and height (0–1), so the loop
  survives zoom and resize.
- A loop needs a minimum size and point count; tiny scribbles are ignored.
- A loop belongs to one page. Circling across two pages is not supported in v1.

### 3. Capture (in the browser)

From the loop, the browser builds:

- **Circled words.** From the pdf.js text layer (notes: DOM text ranges), a word
  counts if most of its box is inside the loop (point-in-polygon on the box
  center plus area check). Then extend to whole words and to the end of the line,
  so cut-off text is complete.
- **Image.** The loop's bounding box cropped from the page canvas, scaled so the
  long side is at most 800 px, JPEG. Built always (for the thumbnail), sent to the
  server only when needed (rule below).
- **Page text.** All text on that page, capped (about 4,000 characters).
- **Where.** `lessonBlockId` and page number.

### 4. Server: `POST /api/tutor` with `circle`

Request adds an optional field:

```ts
circle?: {
  lessonBlockId: string;
  page: number | null;      // null for notes
  words: string;            // circled text, capped ~1,500 chars
  pageText: string;         // capped ~4,000 chars
  image?: string;           // base64 JPEG, capped ~300 KB, only when needed
}
```

The question may be empty when `circle` is present (a chip supplies a default
like "Explain this").

Steps, changed only where marked:

1. Sign-in, size checks (now including `circle` caps). Unchanged otherwise.
2. Limits and budget. Unchanged.
3. History. Unchanged.
4. **Search phrase and search.**
   - Count meaningful words (stopword list) in circled words + question.
     If 5 or more: phrase = circled words + question.
     Otherwise: one Haiku call describes the image (lesson title as a hint, about
     60 words, no answering); phrase = description + question.
   - Embed the phrase, call `match_tutor_chunks` with `match_count` = 10, then
     drop chunks from the circled page and keep the top 5.
   - "Circled page" = same `source_key` (server derives it from the block's
     attachment `storage_path` with `pdfSourceKey`) and a page range that covers
     the page. Matching by file, not lesson, because one PDF attached to several
     lessons is stored once. For notes, drop chunks of that notes source.
   - No live database change.
5. **Relevance gate.** With `circle`, never return "not covered": the circled
   content and page are course material. Search results below the similarity
   threshold are simply left out.
6. **Claude.** System prompt adds a circle section; user message contains the
   circled words, the page text as background, the search results, the question,
   and the image when the image rule says so.
7. Logging. Describe-step tokens are added to the same usage row's cost.

**Image rule (send the picture to Claude when any is true):**
- fewer than 5 meaningful words, or
- the word boxes cover less than about 40% of the loop's area (mostly a diagram,
  figure or equation that pdf.js text cannot capture).

Otherwise text only, which is cheaper.

### 5. Talking between the lesson page and the tutor panel

The lesson viewer and the tutor panel (`components/tutor/TutorSidebar.tsx`,
mounted in `app/student/[courseCode]/layout.tsx`) are separate components. A small
React context provided in that layout lets the viewer open the panel and hand it a
circle request; `TutorChat` sends it. The context also tells the viewer whether
this course has the tutor (to show the button).

### 6. Notes

- Notes are HTML already on the page; words and positions come from the DOM, no
  pdf.js.
- v1 is text only for notes: if the circle has fewer than 5 meaningful words, the
  ask card asks the student to circle more or type a question. Images in notes
  are rare (21 notes chunks platform-wide).

## Cost

Per circled question with Haiku at current config prices: answer call about
$0.003–0.005; image adds roughly 1,000 input tokens (~$0.0001); describe step,
when it runs, about $0.001. Inside the existing $0.83/day kill switch and per-user
limits, which count circle questions like any other.

## Safety and policy

- Answer keys are not in `lesson_embeddings`, so search cannot return them.
- Client-sent `words` and `pageText` are capped and treated as untrusted text in
  the prompt (they only affect that student's own answer).
- Quiz prompts are excluded by `match_tutor_chunks` already.

## Testing

- Unit: word-in-loop selection, line extension, meaningful-word count, image rule,
  current-page filtering, request validation.
- Route: circle with 5+ words (no describe call), with <5 words (describe call),
  image sent vs not, no "not covered" with circle, limits still enforced.
- Browser, on real 02-180 slides: render, zoom, download, fallback (force a load
  failure), circle text, circle a diagram, circle on a phone-sized screen,
  answer shows in panel, loop survives zoom.
- Confirm the circled page's chunks are dropped (compare page numbers on a real
  slide).

## Rollout

- Built and tested locally on `feature/ai-tutor`. Nothing pushed without Spandan.
- Tell the team before it ships: it replaces the PDF viewer for every student.
- Tell afoyer: the pdf.js worker needs allowing in release-04's CSP.

## Decisions from the builder check (Claude's calls, for Spandan to check)

1. **Follow-ups keep the circle.** A circle turn's history message stores the
   circled words (capped, prefixed "Circled: …") alongside the question, so
   "Simpler" or a typed follow-up still searches and answers about the same
   thing. The image is not resent on follow-ups (cost); the words carry it.
   `sanitizeHistory` and TutorChat's turn type change accordingly.
2. **Server checks the block belongs to the course.** The server looks up
   block → lesson → unit → platform course and rejects the request (400) if that
   course is not the one linked to `courseId` in `tutor_courses`. The platform
   course code from that lookup (not `TutorCourse.code`) feeds `pdfSourceKey`.
   Tutor courses with no linked platform course get no Circle button (the panel
   is only mounted for linked courses anyway).
3. **Lesson-level PDFs.** `pdfUrlForBlock` can fall back to a lesson PDF not tied
   to a block. The server finds the attachment the same way (block's own first,
   then the lesson-level one). If that file has no chunks (ingest only embeds
   block-linked PDFs), there is nothing to drop and circling still works from the
   circled words, page text and search.
4. **Instructor preview** gets the new viewer (and fallback) but no Circle button
   in v1; the context provider lives only in the student layout.
5. **`retrieve()`** gains a `matchCount` parameter (default `TUTOR.matchCount`);
   circle requests pass 10.
6. **Build pages.** Ingest drops animation "build" pages, so a circled build
   page's text sits in the next page's chunk and is not filtered. Accepted: a
   small duplicate in context, no wrong answer.
7. **Describe step** uses `TUTOR.model` (Haiku), so `costUsd` prices it
   correctly; if the models ever differ, price them separately.

## Left to the builder

- Exact stopword list, loop size thresholds, colors and copy.
- How SourceViewer and PdfSlideViewer share pdf.js code.
- Lazy-render details and the zoom steps.
