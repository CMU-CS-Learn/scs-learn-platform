import type { Breadcrumb, ErrorEvent, ExhaustiveDataCollection, init } from "@sentry/nextjs";

// Sentry settings shared by the browser, the Node server and the Edge runtime
// (instrumentation-client.ts, sentry.server.config.ts, sentry.edge.config.ts).
// See docs/SENTRY.md.
//
// The rule: errors only, and nothing that identifies a learner. Sentry is a
// third party, and this site has sign-in and an LTI launch from Canvas. So no
// user, IP address, cookie, header, request body or query string leaves the
// app, and every URL is cut down to its path. Never call Sentry.setUser().

const QUERY_OR_FRAGMENT = /(\/[^\s?#"'<>]*)[?#][^\s"'<>]*/g;
const EMAIL = /[\w.%+-]+(?:@|%40)[\w.-]+\.[a-z]{2,}/gi;
// Supabase user ids are UUIDs, and nothing tells one UUID from another.
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
// A home folder is named after its owner, and local runs report file paths.
const HOME_FOLDER = /(?:\/(?:Users|home)\/|\\Users\\)[^\/\\\s"']+/g;
// A message that quotes another service's JSON reply (lib/lti/ags-client.ts does).
const EMBEDDED_JSON = /\{[\s\S]*\}/g;

/**
 * Free text such as an error message, minus query strings, email addresses,
 * UUIDs, home folders and embedded JSON. A name written into a message as plain
 * words cannot be recognized, so keep people out of error messages.
 */
export function scrubText(text: string): string {
  return text
    .replace(EMBEDDED_JSON, "{...}")
    .replace(QUERY_OR_FRAGMENT, "$1")
    .replace(EMAIL, "[email]")
    .replace(UUID, "[id]")
    .replace(HOME_FOLDER, "~");
}

/** A URL cut down to its path: no scheme, host, query string or fragment. */
export function urlPath(url: string): string {
  const path = url.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, "").split(/[?#]/)[0];
  return scrubText(path || "/");
}

// Only navigations and HTTP requests are kept as breadcrumbs. Clicks are
// dropped because their selector can carry an aria-label or title, and console
// output because it can carry anything.
const KEPT_BREADCRUMBS = ["navigation", "fetch", "xhr", "http"];

export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  if (!breadcrumb.category || !KEPT_BREADCRUMBS.includes(breadcrumb.category)) return null;
  const data: Record<string, unknown> = {};
  for (const key of ["method", "http.request.method", "status_code"]) {
    if (breadcrumb.data?.[key] !== undefined) data[key] = breadcrumb.data[key];
  }
  for (const key of ["url", "from", "to"]) {
    const value = breadcrumb.data?.[key];
    if (typeof value === "string") data[key] = urlPath(value);
  }
  return {
    type: breadcrumb.type,
    category: breadcrumb.category,
    level: breadcrumb.level,
    timestamp: breadcrumb.timestamp,
    data,
  };
}

/** The last thing to touch an error before it is sent. */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  delete event.user;
  // `extra` holds the fields of a thrown non-Error object, such as a Supabase
  // error whose `details` quotes the row.
  delete event.extra;
  delete event.server_name;
  if (event.request) {
    event.request = {
      method: event.request.method,
      url: event.request.url ? urlPath(event.request.url) : undefined,
    };
  }
  if (event.message) event.message = scrubText(event.message);
  if (event.transaction) event.transaction = scrubText(event.transaction);
  for (const exception of event.exception?.values ?? []) {
    if (exception.value) exception.value = scrubText(exception.value);
    for (const frame of exception.stacktrace?.frames ?? []) {
      if (frame.filename) frame.filename = scrubText(frame.filename);
      delete frame.abs_path;
    }
  }
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs
      .map(scrubBreadcrumb)
      .filter((breadcrumb): breadcrumb is Breadcrumb => breadcrumb !== null);
  }
  // The browser's locale and time zone.
  delete event.contexts?.culture;
  for (const context of Object.values(event.contexts ?? {})) {
    for (const [key, value] of Object.entries(context ?? {})) {
      if (context && typeof value === "string") context[key] = scrubText(value);
    }
  }
  return event;
}

// Default integrations that send something other than an error, or that record
// what may be personal data.
const DROPPED_INTEGRATIONS = [
  "BrowserSession", // a request to Sentry on every page load
  "ProcessSession", // a request to Sentry when a server starts
  "BrowserTracing", // tracing is off
  "Console", // console output as breadcrumbs
];

/** With no DSN, Sentry.init() is never called and the SDK does nothing. */
export const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

export const sentryOptions = {
  dsn: sentryDsn,
  // Which deploy an error came from. next.config.ts inlines both from Vercel.
  environment: process.env.NEXT_PUBLIC_VERCEL_ENV || "local",
  release: process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA || undefined,

  // SDK 11 collects all of this unless told not to (it has no sendDefaultPii).
  // `satisfies` makes the type check fail if an SDK update adds a category.
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    graphQL: { document: false, variables: false },
    genAI: { inputs: false, outputs: false },
    mcp: { inputs: false, outputs: false },
    databaseQueryData: false,
    queues: false,
    stackFrameVariables: false,
    frameContextLines: 5,
  } satisfies ExhaustiveDataCollection,

  // Errors only. Tracing stays off by leaving tracesSampleRate unset: any
  // value, even 0, loads the tracing integrations. Session Replay, the feedback
  // widget and profiling are opt-in and are not added.
  integrations: <T extends { name: string }>(defaults: T[]): T[] =>
    defaults.filter((integration) => !DROPPED_INTEGRATIONS.includes(integration.name)),
  tracePropagationTargets: [],
  sendClientReports: false,
  beforeSendLog: () => null,
  beforeSendMetric: () => null,

  beforeSend: scrubEvent,
  beforeBreadcrumb: scrubBreadcrumb,
} satisfies Parameters<typeof init>[0];
