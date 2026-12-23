import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import type { drive_v3, slides_v1 } from "googleapis";
import type JSZip from "jszip";
import { PPTX_MIME, GOOGLE_SLIDES_MIME, exportDriveFile, getSlidesClients, withDriveRetry } from "@/lib/google/drive";
import { getOAuthClients } from "@/lib/google/oauth-client";
import { cleanFilenameTitle } from "@/lib/ingest/plan";
import { mapWithConcurrencyLimit } from "@/lib/ingest/concurrency";
import { escapeHtml, extractImagesFromZipByPaths } from "@/lib/ingest/extract";
import { blocksToHtml } from "@/lib/ingest/text";
import type { ImportContext, SlideText, StagedFile } from "@/lib/ingest/types";
import type { LessonBlockPatch } from "@/lib/instructor/data/lesson-blocks";
import { isBlockedContentType } from "@/lib/storage/blocked-content-types";
import { createServiceClient } from "@/lib/supabase/service";

// Render (no AI): the instructor's file shown as-is - Google's own slide
// renderer, an embedded PDF, notes HTML, or a video link. Assets are copied
// into Supabase Storage so the course survives the folder being un-shared.
// Produces block drafts only; publish decides where they go.

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** A lesson block minus its position, plus the PDF to attach to it, if any. */
export type BlockDraft = {
  block: DistributiveOmit<LessonBlockPatch, "position">;
  pdf?: { name: string; url: string; storagePath: string | null; sizeBytes: number };
};

const BUCKET = "lesson-media";
const MAX_IMAGES_PER_FILE = 36;
const THUMBNAIL_CONCURRENCY = 4;

function slug(text: string, fallback: string): string {
  return text.replace(/[^a-zA-Z0-9.]+/g, "-").replace(/^-+|-+$/g, "") || fallback;
}

/**
 * Storage folder for a file's assets. Drive ids keep their old
 * drive-import/<id>/ folder; other sourceRefs contain ":" and "/", so they
 * get a hash.
 */
function storageFolder(sourceRef: string): string {
  if (/^[a-zA-Z0-9_-]+$/.test(sourceRef)) return `drive-import/${sourceRef}`;
  return `import/${createHash("sha256").update(sourceRef).digest("hex").slice(0, 32)}`;
}

/**
 * Copies bytes into Storage under the file's storage folder. Service role:
 * signed-in users may only write under "<lesson id>/..."
 * (supabase/migrations/20261127150000_scope_lesson_media_storage.sql), and the
 * import has already passed requireCourseInstructor.
 */
