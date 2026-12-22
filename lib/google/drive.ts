import { google, type drive_v3, type slides_v1 } from "googleapis";
import { getOAuthClients, getOAuthDriveClient } from "@/lib/google/oauth-client";

// Google Drive / Slides API plumbing: clients, folder links, retries, error
// messages and raw downloads. Nothing here knows about courses or imports.

const DRIVE_READONLY_SCOPE = "https://www.googleapis.com/auth/drive.readonly";
const PRESENTATIONS_READONLY_SCOPE = "https://www.googleapis.com/auth/presentations.readonly";

export const GOOGLE_DOC_MIME = "application/vnd.google-apps.document";
export const GOOGLE_SLIDES_MIME = "application/vnd.google-apps.presentation";
export const GOOGLE_FORM_MIME = "application/vnd.google-apps.form";
export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

function parseServiceAccountKey(): Record<string, unknown> | null {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_KEY;
  return raw ? JSON.parse(raw) : null;
}

/**
 * Three auth modes, in priority order:
 *  - Google OAuth (instructor-connected): reads whatever the instructor's own
 *    account can see, no sharing step.
 *  - Service account: folders shared with its email, or "Anyone with the link".
 *  - Plain API key: only "Anyone with the link" folders.
 */
export async function getDriveClient(): Promise<drive_v3.Drive> {
  const oauthDrive = await getOAuthDriveClient();
  if (oauthDrive) return oauthDrive;

  const credentials = parseServiceAccountKey();
  if (credentials) {
    const auth = new google.auth.GoogleAuth({ credentials, scopes: [DRIVE_READONLY_SCOPE] });
    return google.drive({ version: "v3", auth });
  }
  const apiKey = process.env.GOOGLE_API_KEY;
  if (!apiKey) throw new Error("Missing required env var: GOOGLE_API_KEY");
  return google.drive({ version: "v3", auth: apiKey });
}

/**
 * Slides API client for pixel-accurate thumbnail rendering. Null with only a
 * plain API key: Slides thumbnails require an identity.
 */
export async function getSlidesClients(): Promise<{ drive: drive_v3.Drive; slides: slides_v1.Slides } | null> {
  const oauth = await getOAuthClients();
  if (oauth) return oauth;

  const credentials = parseServiceAccountKey();
  if (!credentials) return null;
  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: [DRIVE_READONLY_SCOPE, PRESENTATIONS_READONLY_SCOPE],
  });
  return { drive: google.drive({ version: "v3", auth }), slides: google.slides({ version: "v1", auth }) };
}

/** Email instructors should share a folder with for private access, if a service account is configured. */
export function getServiceAccountEmail(): string | null {
  const email = parseServiceAccountKey()?.client_email;
  return typeof email === "string" ? email : null;
}

export type DriveFolderRef = { folderId: string; resourceKey?: string };

/**
 * Accepts a Drive folder URL (any sharing vintage) or a bare folder id. Older
 * share links carry a "resourcekey=" param that Drive requires as a request
 * header; without it, listing that folder silently returns nothing.
 */
export function parseDriveFolderUrl(input: string): DriveFolderRef {
  const trimmed = input.trim();
  const folderId =
    trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/)?.[1] ??
    trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/)?.[1] ??
    (/^[a-zA-Z0-9_-]+$/.test(trimmed) ? trimmed : null);
  if (!folderId) throw new Error("That doesn't look like a Google Drive folder link");

  const resourceKey = trimmed.match(/[?&]resourcekey=([^&]+)/i)?.[1];
  return { folderId, resourceKey: resourceKey ? decodeURIComponent(resourceKey) : undefined };
}

/** The `${folderId}/${resourceKey}` header value old share links need, or undefined. */
export function resourceKeyHeaderFor(ref: DriveFolderRef): string | undefined {
  return ref.resourceKey ? `${ref.folderId}/${ref.resourceKey}` : undefined;
}

export function driveRequestOptions(resourceKeyHeader: string | undefined): {
  headers?: Record<string, string>;
} {
  return resourceKeyHeader ? { headers: { "X-Goog-Drive-Resource-Keys": resourceKeyHeader } } : {};
}

const RETRYABLE_CODES = new Set([403, 429, 500, 503]);

/**
 * Retries a Drive API call up to twice with backoff. A 403/429 from Drive's
 * per-user rate limit is transient, but callers treat any thrown error as
 * "this file is unreadable" and drop the file.
 */
export async function withDriveRetry<T>(label: string, fn: () => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      const code = (error as { code?: number })?.code;
      if (!RETRYABLE_CODES.has(code ?? 0) || attempt === 2) break;
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
    }
  }
  console.warn(`Drive API call failed (${label}):`, lastError);
  throw lastError;
}

