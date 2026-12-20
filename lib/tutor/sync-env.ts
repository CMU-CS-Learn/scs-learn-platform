// Wires a sync run from environment variables, for both the API route and
// the local CLI. Never returns or logs any variable's value.
//
// Alias-free on purpose: the sync CLI imports this file directly.

import { createClient } from "@supabase/supabase-js";
import { SYNC } from "./config.ts";
import { createServiceAccountDrive, listRenders, readText } from "./drive-source.ts";
import { embedTexts } from "./embeddings.ts";
import { createSupabaseSyncStore } from "./sync-store.ts";
import type { SyncDeps } from "./sync.ts";

export const SYNC_ENV = [
  "GOOGLE_SERVICE_ACCOUNT_KEY",
  "TUTOR_RENDERS_FOLDER_ID",
  "OPENAI_API_KEY",
  "NEXT_PUBLIC_SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
] as const;

export function missingSyncEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  return SYNC_ENV.filter((name) => !env[name]?.trim());
}

export function syncDepsFromEnv(env: NodeJS.ProcessEnv = process.env): SyncDeps {
  const missing = missingSyncEnv(env);
  if (missing.length) throw new Error(`missing env: ${missing.join(", ")}`);
  const drive = createServiceAccountDrive(env.GOOGLE_SERVICE_ACCOUNT_KEY!);
  const rendersId = env.TUTOR_RENDERS_FOLDER_ID!.trim();
  const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return {
    store: createSupabaseSyncStore(db, (texts) => embedTexts(texts)),
    listing: () => listRenders(drive, rendersId, { skipFolderNames: SYNC.skipFolderNames }),
    readText: (fileId) => readText(drive, fileId),
  };
}
