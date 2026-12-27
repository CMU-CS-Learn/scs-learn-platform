import Anthropic from "@anthropic-ai/sdk";
import { getSessionUser } from "@/lib/auth/session";
import { logAnthropicUsage } from "@/lib/anthropic/usage";
import { circleSearchPlan } from "@/lib/tutor/circle";
import { CIRCLE, MARKUP, TUTOR } from "@/lib/tutor/config";
import { EmbeddingError } from "@/lib/tutor/embeddings";
import { createEvidenceFilter } from "@/lib/tutor/marks";
import {
  buildCircleContent,
  buildMarkupAddendum,
  buildQuestionMessage,
  buildSystemPrompt,
  buildViewContent,
  CIRCLE_SYSTEM_ADDENDUM,
  dropCirclePage,
  parseCircle,
  parseView,
  sanitizeHistory,
  toSources,
  type ViewPayload,
} from "@/lib/tutor/prompt";
import {
  checkLimits,
  describeCircleImage,
  getTutorCourse,
  logUsage,
  resolveCircleSource,
  retrieve,
  TutorNotConfiguredError,
} from "@/lib/tutor/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// POST /api/tutor  { courseId, question, history?, circle?, view? }
//
// Streams newline-delimited JSON events:
//   {"type":"view","accepted":true}      whether the open page is excerpt 0
//   {"type":"sources","sources":[...]}   retrieved excerpts (citation chips)
//   {"type":"delta","text":"..."}        answer text as it is generated
//   {"type":"done","outcome":"answered" | "not_covered" | "refused" | "preview"}
//   {"type":"error","message":"..."}
//
// Order of checks follows the architecture: real login, valid course, rate
// limits and budget, embed + course-scoped search, relevance gate (no Claude
// call when nothing relevant), then Claude. Usage numbers are logged, never
// the question text.
//
// A circle (part of a slide or notes page the student drew round) makes the
// question optional, searches with the circled words (or a description of the
// picture), leaves the circled page out of the excerpts and skips the gate.
//
// A view (the slides or notes page the student has open) is optional context:
// its text and picture become excerpt 0, which Claude may mark, and its page is
// left out of the other excerpts. A view that cannot be used is ignored.

// Preview mode: with no Anthropic key the tutor still searches the lectures and
// returns the best-matching moments as citations, without a written answer.
// Local demos only; production must have a key.
const llmConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY?.trim());

let anthropic: Anthropic | null = null;
function claude() {
  anthropic ??= new Anthropic();
  return anthropic;
}

type Event =
  | { type: "view"; accepted: boolean }
  | { type: "sources"; sources: ReturnType<typeof toSources> }
  | { type: "delta"; text: string }
  | { type: "done"; outcome: "answered" | "not_covered" | "refused" | "preview" }
  | { type: "error"; message: string };

const json = (status: number, message: string) => Response.json({ error: message }, { status });

