---
name: verify
description: Use when you have changed anything in this repository and are about to say it works, commit it, or open or update a pull request. Checks the change end to end in three layers (install, lint, typecheck, tests and build; the running app used in a real browser at desktop and phone width; the Vercel preview for everything behind sign-in) and says what each result means.
---

# Verify a change end to end

Run this before you tell anyone a change works. Layers 1 and 2 need no secrets and take under ten minutes. Layer 3 covers what only a deployment can show. Report what you ran and what you saw. A step you skipped or could not run is reported as "not run" with the reason, never as passing.

Every command here was run from a clean clone of `main` on 2026-12-27 (macOS, Node 24.18, npm 11.16) unless it is marked "not run here". Run them from the repository root.

## Layer 1: fast checks (3 to 5 minutes, no server)

```bash
npm ci
bash .claude/skills/verify/lint-changed.sh
npx next typegen && npx tsc --noEmit -p .
npm run test:lti
npm run build
```

| Step | Passing looks like | Common failures |
|---|---|---|
| `npm ci` | Ends with "added N packages". The `npm audit` and `allow-scripts` warnings are normal. | Not seen failing here. An `npm error` line means the install did not finish, so nothing after it can be trusted. The README on `staging` asks for Node 22.13 or later. |
| `lint-changed.sh` | "No lint errors in the changed files." It lints only the files your branch changes against `origin/main`; pass another base as the first argument, for example `origin/staging`. | An error in a file you touched. If the error was there before you (check with `git show origin/main:PATH \| npx eslint --stdin --stdin-filename PATH`), say so in your report and leave unrelated code alone. |
| typecheck | "Types generated successfully", then no output. | `Cannot find name 'RouteContext'`: the route types were not generated, so run the `next typegen` half first. Anything else, such as `app/x/page.tsx(1,7): error TS2322`, is a real type error at that file and line. |
| `npm run test:lti` | `pass 8`, `fail 0`. The `MODULE_TYPELESS_PACKAGE_JSON` warning is normal. | Not seen failing here. A failing test prints `✖` and its name. |
| `npm run build` | "Compiled successfully", then the route table, exit 0. It needs no environment variables. | "Failed to type check." under "Running TypeScript", with the same file and line the typecheck step prints. |

Do not use `npm run lint` as the test. On `main` it exits 1 with 17 errors and 30 warnings that predate your change (React hooks rules in the editor, quiz and `hooks/` code; `no-img-element` warnings in `components/v5/`), so it cannot tell you whether your change is clean.

Branches cut from `staging` have more test scripts (`npm run` lists them). `test:quiz`, `test:dev`, `test:deploy` and `test:course-bundles` need no setup and passed on `staging` here. Not run here: `test:staging-smoke` (needs a Playwright browser download: `npx playwright install chromium`), and `test:rls`, `test:backup` and `test:course-bundles:db` (need a local PostgreSQL and a Supabase CLI; see `supabase/README.md` on that branch).

## Layer 2: run the app and use it (about 3 minutes)

Start the dev server in the background with placeholder values and keep its log:

```bash
NEXT_PUBLIC_SUPABASE_URL=https://example.invalid NEXT_PUBLIC_SUPABASE_ANON_KEY=dummy npx next dev --port 3217 > "${TMPDIR:-/tmp}/verify-dev.log" 2>&1 &
```

Passing: the log shows "Ready" within a few seconds. The placeholders are enough for every public page and for the login page to render. Never put real keys in the command or in a file to make more of the app work. Call Next directly as shown: on branches cut from `staging`, `npm run dev` refuses to start without a `.env.dev` profile. Port 3217 keeps clear of a server someone already has on 3000.

Then run the route check:

```bash
node .claude/skills/verify/smoke.mjs
```

Passing: every line starts with `ok` and the last line is `PASS` (exit 0). It covers 10 public pages and their titles, 6 signed-in pages that must send a visitor to `/login?next=...`, 2 API routes that must answer 401, the redirects in `next.config.ts`, and every same-site link, image and script on the public pages.

| Failure | What it means |
|---|---|
| `No server at http://localhost:3217 (ECONNREFUSED)` | The server is not up. Read the log. |
| `/login` and every signed-in route answer 500 | The server was started without the two `NEXT_PUBLIC_SUPABASE_*` values. The log says "Your project's URL and Key are required to create a Supabase client!" |
| A public page answers 500 | Your change throws while rendering. The log has the error with its file and line. |
| A signed-in page answers 200 | The route fell out of the matcher in `proxy.ts`. Treat it as a security bug. |
| A link, image or script answers 404 | The path is wrong or the file is missing from `public/`. |

When you add a public page or a signed-in route, add it to the lists at the top of `smoke.mjs` in the same pull request.

Now use the app in a real browser: the Playwright MCP tools (`browser_navigate`, `browser_resize`, `browser_console_messages`, `browser_evaluate`, `browser_take_screenshot`) or Claude in Chrome (not run here). For every page you changed, plus `/`, `/courses`, `/courses/15-110` and `/login`, do this at 1280 wide and again at 390 wide:

1. Open `http://localhost:3217` plus the path.
2. Read the console. Passing: no errors and no warnings. "[HMR] connected" and the React DevTools line are normal. Two errors are expected: on `/login`, one that starts `getAuthSettings:` and ends `fetch failed` (the placeholder Supabase host does not exist), and on `/simple`, a 404 for a sample image that is missing on `main`.
3. Evaluate the function in `page-check.md` (beside this file). Passing: `sideScroll: false`, `brokenImages: []`, `emptyLinks: []`, and the `title` and `h1` you expect.
4. Take a screenshot and look at it. The round "N" badge at the bottom left is the Next dev tools, not part of the page. On `/login` it reads "1 Issue" for the `getAuthSettings` error above.
5. Use the page the way a visitor would. What worked on 2026-12-27:
   - `/`: "Browse courses" opens `/courses`. "Get Early Access" opens an email field in place.
   - `/courses`: typing `15-110` in the search box takes the count line from "15 courses" to "1 course". Nonsense shows "No courses match these filters." Clearing it restores the list. The 15-110 card opens `/courses/15-110`.
   - At 390 wide: the "Menu" button opens the nav (Courses, About, Support CS Learn, Get Early Access) and its links work.
   - `/login`: two tabs locally, "Sign in" (email, password) and "Create account" (name, email, password). Do not submit them. `docs/auth.md` says a deployment hides "Create account" while sign-ups are paused.
   - `/student` lands on `/login?next=%2Fstudent`.
   - The email signup on `/` and "Send us a message" on `/about` answer "... unavailable right now. Please try again later." locally, because nothing can be stored without the database key. That message is the passing result here.

If a new CSS class or a replaced file in `public/` does not show up, stop the server, run `rm -rf .next`, and start it again. (The team has reported this stale state. The restart was run here; the stale state was not reproduced.)

Stop the server when you are done:

```bash
lsof -nP -iTCP:3217 -sTCP:LISTEN -t | xargs kill
```

Passing: `lsof -nP -iTCP:3217 -sTCP:LISTEN` prints nothing afterward.

## Layer 3: what you cannot check locally

These need real Supabase values, an account, or a third-party key, so layers 1 and 2 say nothing about them: signing in (password, Google, emailed links); everything after sign-in (`/student`, `/instructor`, `/admin`, `/account`, `/dashboard`); storing an email signup or a contact message; LTI launches and grade passback; imports from Drive, GitHub and course sites; AI calls; database migrations and access rules.

Check them on the deployment:

1. Push the branch and open the pull request. Run `gh pr checks NUMBER`. Passing: `Vercel  pass ... Deployment has completed`, which means the production build succeeded on Vercel with the project's real settings. A failure links to the build log, which people on the Vercel team can open.
2. Get the preview link from the Vercel comment on the pull request, or:

   ```bash
   SHA=$(gh pr view NUMBER --json headRefOid --jq .headRefOid)
   ID=$(gh api "repos/{owner}/{repo}/deployments?sha=$SHA" --jq '.[0].id')
   gh api "repos/{owner}/{repo}/deployments/$ID/statuses" --jq '.[0].environment_url'
   ```

3. Preview links sit behind Vercel sign-in. A signed-out request is redirected to Vercel (302), so a fresh browser cannot reach them and `smoke.mjs` stops with "looks like a sign-in wall" (exit 2). If your session drives a browser that a person has already signed in to Vercel, open the preview there, repeat the layer 2 browser steps on the page you changed, then walk the signed-in path your change touches with a test account the person has signed in for you. Otherwise stop and give the person the preview link and the exact clicks to make. Not run here: nothing was opened behind sign-in. Never type anyone's password, and ask a maintainer which database the preview writes to before you submit a form or change data there.
4. The `staging` branch itself does not deploy from Git (`vercel.json` on that branch turns it off); pull requests into `staging` still get a preview. Release steps are in `docs/release-rollout.md` on that branch.
5. After a person merges into `main`, production redeploys. Wait until `gh api "repos/{owner}/{repo}/commits/SHA/status" --jq .state` prints `success`, then run the route check against the live site (read-only, GET requests only) and open the page you changed there:

   ```bash
   node .claude/skills/verify/smoke.mjs "$(gh repo view --json homepageUrl --jq .homepageUrl)"
   ```

   A local pass proves the code. Only this step proves the deployment.

## How to verify a change to...

- **Public pages** (`components/v5/`, `app/page.tsx`, `app/courses/`, `app/about/`, `app/support/`, images in `public/v5/`): most pull requests. Run layers 1 and 2 in full on the changed page at both widths. For a new image, confirm `brokenImages: []` and look at the screenshot. For a catalog or team change in `components/v5/data.ts`, read the count line on `/courses` and find the card or name you changed.
- **Redirects and giving links** (`next.config.ts`): `smoke.mjs` prints where `/give` and `/give/youtube` go; compare both with the constants in the file. It also checks that a link-preview crawler gets the card page for `/give`, and that on `learn.cs.cmu.edu` the home page redirects while `/privacy` and `/terms` stay.
- **Login and access** (`app/login/`, `components/auth/`, `lib/auth/`, `proxy.ts`): locally, the login page renders both tabs at both widths and every signed-in route still redirects (`smoke.mjs`). Signing in is layer 3. A new signed-in route goes in the matcher in `proxy.ts` and in `GATED_PAGES` in `smoke.mjs`.
- **Instructor tools, editor and import** (`components/instructor/`, `components/tiptap-*/`, `lib/ingest/`, `lib/google/`): layer 1, and read the lint output with care because these files carry most of the old lint errors. The editor demo at `/simple` renders and takes typing without sign-in. Everything else is layer 3 with an instructor test account.
- **LTI and external tools** (`lib/lti/`, `app/api/lti/`, `lib/autolab/`, `lib/cogniterra/`): `npm run test:lti`, and `smoke.mjs` confirms the launch route answers 401 signed out. A real launch and grade passback need the tool's keys: layer 3.
- **Database** (`supabase/`): do not apply a schema change to a hosted database to test it. On branches cut from `staging`, `npm run test:rls` replays the migrations and access rules on a temporary local PostgreSQL (not run here).

## Report

End with four things: the commands you ran, what you saw (the `PASS` line, the page-check result for each page and width, the screenshots you looked at), what you did not run and why, and what a person still has to check on the preview.
