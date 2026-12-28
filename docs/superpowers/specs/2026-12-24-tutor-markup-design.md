# Tutor marks up the page (slides and notes): design

Status: draft for Spandan's review, 2026-12-24. Local only until Spandan says to push.
Builds on feature 1, "Circle to ask" (`2026-12-24-circle-to-ask-design.md`): its
pdf.js lesson viewer (`PdfSlideViewer`), SVG overlay, and tutor-panel context.

## Intent

While the tutor explains, it points at the lesson the way a teacher points at the
board: it highlights, underlines, circles or puts an arrow on parts of the slide
or notes, including parts of diagrams. The goal is to teach diagrams and slides
in place, not only in chat text.

## Goals

- Claude decides what to mark; the browser draws the marks on the lesson as the
  matching sentence streams in.
- Marks can point at words (text on slides and notes) or at an area of the open
  slide page (unlabeled diagram parts).
- Marks in another lesson are reachable from a chip, without leaving the lesson.
- Extra cost under about $0.0005 per question.

## Non-goals (this version)

- Claude drawing new diagrams of its own: feature 3 (step-by-step whiteboard),
  which reuses this feature's overlay and tag parsing.
- Video. Image-mode slide blocks (`slide_card_images`, `slide_rendered_images`).
- An agent (Claude running its own extra searches). Fixed pipeline for cost.
- Area marks on pages other than the one the student has open.

## Anti-goals

- Scrolling the lesson or swapping out the answer without the student clicking.
- Tag text ever shown to the student, or a broken answer when a mark fails.
- Any production Supabase, ingestion or embedding change.
- Marks or page context from quiz blocks; answer keys anywhere.

## Constraints

- Same as feature 1 (Next.js 16.3: read `node_modules/next/dist/docs/` first;
  `pdfjs-dist` ^6.3; tutor limits/budget/logging in `/api/tutor` and
  `lib/tutor/server.ts`).
- Depends on feature 1 landing first: `PdfSlideViewer`, its overlay, and the
  lesson-page ↔ tutor-panel context.
- Haiku 5.5, thinking off, `TUTOR.maxOutputTokens` 600: tags eat into that cap.

## Decisions (made with Spandan)

1. **How Claude says what to mark: tags inside the answer.** The system prompt
   lets Claude write mark tags in its text. The browser strips them from the
   visible answer and draws them. Rejected: tool calls (each mark ends Claude's
   turn; more calls, harder streaming sync) and raw coordinates on their own
   (Claude cannot see layout without an image).
2. **Where marks show.**
   - Excerpt in the slide deck or notes block the student has open: draw it on
     the lesson. If it is on another page of that deck, show a "Shown on slide
     14 ↓" button that scrolls there; never auto-scroll.
   - Excerpt in a different lesson: a chip under the answer, "Marked in
     Lecture 5, slide 3". Clicking opens it in the tutor panel's source viewer
     (replacing the answer as today, "Back to answer" returns), with the mark
     drawn. Never auto-opened.
3. **The open page goes with every question.** The panel sends the open lesson
   block and visible page; the server adds that page's text as an extra excerpt
   so Claude can mark what the student is looking at.
4. **Pictures too.** The open slide page's image is sent, so Claude can mark
   unlabeled diagram parts by area. Only the open page (it is already rendered
   in the browser).
5. **Fixed pipeline.** One search, one Claude call that writes answer and marks.
   Code keeps `retrieve()` callable so a search tool can be added later.

## How it works

### Tag format

```
⟦mark <n> <style> "<exact words>"⟧          word mark
⟦mark <n> <style> box=<x0>,<y0>,<x1>,<y1>⟧    area mark (open page only)
```

- `n`: excerpt number, as in `[n]` citations. The open page is always excerpt
  `n = 0`, labeled "the page the student is looking at".
- `style`: `highlight` | `underline` | `circle` | `arrow`.
- Words: copied exactly from that excerpt, 1–12 words.
- Box: fractions 0–1 of the page image (top-left origin), only for `n = 0`.
- At most 3 marks per answer; put the tag right after the sentence it
  illustrates. Prompt adds about 150 tokens of instructions with one example.

### Request (`POST /api/tutor`)

Adds an optional field (the circle payload from feature 1 stays separate):

```ts
view?: {
  lessonBlockId: string;
  page: number | null;     // null for notes
  pageText: string;        // capped ~4,000 chars
  image?: string;          // base64 JPEG of the open slide page, long side ≤ 1,000 px, cap ~300 KB
}
```

