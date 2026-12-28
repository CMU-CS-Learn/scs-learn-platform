# Review instructions

This is the CS Learn platform: a Next.js app where learners sign in, take courses and earn grades, backed by Supabase and connected to outside tools over LTI. The worst mistakes are a person's data reaching someone who should not see it, a signed-out or wrong-role visitor getting into a signed-in page, a wrong or forged grade, and a secret leaving the server. Review for those first, then for anything that breaks a page.

## What Important means here

Mark a finding Important only when you can name the request, input or situation that triggers it and the result is one of these:

- a visitor reads or changes data that belongs to another person, or reaches a page or action above their role
- a grade or progress record is written wrong, lost, overwritten by a replay, or accepted without a valid signature
- a name, email address, user id, token or request body ends up in a log line, an error message, a response or Sentry
- a secret is readable by the browser, committed to the repo, or printed
- a page that works on `main` throws, shows a blank screen or loses what the user typed
- a check that should fail passes, or a failure is swallowed so the request carries on as if it succeeded

Everything else is a Nit at most. Report at most three Nits.

## Always check

1. **The sign-in gate.** Every signed-in route must be in the `matcher` in `proxy.ts`. A new page under `app/student/`, `app/instructor/`, `app/admin/`, `app/account/` or a new `app/api/` route that serves per-person data, added without a matcher entry and without a line in `GATED_PAGES` or `GATED_API` in `.claude/skills/verify/smoke.mjs`, is Important.
2. **The role check, one level down.** The proxy only proves someone is signed in. Every instructor page and every `"use server"` action in `lib/instructor/data/` must call `requireInstructor()` or `requireCourseInstructor(courseCode)` from `lib/instructor/data/current-instructor.ts`, and every admin page and action must call `requireAdmin()` from `lib/admin/session.ts`, before it reads or writes. A server action is a public endpoint: check each exported one, not only the page that calls it.
3. **Whose row it is.** Learner actions in `lib/student/data/` must take the user id from the session (`getLaunchingUser()` in `lib/lti/config.ts`, which reads `getSessionUser()` in `lib/auth/session.ts`), never from an argument, a form field or the URL. Flag any query that filters by an id the caller supplied.
4. **Session handling.** Use `supabase.auth.getUser()`, which revalidates the token, never `getSession()`, for any decision about access. Roles granted by email count only for a confirmed address (`email_confirmed_at`). Redirect targets taken from the URL go through `safeNextPath()` in `lib/auth/redirect.ts`. Changes to `lib/auth/actions.ts`, `app/auth/callback/route.ts` and `app/auth/confirm/route.ts` get a careful read of every branch, including the error ones.
5. **The service-role client.** `createServiceClient()` (`lib/supabase/service.ts`) and `createAdminClient()` (`lib/supabase/admin.ts`) bypass row-level security. Flag a new use that is reachable before an access check, any import of either into a file with `"use client"` or under `components/`, and any result from them returned to the browser without picking the fields.
6. **LTI launch and grade passback.** In `app/api/lti/outcomes/route.ts` the order is fixed: find the result by `sourcedId`, verify `oauth_body_hash`, verify the signature, claim the nonce, then write. A change that reorders these, treats a missing hash or nonce as a pass, clamps an out-of-range score, or verifies against a URL not built from `platformBaseUrl()` is Important. In `lib/lti/`, `resource_link_id`, `lis_result_sourcedid` and `TOOL_CONSUMER_INSTANCE_GUID` must stay stable, and the learner's real email must not be sent where `cogniterraLaunchEmail()` is used today. `lib/lti/oauth1.ts` changes need a matching case in `lib/lti/oauth1.test.ts`. The same care applies to score pulls in `lib/autolab/grades.ts`.
7. **Database changes.** For any file under `supabase/` (`schema.sql`, `lti.sql`, `autolab.sql`, `storage.sql`, `migrations/`): every new table enables row-level security; say in the review who can read and who can write each touched table after the change; tables that hold secrets or tokens keep no policy at all; a migration must be safe to run on a database that already has data (no silent drop of a column or table that holds learner work, defaults for new required columns) and must match what `schema.sql` says. Seed files must contain no real people.
8. **Nothing personal in logs or Sentry.** `docs/SENTRY.md` is the rule: errors only, with nothing that says who hit them. Flag `Sentry.setUser`, tracing, replay, logs or any new integration; any change to `lib/sentry/options.ts`, `instrumentation.ts`, `instrumentation-client.ts`, `sentry.server.config.ts` or `sentry.edge.config.ts` that widens what is sent or lacks a case in `lib/sentry/options.test.ts`; and any `throw new Error(...)`, `console.*` call or JSON error response that interpolates a name, email, user id, token, launch parameter or raw upstream response body. The test routes `app/sentry-test/` and `app/api/sentry-test/` must keep answering 404 in production.
9. **Secrets and environment.** Server secrets never get a `NEXT_PUBLIC_` prefix and are never read in a client component. A new variable is added to `.env.local.example` with an empty value and a comment. Flag any key, token, shared secret, DSN auth token or `.env` file in the diff, and any real credential in docs or SQL examples. The OAuth `state` checks in `app/api/google/oauth/callback/route.ts` and `app/api/cogniterra/oauth/callback/route.ts` must not be loosened, and a new OAuth callback needs one.
10. **Public pages stay public data only.** Pages under `app/page.tsx`, `app/courses/`, `app/about/`, `app/support/`, `app/instructors/` and `components/v5/` render for everyone and can be cached. They must not read the session to show per-person data, and the forms in `lib/landing/` must validate on the server and never echo stored entries back.
11. **Untrusted content.** Imported course material (`lib/ingest/`), instructor rich text and AI output reach learners' browsers. Flag a new `dangerouslySetInnerHTML` or a change to one in `components/` whose input is not sanitized, and any fetch in `lib/ingest/sources/` of a URL taken from user input without the existing URL checks in `lib/ingest/sources/urls.ts`.
12. **Grading logic.** A change in `lib/quiz/grading.ts`, `lib/quiz/grade-quiz.ts` or `lib/quiz/grade-free-response.ts` must not let the browser supply the score or see the answer key before submitting, and needs a case in `lib/quiz/grading.test.ts`.

