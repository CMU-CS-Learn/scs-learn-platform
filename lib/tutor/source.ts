import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { displayFileName, htmlToText, isAnswerFile } from "./course-content.ts";
import { pdfSourceKey } from "./source-key.ts";

// What the tutor's source viewer needs to show one retrieved chunk in its
// document. Only slide/PDF and notes chunks have a document; lectures and the
// course outline do not. Answer files are never returned (tutor policy).

const BUCKET = "lesson-media";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SourceDocument =
  | { kind: "pdf"; url: string; fileName: string; pageStart: number; pageEnd: number; text: string }
  | { kind: "notes"; title: string; body: string; text: string };

export async function getSourceDocument(chunkId: string): Promise<SourceDocument | null> {
  if (!UUID.test(chunkId)) return null;
  const db = createAdminClient();
  if (!db) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set");

  const { data: chunk, error } = await db
    .from("lesson_embeddings")
    .select("source_type, source_key, lesson_block_id, chunk_text, metadata")
    .eq("id", chunkId)
    .maybeSingle();
  if (error) throw new Error(`lesson_embeddings: ${error.message}`);
  if (!chunk || !chunk.lesson_block_id) return null;
  const meta = (chunk.metadata ?? {}) as Record<string, unknown>;

  if (chunk.source_type === "pdf") {
    const { data: attachments, error: aErr } = await db
      .from("attachments")
      .select("name, storage_path")
      .eq("lesson_block_id", chunk.lesson_block_id)
      .not("storage_path", "is", null);
    if (aErr) throw new Error(`attachments: ${aErr.message}`);
    const file = (attachments ?? []).find(
      (a) => pdfSourceKey(String(meta.course_code ?? ""), a.storage_path as string) === chunk.source_key,
    );
    if (!file) return null;
    const path = file.storage_path as string;
    const name = (file.name as string | null) ?? path.split("/").pop()!;
    if (isAnswerFile(name) || isAnswerFile(path)) return null;
    const pageStart = Number(meta.page_start);
    const pageEnd = Number(meta.page_end);
    if (!Number.isInteger(pageStart) || !Number.isInteger(pageEnd)) return null;
    return {
      kind: "pdf",
      url: db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl,
      fileName: displayFileName(name),
      pageStart,
      pageEnd,
      text: chunk.chunk_text as string,
    };
  }

  if (chunk.source_type === "notes" && !meta.outline) {
    const { data: block, error: bErr } = await db
      .from("lesson_blocks")
      .select("body_html")
      .eq("id", chunk.lesson_block_id)
      .maybeSingle();
    if (bErr) throw new Error(`lesson_blocks: ${bErr.message}`);
    if (!block?.body_html) return null;
    return {
      kind: "notes",
      title: String(meta.lecture_title ?? "Course notes"),
      body: htmlToText(block.body_html as string),
      text: chunk.chunk_text as string,
    };
  }

  return null;
}
