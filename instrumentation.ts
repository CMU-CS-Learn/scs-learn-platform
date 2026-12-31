import * as Sentry from "@sentry/nextjs";

// Next.js calls register() once when a server starts (docs/SENTRY.md).
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
  }

  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config");
  }
}

// Errors from Server Components, route handlers, Server Actions and proxy.ts.
export const onRequestError = Sentry.captureRequestError;
