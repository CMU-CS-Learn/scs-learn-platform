import type { NextRequest } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getSourceDocument } from "@/lib/tutor/source";

export const dynamic = "force-dynamic";

// GET /api/tutor/source/<chunkId> -> the document a tutor source came from
// (PDF address and page range, or the notes text), for the source viewer.
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/tutor/source/[chunkId]">) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "Sign in to use the tutor." }, { status: 401 });

  const { chunkId } = await ctx.params;
  try {
    const doc = await getSourceDocument(chunkId);
    if (!doc) return Response.json({ error: "This source can't be opened." }, { status: 404 });
    return Response.json(doc, { headers: { "Cache-Control": "private, max-age=3600" } });
  } catch (err) {
    console.error("tutor source lookup failed", err instanceof Error ? err.message : err);
    return Response.json({ error: "Couldn't load this source." }, { status: 500 });
  }
}