## High risk: ask for a human reviewer

Say plainly at the top of the review that a maintainer must read the change, whatever else you find, when it touches any of: `proxy.ts`; `lib/auth/`, `app/auth/`, `lib/admin/`; `lib/supabase/`; `lib/lti/`, `app/api/lti/`, `lib/autolab/`, `app/api/autolab/`; anything under `supabase/`; the Sentry files in rule 8; `next.config.ts` (redirects, headers, giving links); `.env.local.example`; `package.json` or `package-lock.json` when a dependency is added or a major version changes; and `.claude/skills/verify/` or this file. Automated review does not replace that read, and nothing behind sign-in can be checked without the preview deployment.

## Verify

The author should have run the `verify` skill (`.claude/skills/verify/SKILL.md`) and pasted its report into the pull request. If the report is missing, ask for it once, as a Nit unless the change is in the high-risk list, where it is Important. If the report says a layer was not run, name the risk that leaves open. Layer 3 items (sign-in, LTI launches, grade passback, migrations, access rules) are never proven by a local pass, so do not treat "build passes" as evidence for them.

## Evidence

Cite `file:line` for the defect and for the caller, route or policy that makes it matter. Read `AGENTS.md` first: this repo is on a Next.js version with breaking changes, so check a Next.js API against `node_modules/next/dist/docs/` before calling its use wrong.

## Do not report

- Lint errors that are already on `main`. `npm run lint` fails there with errors that predate any open change (React hooks rules in the editor, quiz and `hooks/` code; `no-img-element` in `components/v5/`). Only lint errors in lines the pull request adds count, and `.claude/skills/verify/lint-changed.sh` already checks those.
- Style, naming, formatting, import order, comment wording, or refactoring suggestions.
- The vendored editor code in `components/tiptap-*/` and `hooks/`, unless the change itself breaks it.
- Copy and layout choices on the public pages, and image assets.
- What `npm run test:lti` and `npm run build` already enforce.

## Privacy of the review itself

This repository is public. Never put a person's name, email address, user id, grade or submitted work in a comment, and never paste a secret or a token, even a revoked one. Describe a security problem by its file and line and what to change, without a working exploit.
