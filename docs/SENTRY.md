# Error monitoring (Sentry)

Sentry collects errors from the browser and the server, so a broken page shows up as a report with a stack trace. It is off until `NEXT_PUBLIC_SENTRY_DSN` is set. With no DSN the SDK is never started and nothing is sent anywhere.

Sentry is a third party, and learners sign in here and arrive from Canvas over LTI. So the setup sends errors only, with nothing that says who hit them. The rules live in one file, `lib/sentry/options.ts`, shared by the three places Sentry starts: `instrumentation-client.ts` (browser), `sentry.server.config.ts` (Node, loaded by `instrumentation.ts`) and `sentry.edge.config.ts` (Edge runtime, which nothing uses today).

## What is sent

- The error: its type, message and stack trace.
- The path of the page or route (such as `/student/15-110/learn`) and the HTTP method.
- The environment (`VERCEL_ENV`) and the release (the Vercel git commit SHA), so an error can be tied to a deploy.
- Breadcrumbs for page navigations and HTTP requests: method, status code and path, nothing else.
- From the server: the Node version, the operating system, memory and CPU figures, and the list of npm packages. From the browser: the React version.

## What is never sent

- Who the user is: no name, email address or user id. Nothing calls `Sentry.setUser()`, and nothing should.
- IP addresses, cookies, request and response headers, request bodies, LTI launch parameters.
- Query strings and fragments. Every URL is cut down to its path.
- Console output, clicks and typed text, the browser's locale and time zone, the server's host name, local variables.
- Anything other than errors. Tracing, Session Replay, the feedback widget, profiling, logs, metrics and session counts are all off.

Error messages are free text, so they get a last pass that removes email addresses, UUIDs (Supabase user ids), query strings, embedded JSON and home folder names. That pass cannot recognize a name written as plain words. Do not put a person's name, email address or id in an error message.

## Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SENTRY_DSN` | Vercel, each environment that should report | Turns Sentry on. It is read at build time, so redeploy after setting it. |
| `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | Vercel, build time only | Optional. Upload source maps, so stack traces show the original code. Without the token the build uploads nothing and prints nothing. Sentry's integration on Vercel sets all of these. |

None of these values belongs in the repo. The DSN is public by design (it ships in the browser bundle). The auth token is a secret.

## Test it on a preview deploy

1. Open `/sentry-test` on a preview deploy. The page and `/api/sentry-test` exist only on Vercel preview deploys and under `npm run dev`. Everywhere else, production included, they answer 404.
2. Press "Throw in the browser", then follow "Throw on the server".
3. Both errors should reach Sentry within a minute, with environment `preview` and the commit SHA as the release. Check that the event shows no user, no IP address and no query string.

To see exactly what would be sent without involving Sentry, point the DSN at a listener on your own machine (`NEXT_PUBLIC_SENTRY_DSN=http://publickey@127.0.0.1:9000/1`), trigger an error and read the request body. The scrubber has tests: `node --experimental-strip-types --test lib/sentry/*.test.ts`.

## Two settings to switch on in Sentry

Both are in the Sentry project under Settings, Security & Privacy. They are a second line of defense, on Sentry's side.

1. **Prevent Storing of IP Addresses.** A browser talks to Sentry directly, so Sentry sees the visitor's IP address on the connection even though the event does not contain one. This stops Sentry from keeping it.
2. **Data Scrubber**, with the default scrubbers. Sentry then removes values that look like passwords, tokens and card numbers from whatever arrives. It is on by default; make sure it stays on.

## Changing this setup

Turning on tracing, logs or Session Replay changes what leaves the site. Read `lib/sentry/options.ts` first, then capture an event locally as described above and read it before merging.