export async function POST(request: Request) {
  const started = Date.now();

  const user = await getSessionUser();
  if (!user) return json(401, "Sign in to use the tutor.");

  const body = (await request.json().catch(() => null)) as {
    courseId?: unknown;
    question?: unknown;
    history?: unknown;
    circle?: unknown;
    view?: unknown;
  } | null;
  const courseId = typeof body?.courseId === "string" ? body.courseId : "";
  const circle = parseCircle(body?.circle);
  if (circle === "invalid") return json(400, "That circle couldn't be read. Try drawing it again.");
  const typed = typeof body?.question === "string" ? body.question.trim() : "";
  const question = typed || (circle ? "Explain this." : "");
  if (!courseId || !question) return json(400, "courseId and question are required.");
  if (question.length > TUTOR.maxQuestionChars) {
    return json(400, `Please keep questions under ${TUTOR.maxQuestionChars} characters.`);
  }
  // A circle replaces the view; preview mode has no one to show the page to.
  const view = MARKUP.enabled && !circle && llmConfigured() ? parseView(body?.view) : null;
  const history = sanitizeHistory(body?.history, TUTOR.historyExchanges, TUTOR.maxHistoryCharsPerMessage);

  let course;
  let target: Awaited<ReturnType<typeof resolveCircleSource>> = null;
  // Set when the view is accepted: the block is slides or notes of this course.
  let openPage: (ViewPayload & { sourceKey: string | null }) | null = null;
  try {
    course = await getTutorCourse(courseId);
    if (!course) return json(404, "That course isn't available in the tutor.");
    if (circle) {
      target = await resolveCircleSource(course, circle.lessonBlockId);
      if (!target) return json(400, "That content isn't part of this course's tutor.");
    }
    if (view) {
      const source = await resolveCircleSource(course, view.lessonBlockId);
      if (source) openPage = { ...view, sourceKey: source.sourceKey };
    }
    const limit = await checkLimits(user.id);
    if (!limit.ok) return json(429, limit.message);
  } catch (err) {
    if (err instanceof TutorNotConfiguredError) return json(503, "The tutor isn't configured on this server yet.");
    console.error("tutor setup failed", err);
    return json(500, "The tutor hit a problem. Please try again.");
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (e: Event) => controller.enqueue(encoder.encode(`${JSON.stringify(e)}\n`));
      let embeddingTokens = 0;
      let topSimilarity: number | null = null;
      // Spent on describing a circled picture; same model as the answer.
      let describeInputTokens = 0;
      let describeOutputTokens = 0;

      try {
        send({ type: "view", accepted: openPage !== null });
        // Follow-ups like "explain that more simply" say nothing about the
        // topic on their own, so search with the previous question as well.
        const previous = [...history].reverse().find((h) => h.role === "user")?.content;
        let searchText = previous ? `${previous.slice(0, 500)}\n${question}` : question;
        // A circle says what it is about, so it is searched without history.
        if (circle) {
          const plan = circleSearchPlan(circle, question, llmConfigured());
          searchText = plan.text;
          if (plan.describe) {
            // A failed or empty description falls back to the circled words.
            try {
              const description = await describeCircleImage(claude(), circle.image!, target!.lessonTitle);
              describeInputTokens = description.inputTokens;
              describeOutputTokens = description.outputTokens;
              if (description.text.trim()) searchText = `${description.text}\n${question}`;
            } catch (err) {
              console.error("tutor circle describe failed", err instanceof Error ? err.message : err);
            }
          }
        }
        // Fetch extra when a page will be left out, so enough excerpts remain.
        const retrieval = await retrieve(course.id, searchText, circle || openPage ? CIRCLE.matchCount : TUTOR.matchCount);
        embeddingTokens = retrieval.embeddingTokens;
        topSimilarity = retrieval.chunks[0]?.similarity ?? null;
        const chunks = circle
          ? dropCirclePage(retrieval.chunks, { sourceKey: target!.sourceKey, page: circle.page }, CIRCLE.keepCount)
          : openPage
            ? dropCirclePage(retrieval.chunks, { sourceKey: openPage.sourceKey, page: openPage.page }, TUTOR.matchCount)
            : retrieval.chunks;
        const relevant = chunks.filter((c) => c.similarity >= TUTOR.minSimilarity);

        // Relevance gate: nothing close enough in this course -> no Claude call.
        // Mid-conversation, a question can be about the chat itself ("did you
        // say X?") and match no material; Claude then answers from the history
        // with no excerpts, and its instructions still decline unrelated topics.
        // A circle is course material itself, so it is never "not covered"; nor
        // is a question with an open page, which Claude's rules still keep on topic.
        if (!circle && !openPage && relevant.length === 0 && history.length === 0) {
          send({
            type: "delta",
            text: `I couldn't find this in the ${course.title && course.title !== course.courseNumber ? `${course.courseNumber} ${course.title}` : course.courseNumber} course material, so I can't answer it. Try rephrasing, or ask about a topic from one of the lessons.`,
          });
          send({ type: "done", outcome: "not_covered" });
          await logUsage({
            userId: user.id,
            tutorCourseId: course.id,
            outcome: "not_covered",
            embeddingTokens,
            topSimilarity,
            latencyMs: Date.now() - started,
          });
          return;
        }

        const openSourceKey = circle ? target!.sourceKey : (openPage?.sourceKey ?? null);
        const sources = toSources(relevant, openSourceKey);
        // Sent even when empty with an open page, so the client knows excerpt 0 is live.
        if (sources.length || openPage) send({ type: "sources", sources });

        if (!llmConfigured()) {
          const lines = sources.map(
            (s) => `- [${s.n}] ${s.lectureTitle}${s.chapter ? `, "${s.chapter}"` : ""}${s.timestamp ? ` at ${s.timestamp}` : ""}`,
          );
          send({
            type: "delta",
            text:
              "**Preview mode:** written answers aren't switched on yet, so here are the parts of the course material that best match your question. Open a source below to read the excerpt.\n\n" +
              lines.join("\n"),
          });
          send({ type: "done", outcome: "preview" });
          // Logged as answered so burst and daily limits still apply; no model tokens.
          await logUsage({
            userId: user.id,
            tutorCourseId: course.id,
            outcome: "answered",
            model: "preview-no-llm",
            embeddingTokens,
            topSimilarity,
            latencyMs: Date.now() - started,
          });
          return;
        }

        const withImage = MARKUP.images && Boolean(openPage?.image) && openPage?.page !== null;
        const system = [
          buildSystemPrompt(course),
          circle ? CIRCLE_SYSTEM_ADDENDUM : null,
          MARKUP.enabled
            ? buildMarkupAddendum({ withImage, withOpenPage: openPage !== null, evidenceOnly: MARKUP.mode === "evidence" })
            : null,
        ]
          .filter(Boolean)
          .join("\n\n");

        const messages: Anthropic.MessageParam[] = [
          ...history.map((h) => ({ role: h.role, content: h.content })),
          {
            role: "user",
            content: circle
              ? buildCircleContent(question, circle, relevant, Boolean(circle.image))
              : openPage
                ? buildViewContent(question, relevant, openPage, withImage)
                : buildQuestionMessage(question, relevant),
          },
        ];

        const answer = claude().messages.stream({
          model: TUTOR.model,
          max_tokens: TUTOR.maxOutputTokens,
          // Short grounded answers need no extended reasoning; thinking off at
          // low effort keeps cost and latency predictable.
          thinking: { type: "disabled" },
          output_config: { effort: TUTOR.effort },
          system,
          messages,
        });

        // Evidence mode keeps only word underlines, whatever Claude wrote.
        const filter = MARKUP.mode === "evidence" ? createEvidenceFilter(MARKUP.evidenceMarks) : null;
        for await (const event of answer) {
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            const text = filter ? filter.push(event.delta.text) : event.delta.text;
            if (text) send({ type: "delta", text });
          }
        }
        const rest = filter?.end();
        if (rest) send({ type: "delta", text: rest });
        const final = await answer.finalMessage();
        logAnthropicUsage("tutor_answer", final);

        // Haiku has no server-side refusal fallback: tell the student plainly.
        const refused = final.stop_reason === "refusal";
        if (refused) {
          send({
            type: "delta",
            text: "\n\nI can't help with that request. Try asking about a concept from the course lectures.",
          });
        } else if (final.stop_reason === "max_tokens") {
          send({ type: "delta", text: " …\n\n(Answer cut short. Ask a follow-up to continue.)" });
        }
        send({ type: "done", outcome: refused ? "refused" : "answered" });

        await logUsage({
          userId: user.id,
          tutorCourseId: course.id,
          outcome: refused ? "refused" : "answered",
          model: final.model,
          inputTokens: final.usage.input_tokens + describeInputTokens,
          outputTokens: final.usage.output_tokens + describeOutputTokens,
          embeddingTokens,
          topSimilarity,
          latencyMs: Date.now() - started,
        });
      } catch (err) {
        let message = "The tutor hit a problem. Please try again.";
        if (err instanceof Anthropic.RateLimitError) message = "The tutor is busy right now. Please try again shortly.";
        else if (err instanceof Anthropic.AuthenticationError) message = "The tutor isn't configured (Anthropic key).";
        else if (err instanceof EmbeddingError) message = "The tutor couldn't search the course right now. Please try again.";
        console.error("tutor request failed", err instanceof Error ? err.message : err);
        send({ type: "error", message });
        await logUsage({
          userId: user.id,
          tutorCourseId: course.id,
          outcome: "error",
          inputTokens: describeInputTokens,
          outputTokens: describeOutputTokens,
          embeddingTokens,
          topSimilarity,
          latencyMs: Date.now() - started,
        });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    },
  });
}