/**
 * Google reports a failed call in three shapes: a numeric `code`, a Gaxios
 * `response.status`, or a string `code` like "invalid_grant" with no status.
 */
function statusOf(error: unknown): number | undefined {
  const candidate = error as { code?: unknown; status?: unknown; response?: { status?: unknown } };
  for (const value of [candidate?.code, candidate?.status, candidate?.response?.status]) {
    if (typeof value === "number") return value;
    if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  }
  return undefined;
}

/** Instructor-facing message for a failed Drive call. Logs the real cause. */
export function driveErrorMessage(error: unknown): string {
  const status = statusOf(error);
  const code = (error as { code?: unknown })?.code;
  const detail = error instanceof Error ? error.message : String(error);
  console.error(`Drive request failed (status=${status ?? "none"}, code=${String(code)}): ${detail}`);

  if (code === "invalid_grant" || detail.includes("invalid_grant")) {
    return "Your Google connection has expired - click \"Connect Google Drive\" again to refresh it, then retry.";
  }
  if (status === 401) {
    return "Google rejected the credentials for that request - reconnect Google and try again.";
  }
  if (status === 404 || status === 403) {
    return "Couldn't open that folder - make sure it's shared as \"Anyone with the link\" and try again.";
  }
  return "Couldn't reach Google Drive for that link.";
}

/** Downloads a file's raw bytes (alt=media). */
export async function downloadDriveFile(
  drive: drive_v3.Drive,
  fileId: string,
  resourceKeyHeader: string | undefined
): Promise<Buffer> {
  const { data } = await withDriveRetry(`get ${fileId}`, () =>
    drive.files.get(
      { fileId, alt: "media", supportsAllDrives: true },
      { ...driveRequestOptions(resourceKeyHeader), responseType: "arraybuffer" }
    )
  );
  return Buffer.from(data as ArrayBuffer);
}

/** Exports a Google-native file to another format (PDF, OOXML, text). */
export async function exportDriveFile(
  drive: drive_v3.Drive,
  fileId: string,
  mimeType: string,
  resourceKeyHeader: string | undefined
): Promise<Buffer> {
  const { data } = await withDriveRetry(`export ${mimeType} ${fileId}`, () =>
    drive.files.export(
      { fileId, mimeType },
      { ...driveRequestOptions(resourceKeyHeader), responseType: "arraybuffer" }
    )
  );
  return Buffer.from(data as ArrayBuffer);
}

const PDF_EXPORTABLE_MIME_TYPES = new Set([
  GOOGLE_DOC_MIME,
  GOOGLE_SLIDES_MIME,
  "application/vnd.google-apps.spreadsheet",
]);

const OOXML_EXPORT_MIME_TYPES: Record<string, string> = {
  [GOOGLE_DOC_MIME]: DOCX_MIME,
  [GOOGLE_SLIDES_MIME]: PPTX_MIME,
  "application/vnd.google-apps.spreadsheet": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

const ALREADY_OOXML_MIME_TYPES = new Set(Object.values(OOXML_EXPORT_MIME_TYPES));

/**
 * A Drive file in the requested format: downloaded when it already is one,
 * exported when it's a Google-native file that converts. Null when it can't
 * be had in that format, or on failure.
 */
export async function fetchDriveFileAs(
  drive: drive_v3.Drive,
  file: { id: string; mimeType: string },
  format: "original" | "pdf" | "ooxml" | "text",
  resourceKeyHeader?: string
): Promise<Buffer | null> {
  const isNative = file.mimeType.startsWith("application/vnd.google-apps.");
  try {
    switch (format) {
      case "original":
        return isNative ? null : await downloadDriveFile(drive, file.id, resourceKeyHeader);
      case "pdf":
        if (file.mimeType === "application/pdf") return await downloadDriveFile(drive, file.id, resourceKeyHeader);
        return PDF_EXPORTABLE_MIME_TYPES.has(file.mimeType)
          ? await exportDriveFile(drive, file.id, "application/pdf", resourceKeyHeader)
          : null;
      case "ooxml": {
        if (ALREADY_OOXML_MIME_TYPES.has(file.mimeType)) return await downloadDriveFile(drive, file.id, resourceKeyHeader);
        const exportMimeType = OOXML_EXPORT_MIME_TYPES[file.mimeType];
        return exportMimeType ? await exportDriveFile(drive, file.id, exportMimeType, resourceKeyHeader) : null;
      }
      case "text":
        return file.mimeType === GOOGLE_DOC_MIME
          ? await exportDriveFile(drive, file.id, "text/plain", resourceKeyHeader)
          : null;
    }
  } catch {
    return null;
  }
}