async function uploadAsset(
  sourceRef: string,
  data: Buffer,
  contentType: string,
  filename: string
): Promise<{ url: string; storagePath: string } | null> {
  // The service role skips the storage policy that blocks these.
  if (isBlockedContentType(contentType)) {
    console.warn(`render: skipped ${filename}: blocked content type ${contentType}`);
    return null;
  }

  const supabase = createServiceClient();
  const path = `${storageFolder(sourceRef)}/${slug(filename, "file")}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, data, { contentType, upsert: true });
  if (error) {
    console.error(`render: Storage upload failed for ${path}:`, error.message);
    return null;
  }
  return { url: supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl, storagePath: path };
}

/** Every slide as a PNG from Google's Slides renderer, uploaded. Null on failure. */
async function renderSlideThumbnails(
  clients: { slides: slides_v1.Slides },
  presentationId: string,
  storageFileId: string,
  title: string
): Promise<string[] | null> {
  try {
    const { data: presentation } = await withDriveRetry(`get presentation ${presentationId}`, () =>
      clients.slides.presentations.get({ presentationId, fields: "slides.objectId" })
    );
    const pageIds = (presentation.slides ?? []).map((s) => s.objectId).filter((id): id is string => Boolean(id));
    if (pageIds.length === 0) return null;

    const urls = await mapWithConcurrencyLimit(pageIds, THUMBNAIL_CONCURRENCY, async (pageObjectId) => {
      const { data: thumbnail } = await withDriveRetry(`thumbnail ${presentationId}/${pageObjectId}`, () =>
        clients.slides.presentations.pages.getThumbnail({
          presentationId,
          pageObjectId,
          "thumbnailProperties.thumbnailSize": "LARGE",
          "thumbnailProperties.mimeType": "PNG",
        })
      );
      if (!thumbnail.contentUrl) return null;
      const response = await fetch(thumbnail.contentUrl);
      if (!response.ok) return null;
      const index = pageIds.indexOf(pageObjectId) + 1;
      const uploaded = await uploadAsset(
        storageFileId,
        Buffer.from(await response.arrayBuffer()),
        "image/png",
        `${slug(title, "slides")}-slide-${String(index).padStart(3, "0")}.png`
      );
      return uploaded?.url ?? null;
    });

    const durable = urls.filter((url): url is string => Boolean(url));
    return durable.length > 0 ? durable : null;
  } catch (error) {
    console.warn(`render: thumbnails failed for ${presentationId}:`, error);
    return null;
  }
}

/**
 * A .pptx rendered through Google: uploaded to the instructor's Drive as a
 * temporary Google Slides file, rendered (thumbnails, else a PDF export), then
 * deleted. Needs the instructor's Google connection (OAuth).
 */
async function renderPptxThroughGoogle(
  ctx: ImportContext,
  staged: StagedFile,
  title: string
): Promise<BlockDraft | null> {
  const clients = await getOAuthClients();
  if (!clients) return null;

  let tempId: string | null = null;
  try {
    const bytes = await ctx.source.fetch(staged.file, "original");
    if (!bytes) return null;
    const created = await withDriveRetry(`create temp slides for ${staged.file.id}`, () =>
      clients.drive.files.create({
        requestBody: { name: `__render_tmp__${title}`, mimeType: GOOGLE_SLIDES_MIME },
        // The client .pipe()s the body, so it must be a stream, not a Buffer.
        media: { mimeType: PPTX_MIME, body: Readable.from(bytes) },
        fields: "id",
        supportsAllDrives: true,
      })
    );
    tempId = created.data.id ?? null;
    if (!tempId) return null;

    const thumbnails = await renderSlideThumbnails(clients, tempId, staged.file.id, title);
    if (thumbnails) return slidesBlock(staged, thumbnails);

    const pdf = await exportDriveFile(clients.drive, tempId, "application/pdf", undefined).catch(() => null);
    return pdf ? pdfBlock(staged, pdf) : null;
  } catch (error) {
    console.warn(`render: .pptx conversion failed for ${staged.file.id}:`, error);
    return null;
  } finally {
    if (tempId) await deleteQuietly(clients.drive, tempId);
  }
}

async function deleteQuietly(drive: drive_v3.Drive, fileId: string): Promise<void> {
  // An orphaned temp file is a minor annoyance, not a failure.
  await drive.files.delete({ fileId, supportsAllDrives: true }).catch(() => {});
}

/** Last resort for a .pptx: each slide's text and pictures as a simple HTML card. */
async function renderSlideCards(staged: StagedFile, slides: SlideText[], zip: JSZip): Promise<string> {
  const imagePaths = [...new Set(slides.flatMap((s) => s.imagePaths))];
  const images = await extractImagesFromZipByPaths(zip, imagePaths, MAX_IMAGES_PER_FILE).catch(() => []);
  const urlByPath = new Map<string, string>();
  for (const image of images) {
    const extension = image.contentType.split("/")[1] ?? "png";
    const name = `${slug(image.sourcePath.replace(/\./g, "-"), "figure")}.${extension}`;
    const uploaded = await uploadAsset(staged.file.id, image.data, image.contentType, name);
    if (uploaded) urlByPath.set(image.sourcePath, uploaded.url);
  }

  return slides
    .map((slide) => {
      const text = slide.texts.map((line) => `<p>${escapeHtml(line)}</p>`).join("\n");
      const pictures = slide.imagePaths
        .map((path) => urlByPath.get(path))
        .filter((url): url is string => Boolean(url))
        .map((url) => `<img class="slide-image" src="${escapeHtml(url)}" alt="Slide ${slide.index} image">`)
        .join("\n");
      return `<section class="slide-card" data-slide-index="${slide.index}">\n${text}\n${pictures}\n</section>`;
    })
    .join('\n<hr class="slide-divider">\n');
}

function slidesBlock(staged: StagedFile, renderedImageUrls: string[]): BlockDraft {
  return {
    block: {
      kind: "slide_file",
      title: staged.analysis.title || null,
      sourceDriveFileId: staged.file.id,
      renderMode: "slide_rendered_images",
      bodyHtml: null,
      renderedImageUrls,
    },
  };
}

async function pdfBlock(staged: StagedFile, bytes: Buffer): Promise<BlockDraft | null> {
  const name = `${cleanFilenameTitle(staged.file.name)}.pdf`;
  const uploaded = await uploadAsset(staged.file.id, bytes, "application/pdf", name);
  if (!uploaded) return null;
  return {
    block: {
      kind: "slide_file",
      title: staged.analysis.title || null,
      sourceDriveFileId: staged.file.id,
      renderMode: "pdf_embed",
      bodyHtml: null,
    },
    pdf: { name, url: uploaded.url, storagePath: uploaded.storagePath, sizeBytes: bytes.length },
  };
}

/**
 * One staged file as a lesson block draft, or null when nothing renderable
 * came out of it (the caller then leaves it out instead of showing an empty block).
 */
export async function renderFile(ctx: ImportContext, staged: StagedFile): Promise<BlockDraft | null> {
  const { file, resolved, analysis } = staged;
  const title = analysis.title || cleanFilenameTitle(file.name);

  switch (resolved.kind) {
    case "video":
      if (!resolved.videoUrl) return null;
      return { block: { kind: "video", title: analysis.title || null, sourceDriveFileId: file.id, videoUrl: resolved.videoUrl } };

    case "google_slides": {
      const clients = await getSlidesClients();
      const thumbnails = clients ? await renderSlideThumbnails(clients, file.id, file.id, title) : null;
      if (thumbnails) return slidesBlock(staged, thumbnails);
      const pdf = await ctx.source.fetch(file, "pdf");
      return pdf ? pdfBlock(staged, pdf) : null;
    }

    case "pdf":
      return pdfBlock(staged, Buffer.from(resolved.pdfBase64, "base64"));

    case "pptx": {
      const viaGoogle = await renderPptxThroughGoogle(ctx, staged, title);
      if (viaGoogle) return viaGoogle;
      const bodyHtml = await renderSlideCards(staged, resolved.slides, resolved.zip);
      if (!bodyHtml.trim()) return null;
      return {
        block: {
          kind: "slide_file",
          title: analysis.title || null,
          sourceDriveFileId: file.id,
          renderMode: "slide_card_images",
          bodyHtml,
        },
      };
    }

    case "document_text": {
      const bodyHtml = blocksToHtml(resolved.blocks);
      if (!bodyHtml) return null;
      return { block: { kind: "course_notes", title, sourceDriveFileId: file.id, bodyHtml } };
    }

    default:
      return null;
  }
}
