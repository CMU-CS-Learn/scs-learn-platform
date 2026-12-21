// The lesson_embeddings source_key of a slide PDF. Shared by the ingestion
// script and the source-viewer route, so a chunk can be traced back to its
// attachment. Node-only (crypto); kept out of course-content.ts, which the
// browser imports through highlight.ts.

import { createHash } from "node:crypto";

export function pdfSourceKey(courseCode: string, storagePath: string): string {
  return `pdf:${courseCode}:${createHash("sha256").update(storagePath).digest("hex").slice(0, 16)}`;
}
