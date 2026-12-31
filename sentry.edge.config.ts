import * as Sentry from "@sentry/nextjs";
import { sentryDsn, sentryOptions } from "@/lib/sentry/options";

// Sentry in the Edge runtime (docs/SENTRY.md). Nothing runs there today:
// proxy.ts runs on Node in Next.js 16. This keeps a future Edge route under the
// same privacy settings as everything else.
if (sentryDsn) {
  Sentry.init(sentryOptions);
}
