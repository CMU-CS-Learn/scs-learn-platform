// Throws on purpose, so a preview deploy can show that server errors reach
// Sentry (docs/SENTRY.md). Exists only on Vercel preview deploys and under
// `next dev`; everywhere else, production included, it answers 404.
export const dynamic = "force-dynamic";

function throwTestError(): Response {
  if (process.env.VERCEL_ENV !== "preview" && process.env.NODE_ENV !== "development") {
    return new Response("Not found", { status: 404 });
  }
  throw new Error("Sentry test error (server)");
}

export const GET = throwTestError;
export const POST = throwTestError;
