// Runs one Drive transcript sync from this machine, the same code the
// /api/tutor/sync route runs on Vercel. Prints the run report.
//
//   npm run tutor:sync -- --dry-run   # list and plan; writes nothing, embeds nothing
//   npm run tutor:sync                # real run (writes to Supabase, embeds with OpenAI)
//
// Needs GOOGLE_SERVICE_ACCOUNT_KEY, TUTOR_RENDERS_FOLDER_ID, OPENAI_API_KEY,
// NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from .env.local.

import { runSync } from "../lib/tutor/sync.ts";
import { missingSyncEnv, syncDepsFromEnv } from "../lib/tutor/sync-env.ts";

const dryRun = process.argv.includes("--dry-run");
const missing = missingSyncEnv();
if (missing.length) {
  console.error(`Missing in .env.local: ${missing.join(", ")}`);
  process.exit(1);
}
const report = await runSync(syncDepsFromEnv(), { dryRun });
console.log(JSON.stringify(report, null, 2));
if (report.status === "error") process.exit(1);
