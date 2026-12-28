import * as Sentry from "@sentry/nextjs";
import { sentryDsn, sentryOptions } from "@/lib/sentry/options";

// Sentry on the Node server (docs/SENTRY.md). Off unless NEXT_PUBLIC_SENTRY_DSN is set.
if (sentryDsn) {
  Sentry.init({
    ...sentryOptions,
    integrations: (defaults) => [
      ...sentryOptions.integrations(defaults).filter((integration) => integration.name !== "Http"),
      // The SDK's Http integration as it sets it up for Next.js, minus the count
      // of requests ("sessions") it would send to Sentry once a minute.
      Sentry.httpIntegration({ disableIncomingRequestSpans: true, sessions: false }),
    ],
    // A developer's machine name can be a person's name.
    includeServerName: false,
    // Tracing is off, so nothing needs to patch the libraries the app loads.
    enableRuntimeChannelInjection: false,
    // This setup was checked against the SDK's SETUP_CHECKLIST.md. Tracing, logs
    // and Session Replay are off on purpose, so the SDK need not suggest them.
    _experiments: { agentSetupComplete: true },
  });
}
