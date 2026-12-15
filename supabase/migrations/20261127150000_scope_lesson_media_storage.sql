-- lesson-media: scope Storage API writes to the lesson's course staff, and
-- limit what the bucket accepts.
--
-- The baseline lets any signed-in instructor upload, overwrite, delete or list
-- any object in the bucket, including another course's files. Browser uploads
-- (lib/instructor/upload.ts) always write under "<lesson id>/...", so a
-- signed-in user may now only touch objects under a lesson they can edit.
-- Everything else (drive-import/..., course-bundles/...) is written by the
-- server with the service role, which bypasses these policies.
--
-- Public object URLs are unaffected: the bucket stays public.

-- The lesson id an object path starts with, or null for any other path.
create or replace function private.lesson_media_lesson_id(p_name text) returns uuid
language sql immutable set search_path = '' as $$
  select case
    when split_part(p_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then split_part(p_name, '/', 1)::uuid
  end
$$;

revoke all on function private.lesson_media_lesson_id(text) from public;
grant execute on function private.lesson_media_lesson_id(text) to authenticated;

-- Content types a browser runs script from when the public URL is opened:
-- SVG and the XML family (XML, XHTML, XSL, any +xml). Storage serves an object
-- with the content type it was uploaded with, so that is what is checked, not
-- the file name. HTML is allowed: Storage already serves text/html as
-- text/plain. Matches the subtype, since Office types contain "openxml".
-- Keep in step with lib/storage/blocked-content-types.ts, which applies the
-- same rule to server-side (service role) uploads.
create or replace function private.is_blocked_content_type(p_content_type text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_content_type, '')
    ~* '^\s*[a-z0-9.+-]+/(xml|[a-z0-9.+-]*\+xml|svg[a-z0-9.+-]*|xslt?|xhtml)\s*(;|$)'
$$;

revoke all on function private.is_blocked_content_type(text) from public;
grant execute on function private.is_blocked_content_type(text) to authenticated;

drop policy if exists lesson_media_instructors on storage.objects;
drop policy if exists lesson_media_lesson_staff on storage.objects;
create policy lesson_media_lesson_staff on storage.objects for all to authenticated
  using (bucket_id = 'lesson-media'
         and private.can_edit_lesson(private.lesson_media_lesson_id(name)))
  with check (bucket_id = 'lesson-media'
              and private.can_edit_lesson(private.lesson_media_lesson_id(name))
              and not private.is_blocked_content_type(metadata->>'mimetype'));

-- No bucket-level type list or size limit: any other type is allowed (courses
-- upload code, notebooks, data and archives in every format), and uploads use
-- the project-wide file size limit, so there is one place to change it.
update storage.buckets
set file_size_limit = null,
    allowed_mime_types = null
where id = 'lesson-media';
