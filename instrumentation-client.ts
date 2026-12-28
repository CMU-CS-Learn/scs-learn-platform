import * as Sentry from "@sentry/nextjs";
import { sentryDsn, sentryOptions } from "@/lib/sentry/options";

// Sentry in the browser (docs/SENTRY.md). Off unless NEXT_PUBLIC_SENTRY_DSN is set.
if (sentryDsn) {
  Sentry.init(sentryOptions);
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
