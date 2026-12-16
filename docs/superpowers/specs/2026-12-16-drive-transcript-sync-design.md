# Drive transcript sync: design

**Date:** 2026-12-16. **Status:** draft, awaiting Spandan's approval. Nothing is built.

## Intent

When a finished lecture transcript lands in the shared Drive "Renders" folder, the AI tutor should be able to use it soon after, with its course and lecture details attached, and with nobody running a script on a laptop.

**Goals**

- New, changed and removed transcripts reach `lesson_embeddings` within about 15 minutes, apart from backlogs.
- Each lecture is stored with its term, course number, course name, lecture number and title, topic, chapters and timestamps.
- New courses are added to the tutor automatically.
- The deployed app makes the connection to Drive.
- It stays effectively free to run.

**Not in this version**

- Slides, notes and other files. They need rules that keep answer keys out, so they get their own design.
- Creating course pages on the platform.
- Linking transcripts to individual lesson or video blocks.
- Instant updates through Drive notifications. These can be added later and would call the same sync code.

**This has failed if** student speech or an unfinished transcript becomes searchable, or if the sync stops and nobody notices.

## Approaches considered

| Approach | Tradeoff |
|---|---|
| **A. The app checks Drive on a timer (chosen by Spandan, 2026-12-16)** | Up to about 15 minutes of delay. Simple, and a failed check is retried by the next one. |
| B. Drive notifies the app | Faster, but notification channels expire and alerts can be missed, so it still needs A as a backup. |
| C. GitHub Actions runs the existing script | Least new code, but the Drive connection sits outside the app. |

## What exists today

- Production is live on Vercel and deploys from `main`. The tutor code and migrations are still uncommitted local work.
- `scripts/tutor-ingest.mts` already does chunking, embedding, reuse of unchanged chunks and safe replacement. It reads local files only.
- `lib/google/drive-client.ts` already supports a Google service account, but `getDriveClient()` prefers a signed-in instructor's account.
- The database holds 1,553 transcript chunks from 39 lectures in 10 courses.
- `pg_cron` and `pg_net` are available on the Supabase project but not enabled. Vault is installed.

## How it works

1. Every 10 minutes, Supabase Cron sends a `POST` to `/api/tutor/sync` with a secret header.
2. The route checks the secret and takes a lock, so two runs cannot overlap.
3. It lists the files directly inside each "Final (after QA)" folder under Renders. "Archive", "First cut", trial folders and translated captions are never read.
4. It compares each file's Drive checksum with the last one it processed. Unchanged files are not downloaded.
5. For each new or changed lecture, it runs the safety checks, then chunks, embeds and saves it.
6. It handles removals, records the result and releases the lock.

Each run processes about 5 lectures and stops before the route's 60-second limit. The next run continues from there. At that rate, a backlog of about 120 lectures clears in roughly 4 hours.

### Where the details come from

| Detail | Source |
|---|---|
| Term, course number, file's lecture number | File name, e.g. `F26_10-423_L04.srt` |
| Course name | `title_card.course_title` in `.final.json`, then the title in `.publish.json` |
| Lecture title and number students see | `.publish.json`, then `title_card` |
| Topic and chapters | `.publish.json` |

The published lecture number can differ from the file's number. That is expected, and citations use the published one.

### When a lecture is imported

A lecture needs both its `.srt` and its `.final.json`. Until both exist, it is marked `waiting`. If `.publish.json` arrives later, the lecture is updated with its chapters.

It is `held`, and any chunks already stored for it are deleted, when either of these is true:

- `consent.mode` is `consented`. In this mode the pipeline deliberately leaves student speech and names in the captions.
- `checks.ok` is not `true`.

Older `.final.json` files have no `consent` field. Those are accepted if `checks.ok` is `true`.

`status.final_approved` is not required, because it was still empty in both files inspected. Being in "Final (after QA)" counts as approval. This is a setting, so it can be made stricter.

### Courses

- A course is created in `tutor_courses` the first time one of its lectures is imported.
- It is linked to a platform course when the course number matches exactly and that platform course has no tutor course linked yet. Existing links are never changed. Anything ambiguous is left unlinked and reported.
- Different terms of one course stay separate.

### Removals

A lecture's chunks are deleted after it is missing from two checks in a row. Removal only happens after a complete, successful listing. If more than 20% of known lectures disappear at once, the sync deletes nothing and reports a problem, since that is more likely an access failure or a moved folder.

## Data changes

- **`tutor_sources`** (new), one row per lecture: source key, tutor course, Drive file IDs and checksums, status (`waiting`, `imported`, `held`, `failed`, `removed`), reason, attempt count, and last seen and last imported times.
- **`tutor_sync_state`** (new), a single row: lock, last start, last success, last error.

Both have row level security on and no policies, so only the server can reach them. `lesson_embeddings` does not change.

## Code changes

- Move the import logic out of `scripts/tutor-ingest.mts` into a shared module used by both the script and the route.
- Add a service-account-only Drive client for the sync, so it never depends on who is signed in.
- Add `/api/tutor/sync`.
- Add a small read-only admin page showing the last successful sync and every lecture that is waiting, held or failed. It shows a warning if nothing has succeeded for an hour.

## Failures and cost

- One bad lecture does not stop the others. It is retried on later runs, and marked `failed` after 5 attempts until its files change.
- Daily embedding spend is capped at $0.25. Embedding all of the roughly 159 known lectures is estimated at about $0.06 in total.
- Logs never include transcript text or keys.

## Scaling

Work per check grows with the number of courses, and downloads grow only with what changed. If listing becomes slow, it can be replaced by Drive's changes feed without altering the import code.

## Needed before launch

1. **Drive access:** a shared drive manager adds the service account to Renders as a Viewer. CMU may restrict outside accounts, so test this first. If it is blocked, Drive sign-in needs a different design.
2. **Production settings in Vercel:** Google service account key, OpenAI key, Supabase service role key, sync secret and Renders folder ID. Who owns the OpenAI key is still open with Phillip.
3. **Production Supabase changes:** enable `pg_cron` and `pg_net`, store the secret in Vault, and add the two tables. Each needs Spandan's go-ahead.
4. **PR #71:** it includes a migration that creates an older version of `lesson_embeddings`, which conflicts with the live table. Agree on one migration history before merging either side.
5. **Merge:** the tutor code must reach `main`, without the local auth bypass in `proxy.ts` and `lib/auth/session.ts`.

## Testing

- Unit tests for file selection, safety checks, course linking, removal rules and the 20% stop.
- A dry run against the real folder that lists what it would do and writes nothing. Review it before the first real run.
- The first real run also checks the 39 lectures already stored and removes any that should be held.
- End to end: add, change and remove a test lecture in a separate test folder, and confirm the database follows each time.

## Build order

1. Confirm Drive access with the service account.
2. Build the shared import module, safety checks and tests.
3. Build the route and tables, then do the dry run.
4. Build the admin page.
5. Turn on the timer in production.
