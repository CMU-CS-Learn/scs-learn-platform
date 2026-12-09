/**
 * Content types the public lesson-media bucket refuses. Storage serves a file
 * with the content type it was uploaded with, and SVG and XML-family types
 * (SVG, XHTML, XML, XSL) run script when their public URL is opened. HTML is
 * not listed: Storage already serves text/html as text/plain.
 *
 * The same pattern is enforced for browser uploads by the lesson_media_lesson_staff
 * policy (supabase/migrations/20261127150000_scope_lesson_media_storage.sql);
 * keep the two in step.
 */
// The subtype, not a substring: Office types contain "openxml" and are fine.
const BLOCKED_CONTENT_TYPE = /^\s*[a-z0-9.+-]+\/(xml|[a-z0-9.+-]*\+xml|svg[a-z0-9.+-]*|xslt?|xhtml)\s*(;|$)/i;

export function isBlockedContentType(contentType: string): boolean {
  return BLOCKED_CONTENT_TYPE.test(contentType);
}

export const BLOCKED_CONTENT_TYPE_MESSAGE =
  "SVG and XML files can't be uploaded, because they can run scripts when opened. Export the file as PNG or PDF instead.";