Server:
- Verifies the block belongs to the course (same lookup as feature 1, decision 2)
  and is not a `question_group` block; otherwise ignores `view`.
- Adds `pageText` as excerpt 0 and, when present, the image to the user message.
- Drops retrieved chunks that duplicate the open page (same rule as feature 1's
  circled-page filter), so excerpt numbers stay distinct.
- Sends a `marks` hint in the `sources` event: for each source, its file/block,
  lesson and page range, so the client knows where each `n` lives. Excerpt 0 is
  described by the client's own `view`.
- Relevance gate unchanged except: with `view`, the open page counts as relevant
  material, so a question about it is never "not covered".
- Logging unchanged; image tokens are counted in input tokens.

### Client: parsing the stream (`TutorChat`)

- A small pure parser (`lib/tutor/marks.ts`, unit-tested) takes streamed text,
  holds back anything after an unclosed `⟦` until `⟧` arrives, removes complete
  tags from the visible text, and emits mark objects in order.
- Malformed tags are dropped silently. Tags are removed from the text stored in
  history, so follow-ups never see them.
- Each mark is sent through the feature-1 context to the lesson viewer, or kept
  on the turn as a chip (other lesson).

### Client: drawing

- **Word marks on PDFs:** reuse `highlight.ts` matching on the page's pdf.js text
  items (`locateChunk` logic narrowed to one page and a short phrase; allow exact
  match only, or fuzzy with a high bar, since phrases are short). Union the
  matched items' boxes into one rectangle per line.
- **Word marks on notes:** `locateInText` on the notes text; DOM range rects.
- **Area marks:** box fractions × page size.
- **Drawing:** feature 1's SVG overlay, page-relative 0–1 coordinates (survives
  zoom). Highlight = translucent fill; underline = line under each line box;
  circle = hand-drawn-style ellipse around the union box; arrow = from outside
  the box toward its nearest edge. A short draw-in animation.
- **Lifetime:** marks stay until the next question or a "Clear marks" button.
- **Not found:** skip the mark; nothing shown.
- **Source viewer:** `SourceViewer` accepts optional marks and draws them on its
  pages with the same overlay code.

## Cost

Per question, on top of today's ~$0.003–0.005: open page text ~1,000 tokens,
page image ~1,500 tokens (~$0.00025 at $0.10/M input), up to 3 tags ~60 output
tokens (~$0.00003). Within limits and the daily kill switch as normal questions.

## Safety and policy

- Quiz blocks never send `view`; quiz prompts are already excluded from search.
- Answer keys are not embedded, so cannot be marked.
- `pageText` and the image are untrusted, capped, wrapped as data in the prompt.
- Marks only draw on the student's own page; no stored state.

## Testing

- Unit: tag parser (split across chunks, malformed, nested brackets, history
  stripping), phrase-on-page matching, box clamping.
- Route: `view` accepted/ignored (wrong course, quiz block), excerpt 0 present,
  duplicate-page drop, no "not covered" with `view`.
- Browser on real 02-180 slides: word mark on open page, mark on another page
  (button scrolls), other-lesson chip opens source viewer with mark, area mark on
  a diagram, notes mark, zoom keeps marks aligned, misquoted phrase skipped.
- Small prompt eval: 10 diagram questions; check marks are placed and on-topic.

## Decisions from the builder check (Claude's calls, for Spandan to check)

1. **Feature 1 first.** `components/lesson/PdfSlideViewer.tsx` is being built
   in the same branch; this feature's plan starts after feature 1's overlay and
   panel context land, and extends them rather than adding parallel ones.
2. **Relevance gate with `view`.** The open page lets the question reach Claude
   even when search finds nothing, but Claude's existing rules still decline
   off-topic requests (the same path mid-conversation questions use today).
3. **Quiz hint mode** (not built yet): when it lands, it turns off `view` and
   marks for that question, in code.
4. **Output cap** raised from 600 to 700 tokens so tags don't cut answers short
   (about $0.00005 more per question at most). A tag left open at the cut is
   dropped.
5. **History:** `view` (text and image) goes only with the current question;
   history holds plain text with tags stripped. Long chats don't grow in cost.
6. **Config switches:** `TUTOR.markup` (tags on/off) and `TUTOR.markupImages`
   (page image on/off), both on by default, so either can be turned off without
   a deploy if Phillip objects to sending slide images.

## Left to the builder

- Exact prompt wording, colors, animation, button copy.
- Fuzzy-match threshold for short phrases.
- Image size/quality within the caps.
