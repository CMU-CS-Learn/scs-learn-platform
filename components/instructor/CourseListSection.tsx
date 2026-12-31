"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Loader2, Plus } from "lucide-react";
import CourseCard from "@/components/instructor/CourseCard";
import { createCourse, deleteCourse } from "@/lib/instructor/data/courses";
import { getDriveShareEmail, previewImport, runCourseImport, type ImportPreview } from "@/lib/instructor/data/course-import";
import { getGoogleOAuthConnectionStatus } from "@/lib/instructor/data/google-oauth";
import { getCogniterraEnvDefaults } from "@/lib/instructor/data/cogniterra";
import type { ImportResult } from "@/lib/ingest/run";
import { programmingSummary, unitCheckSummary } from "@/components/instructor/import-summary";
import CogniterraSetupFields from "@/components/instructor/CogniterraSetupFields";
import SourceLinksField, { SourceSummary, mayBeDriveImport } from "@/components/instructor/SourceLinksField";
import type { InstructorCourse } from "@/lib/instructor/mock-data";

type CreateStatus = "input" | "scanning" | "confirm" | "creating" | "importing";

function CreateCourseModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (
    code: string,
    importResult?: Pick<ImportResult, "unitIds" | "lessonIds" | "youtubePlaylistWarning" | "programming" | "unitChecks" | "transcriptWarnings">
  ) => void;
}) {
  const [sourceLinks, setSourceLinks] = useState<string[]>([""]);
  const hasLink = sourceLinks.some((l) => l.trim());
  const [playlistUrl, setPlaylistUrl] = useState("");
  const [transcriptsUrl, setTranscriptsUrl] = useState("");
  const [referenceLinks, setReferenceLinks] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState<CreateStatus>("input");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  // Suggested from the source's name, editable before creating.
  const [code, setCode] = useState("");
  const [title, setTitle] = useState("");
  const [shareEmail, setShareEmail] = useState<string | null>(null);
  const [googleConnected, setGoogleConnected] = useState<boolean | null>(null);
  const [cogniterraCourseId, setCogniterraCourseId] = useState("");
  const [cogniterraConsumerKey, setCogniterraConsumerKey] = useState("");
  const [cogniterraSharedSecret, setCogniterraSharedSecret] = useState("");
  const [, startTransition] = useTransition();

  useEffect(() => {
    void getDriveShareEmail().then(setShareEmail);
    void getGoogleOAuthConnectionStatus().then(setGoogleConnected);
    void getCogniterraEnvDefaults().then((defaults) => {
      if (defaults.cogniterraCourseId) setCogniterraCourseId(defaults.cogniterraCourseId);
      if (defaults.consumerKey) setCogniterraConsumerKey(defaults.consumerKey);
      if (defaults.sharedSecret) setCogniterraSharedSecret(defaults.sharedSecret);
    });
  }, []);

  const isPending = status === "creating" || status === "importing";

  const scanFolder = () => {
    setError("");
    startTransition(async () => {
      setStatus("scanning");
      try {
        const result = await previewImport(sourceLinks);
        setPreview(result);
        setCode(result.suggestedCode);
        setTitle(result.suggestedTitle);
        setStatus("confirm");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Couldn't read that link.");
        setStatus("input");
      }
    });
  };

  const submit = () => {
    if (!preview) return;
    setError("");
    startTransition(async () => {
      try {
        setStatus("creating");
        const result = await createCourse({ code: code.trim(), title: title.trim() });

        setStatus("importing");
        try {
          const shouldSaveCogniterra =
            cogniterraCourseId.trim() &&
            cogniterraConsumerKey.trim() &&
            cogniterraSharedSecret.trim();

          const importResult = await runCourseImport(result.code, {
            sourceLinks,
            youtubeUrl: playlistUrl,
            transcriptsUrl,
            referenceLinks: referenceLinks.split(/[\s,]+/).filter(Boolean),
            cogniterra: shouldSaveCogniterra
              ? {
                  cogniterraCourseId: cogniterraCourseId.trim(),
                  consumerKey: cogniterraConsumerKey.trim(),
                  sharedSecret: cogniterraSharedSecret.trim(),
                }
              : undefined,
          });
          onCreated(result.code, importResult);
        } catch (importErr) {
          const message =
            importErr instanceof Error ? importErr.message : "Import failed.";
          window.alert(
            `Courseware "${result.code}" was created, but the import failed: ${message}. You can retry from the courseware editor.`
          );
          onCreated(result.code);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to create courseware.");
        setStatus("confirm");
      }
    });
  };

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/40 flex items-center justify-center p-4"
      onClick={isPending ? undefined : onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-course-title"
        onClick={(e) => e.stopPropagation()}
        className="bg-white text-black rounded-md shadow-xl w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto"
      >
        <h2 id="create-course-title" className="text-lg font-bold mb-4">
          Create new courseware
        </h2>

        {status === "importing" ? (
          <div className="flex flex-col items-center gap-2 text-sm text-gray-500 py-10">
            <Loader2 size={20} className="animate-spin" />
            Importing course materials — this can take a while for larger courses...
          </div>
        ) : status === "creating" ? (
          <div className="flex flex-col items-center gap-2 text-sm text-gray-500 py-10">
            <Loader2 size={20} className="animate-spin" />
            Creating courseware...
          </div>
        ) : status === "confirm" && preview ? (
          <>
            <p className="text-sm text-gray-600 mb-4">
              Found <span className="font-bold">{preview.fileCount}</span>{" "}
              {preview.fileCount === 1 ? "file" : "files"}
              {preview.sources.length === 1 ? (
                <>
                  {" "}in <span className="font-bold">{preview.sources[0]!.title}</span>
                </>
              ) : null}
              . Check the courseware code and title, then create.
            </p>
            <SourceSummary sources={preview.sources} />
            {preview.warnings.length > 0 && (
              <ul className="text-xs text-amber-700 bg-amber-50 border border-amber-100 rounded-md px-3 py-2 mb-4 list-disc pl-6">
                {preview.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            )}
            <div className="flex flex-col gap-3 mb-4">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-bold text-gray-600">Courseware code</span>
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="e.g. 15-451"
                  className="text-sm font-mono border border-gray-200 rounded px-3 py-2 outline-none focus:border-iron-gray"
                />
                <span className="text-xs text-gray-500">
                  Letters, numbers, dots and dashes; it appears in links. For a cross-listed course, use one
                  number here.
                </span>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-bold text-gray-600">Title</span>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Algorithm Design and Analysis"
                  className="text-sm border border-gray-200 rounded px-3 py-2 outline-none focus:border-iron-gray"
                />
              </label>
            </div>
            {error && <p className="text-sm text-red-600 mb-3" role="alert">{error}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setPreview(null);
                  setStatus("input");
                  setError("");
                }}
                className="text-sm font-bold text-gray-500 px-4 py-2 btn-fill-gray-50 rounded"
              >
                <ArrowLeft size={14} className="inline mr-1" />
                Back
              </button>
              <button
                type="button"
                onClick={submit}
                disabled={preview.fileCount === 0 || !code.trim() || !title.trim()}
                className="text-sm font-bold bg-black text-white px-4 py-2 rounded btn-fill-iron-gray disabled:opacity-40"
              >
                Create & import
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm text-gray-500 mb-4">
              Paste links to where your courseware&apos;s materials live: Google Drive folders, GitHub
              repositories, course websites, or any mix. AI reads every file and builds the units, lessons
              and quizzes. You&apos;ll confirm the courseware code and title next.
            </p>

            <div className="flex flex-col gap-3 mb-4">
              <SourceLinksField links={sourceLinks} onChange={setSourceLinks} disabled={status === "scanning"} autoFocus />

              <label className="flex flex-col gap-1">
                <span className="text-xs font-bold text-gray-600">
                  YouTube playlist or channel link (optional)
                </span>
                <input
                  type="url"
                  value={playlistUrl}
                  onChange={(e) => setPlaylistUrl(e.target.value)}
                  placeholder="https://www.youtube.com/playlist?list=... or a channel/@handle link"
                  disabled={status === "scanning"}
                  className="text-sm border border-gray-200 rounded px-3 py-2 outline-none focus:border-iron-gray disabled:opacity-60"
                />
                <span className="text-xs text-gray-500">
                  If lectures live on YouTube, paste a playlist link here — or, if
                  lectures are split across one playlist per unit, paste the channel link instead
                  and AI checks all of its playlists. Either way, it matches each video to the
                  lecture topic it belongs to.
                </span>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-xs font-bold text-gray-600">
                  Lecture transcripts folder (optional)
                </span>
                <input
                  type="url"
                  value={transcriptsUrl}
                  onChange={(e) => setTranscriptsUrl(e.target.value)}
                  placeholder="https://drive.google.com/drive/folders/..."
                  disabled={status === "scanning" || !playlistUrl.trim()}
                  className="text-sm border border-gray-200 rounded px-3 py-2 outline-none focus:border-iron-gray disabled:opacity-60"
                />
                <span className="text-xs text-gray-500">
                  A Drive folder of .srt or .vtt captions for the playlist&apos;s lectures. Each lecture is
                  cut into short clips at its topic changes, with practice questions after each. Needs the
                  playlist above.
                </span>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-xs font-bold text-gray-600">Reference materials (optional)</span>
                <input
                  type="text"
                  value={referenceLinks}
                  onChange={(e) => setReferenceLinks(e.target.value)}
                  placeholder="https://.../textbook.pdf"
                  disabled={status === "scanning"}
                  className="text-sm border border-gray-200 rounded px-3 py-2 outline-none focus:border-iron-gray disabled:opacity-60"
                />
                <span className="text-xs text-gray-500">
                  A PDF link or Drive file, such as the course textbook (separate several with spaces). It isn&apos;t turned into lessons: homework that names its exercises (&ldquo;Exercise 3.4&rdquo;) gets those pages, and each unit links the chapters to read on the book&apos;s own site.
                </span>
              </label>

              <CogniterraSetupFields
                cogniterraCourseId={cogniterraCourseId}
                consumerKey={cogniterraConsumerKey}
                sharedSecret={cogniterraSharedSecret}
                onCogniterraCourseIdChange={setCogniterraCourseId}
                onConsumerKeyChange={setCogniterraConsumerKey}
                onSharedSecretChange={setCogniterraSharedSecret}
              />
            </div>

            {googleConnected === false && (
              <div className="bg-blue-50 border border-blue-100 rounded-md px-3 py-2 mb-4 flex items-center justify-between gap-3">
                <p className="text-xs text-blue-700">
                  Connect your Google account to import private folders and render PowerPoint files
                  exactly as Google Slides sees them.
                </p>
                <a
                  href={`/api/google/oauth/start?return_to=${encodeURIComponent("/instructor")}`}
                  className="shrink-0 text-xs font-bold text-black border border-black px-3 py-1.5 rounded btn-fill-gray-50"
                >
                  Connect Google Drive
                </a>
              </div>
            )}
            {googleConnected === true && (
              <p className="text-xs text-green-700 mb-4 flex items-center justify-between gap-3">
                <span>Google Drive connected — paste a link to any folder your account can see.</span>
                {/* Connected only means a refresh token is stored, not that it still works - Google
                    expires them after 7 days while the consent screen is in Testing. Without this
                    link an expired token leaves the page showing "connected" and no way to fix it. */}
                <a
                  href={`/api/google/oauth/start?return_to=${encodeURIComponent("/instructor")}`}
                  className="shrink-0 underline hover:no-underline"
                >
                  Reconnect
                </a>
              </p>
            )}
            {googleConnected === false && mayBeDriveImport(sourceLinks) && (
              <p className="text-xs text-gray-500 mb-4">
                Without connecting, share the folder as &ldquo;Anyone with the link&rdquo;
                {shareEmail && (
                  <>
                    , or keep it private by sharing it directly with{" "}
                    <span className="font-mono text-gray-500">{shareEmail}</span>
                  </>
                )}
                .
              </p>
            )}

            {error && <p className="text-sm text-red-600 mb-3" role="alert">{error}</p>}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={status === "scanning"}
                className="text-sm font-bold text-gray-500 px-4 py-2 btn-fill-gray-50 rounded disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={scanFolder}
                disabled={!hasLink || status === "scanning"}
                className="text-sm font-bold bg-black text-white px-4 py-2 rounded btn-fill-iron-gray disabled:opacity-40 inline-flex items-center gap-2"
              >
                {status === "scanning" && <Loader2 size={14} className="animate-spin" />}
                Scan
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default function CourseListSection({ courses: initialCourses }: { courses: InstructorCourse[] }) {
  const [courses, setCourses] = useState(initialCourses);
  const [showModal, setShowModal] = useState(false);
  const router = useRouter();
  const [, startTransition] = useTransition();

  const handleCreated = (
    code: string,
    importResult?: Pick<ImportResult, "unitIds" | "lessonIds" | "youtubePlaylistWarning" | "programming" | "unitChecks" | "transcriptWarnings">
  ) => {
    setShowModal(false);
    if (importResult) {
      const message = `Imported ${importResult.unitIds.length} unit${importResult.unitIds.length === 1 ? "" : "s"} and ${importResult.lessonIds.length} lesson${importResult.lessonIds.length === 1 ? "" : "s"}. Review titles and types before publishing.${
        importResult.youtubePlaylistWarning ? `\n\nYouTube playlist: ${importResult.youtubePlaylistWarning}` : ""
      }${
        importResult.transcriptWarnings?.length ? `\n\nTranscripts:\n${importResult.transcriptWarnings.map((w) => `- ${w}`).join("\n")}` : ""
      }${programmingSummary(importResult.programming)}${unitCheckSummary(importResult.unitChecks ?? [])}`;
      window.alert(message);
    }
    router.push(`/instructor/${code}/edit`);
  };

  const handleDelete = (course: InstructorCourse) => {
    const lessonCount = course.units.reduce((sum, u) => sum + u.lessons.length, 0);
    const message =
      lessonCount > 0
        ? `Delete "${course.title}" (${course.code}) and all ${lessonCount} lessons? This cannot be undone.`
        : `Delete "${course.title}" (${course.code})? This cannot be undone.`;
    if (!window.confirm(message)) return;

    setCourses((prev) => prev.filter((c) => c.code !== course.code));
    startTransition(async () => {
      await deleteCourse(course.code);
    });
  };

  return (
    <>
      <div className="flex items-center justify-between gap-4 mb-4">
        <h2 className="font-serif text-xl font-semibold">Your courseware</h2>
        <button
          type="button"
          onClick={() => setShowModal(true)}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-white btn-fill-primary-dark shrink-0"
        >
          <Plus size={16} />
          New courseware
        </button>
      </div>

      {courses.length === 0 ? (
        <button
          type="button"
          onClick={() => setShowModal(true)}
          className="w-full border-2 border-dashed border-gray-300 rounded-xl p-10 text-center hover:border-gray-400 btn-fill-white"
        >
          <Plus size={24} className="mx-auto mb-2 text-gray-500" />
          <p className="text-sm font-bold mb-1">Create your first courseware</p>
          <p className="text-xs text-gray-500">
            Paste a Google Drive folder, GitHub repository, or course website link.
          </p>
        </button>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          {courses.map((course) => (
            <CourseCard key={course.code} course={course} onDelete={handleDelete} />
          ))}
        </div>
      )}

      {showModal && (
        <CreateCourseModal onClose={() => setShowModal(false)} onCreated={handleCreated} />
      )}
    </>
  );
}
