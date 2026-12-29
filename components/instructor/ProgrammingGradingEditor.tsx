"use client";

import { useEffect, useRef, useState } from "react";
import { Download, FolderUp, Loader2, Plus, Trash2, Undo2, Upload, X } from "lucide-react";
import {
  createGraderUploadSlotsForEditor,
  getGraderBundleLinkForEditor,
  listGraderFilesForEditor,
  readGraderBundleFileForEditor,
  saveGraderFilesForEditor,
  saveProgrammingSettingsForEditor,
  type GraderFileListing,
  type GraderFileRole,
  type InstructorProgrammingView,
} from "@/lib/instructor/data/programming";
import type { ResultFormat, RunSpec } from "@/lib/programming/types";
import { createClient } from "@/lib/supabase/client";

const GRADER_LABELS: Record<string, string> = {
  autolab: "Autolab grader",
  gradescope: "Gradescope autograder",
  github_classroom: "GitHub Classroom tests",
  rubric: "Rubric grader (drafts for staff review)",
  tests: "Test files only (no grader)",
  none: "No grader or tests",
};

const ROLE_LABELS: Record<GraderFileRole, string> = {
  starter: "Starter (students get it)",
  visible_test: "Test (students get it)",
  hidden: "Hidden grader / test",
  solution: "Solution (hidden)",
};

const RESULT_LABELS: Record<ResultFormat, string> = {
  test_commands: "Each command passes or fails for its points",
  test_summary: "One test run; score from its pass/fail summary",
  autolab_scores_line: "Autolab scores line",
  gradescope_results_json: "Gradescope results.json",
  rubric_report: "Rubric report (draft for staff review)",
};

const inputClass = "border border-gray-300 px-2 py-1 text-sm bg-white outline-none focus:border-primary/60";

/** Instructors' Grading tab: review notes, the stored files and their roles, and how grading runs. */
export default function ProgrammingGradingEditor({
  assignment,
  courseCode,
  lessonId,
  onChanged,
}: {
  assignment: InstructorProgrammingView;
  courseCode: string;
  lessonId: string;
  /** Reload the assignment after a save. */
  onChanged: () => void;
}) {
  return (
    <div className="px-8 py-6 flex flex-col gap-8 text-sm">
      <p className="text-xs text-gray-500">
        Only instructors see this. It is what an autograder will run; nothing runs yet.
      </p>

      <div className={`border px-4 py-3 ${assignment.status === "ready" ? "border-green-200 bg-green-50" : "border-amber-200 bg-amber-50"}`}>
        <p className="font-bold">{assignment.status === "ready" ? "Ready to autograde" : "Needs review before autograding"}</p>
        {assignment.reviewNotes.length > 0 && (
          <ul className="list-disc pl-5 mt-1.5 flex flex-col gap-1 text-gray-700">
            {assignment.reviewNotes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
      </div>

      {assignment.grader && (
        <>
          <FilesSection assignment={assignment} courseCode={courseCode} lessonId={lessonId} onChanged={onChanged} />
          <SettingsSection key={JSON.stringify(assignment.grader.runSpec)} assignment={assignment} courseCode={courseCode} lessonId={lessonId} onChanged={onChanged} />
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Files

type PendingUpload = { id: number; file: File; relativePath: string; role: GraderFileRole; unzip: boolean };
type OpenFile = { path: string; text: string | null; truncated: boolean; binary: boolean; size: number } | { path: string; error: string } | { path: string; loading: true };

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function FilesSection({
  assignment,
  courseCode,
  lessonId,
  onChanged,
}: {
  assignment: InstructorProgrammingView;
  courseCode: string;
  lessonId: string;
  onChanged: () => void;
}) {
  const grader = assignment.grader!;
  const [listing, setListing] = useState<GraderFileListing | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [roles, setRoles] = useState<Record<string, GraderFileRole>>({});
  const [deletes, setDeletes] = useState<Set<string>>(new Set());
  const [uploads, setUploads] = useState<PendingUpload[]>([]);
  const [saving, setSaving] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [openFile, setOpenFile] = useState<OpenFile | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const nextId = useRef(0);

  useEffect(() => {
    let cancelled = false;
    listGraderFilesForEditor(courseCode, lessonId)
      .then((l) => !cancelled && setListing(l))
      .catch((e) => !cancelled && setLoadError(e instanceof Error ? e.message : "Couldn't open the stored files."));
    return () => {
      cancelled = true;
    };
  }, [courseCode, lessonId]);

  useEffect(() => {
    // webkitdirectory isn't in React's input props.
    folderInput.current?.setAttribute("webkitdirectory", "");
  }, []);

  const changeCount = Object.keys(roles).length + deletes.size + uploads.length;

  const addFiles = (list: FileList | null, fromFolder: boolean) => {
    if (!list) return;
    const added = [...list].map((file) => {
      // Folder uploads keep their paths, without the chosen folder's own name.
      const relativePath = fromFolder && file.webkitRelativePath ? file.webkitRelativePath.split("/").slice(1).join("/") : file.name;
      return { id: nextId.current++, file, relativePath, role: "starter" as GraderFileRole, unzip: !fromFolder && /\.zip$/i.test(file.name) };
    });
    setUploads((prev) => [...prev, ...added]);
  };

  const discard = () => {
    setRoles({});
    setDeletes(new Set());
    setUploads([]);
    setSaveError(null);
  };

  const save = async () => {
    setSaveError(null);
    try {
      let slotted: { slotPath: string; relativePath: string; role: GraderFileRole; unzip: boolean }[] = [];
      if (uploads.length > 0) {
        setSaving(`Uploading ${uploads.length} file${uploads.length === 1 ? "" : "s"}…`);
        const slots = await createGraderUploadSlotsForEditor(courseCode, lessonId, uploads.length);
        const storage = createClient().storage.from("course-private");
        await Promise.all(
          uploads.map(async (u, i) => {
            const { error } = await storage.uploadToSignedUrl(slots[i]!.path, slots[i]!.token, u.file);
            if (error) throw new Error(`Couldn't upload ${u.relativePath}: ${error.message}`);
          })
        );
        slotted = uploads.map((u, i) => ({ slotPath: slots[i]!.path, relativePath: u.relativePath, role: u.role, unzip: u.unzip }));
      }
      setSaving("Saving…");
      const result = await saveGraderFilesForEditor(courseCode, lessonId, { uploads: slotted, deletes: [...deletes], roles });
      setListing(result);
      discard();
      onChanged();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "Couldn't save the files.");
    } finally {
      setSaving(null);
    }
  };

  const viewFile = (path: string) => {
    setOpenFile({ path, loading: true });
    readGraderBundleFileForEditor(courseCode, lessonId, path)
      .then((file) => setOpenFile({ path, ...file }))
      .catch((error) => setOpenFile({ path, error: error instanceof Error ? error.message : "Couldn't open the file." }));
  };

  const downloadAll = () =>
    getGraderBundleLinkForEditor(courseCode, lessonId)
      .then((url) => window.open(url, "_blank", "noopener"))
      .catch(() => alert("Couldn't create a download link for the stored files."));

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold">Files</h3>
          <p className="text-xs text-gray-500">
            {GRADER_LABELS[grader.format] ?? grader.format} · {listing ? listing.files.length : grader.fileCount} files stored privately
            {assignment.sourceUrl && (
              <>
                {" · "}
                <a href={assignment.sourceUrl} target="_blank" rel="noreferrer" className="underline">
                  source
                </a>
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => fileInput.current?.click()} className="inline-flex items-center gap-1.5 border border-gray-300 px-3 py-1.5 hover:bg-gray-50">
            <Upload size={14} /> Add files
          </button>
          <button type="button" onClick={() => folderInput.current?.click()} className="inline-flex items-center gap-1.5 border border-gray-300 px-3 py-1.5 hover:bg-gray-50">
            <FolderUp size={14} /> Add folder
          </button>
          <button type="button" onClick={() => void downloadAll()} className="inline-flex items-center gap-1.5 border border-gray-300 px-3 py-1.5 hover:bg-gray-50">
            <Download size={14} /> Download all
          </button>
          <input ref={fileInput} type="file" multiple hidden onChange={(e) => (addFiles(e.target.files, false), (e.target.value = ""))} />
          <input ref={folderInput} type="file" multiple hidden onChange={(e) => (addFiles(e.target.files, true), (e.target.value = ""))} />
        </div>
      </div>

      {listing && !listing.starterFromBundle && (
        <p className="text-xs text-amber-700">
          Students download the separate handout the course provided, so marking files &quot;students get it&quot; here
          doesn&apos;t change their download.
        </p>
      )}

      {loadError && <p className="text-red-600">{loadError}</p>}
      {!listing && !loadError && (
        <p className="text-gray-500 inline-flex items-center gap-2">
          <Loader2 size={13} className="animate-spin" /> Opening the stored files…
        </p>
      )}

      {listing && (
        <div className="border border-gray-200 max-h-[28rem] overflow-y-auto">
          <table className="w-full text-[13px]">
            <thead className="bg-gray-50 text-left text-xs text-gray-500 sticky top-0">
              <tr>
                <th className="px-3 py-1.5 font-medium">File</th>
                <th className="px-3 py-1.5 font-medium w-24">Size</th>
                <th className="px-3 py-1.5 font-medium w-60">Role</th>
                <th className="px-3 py-1.5 w-10" />
              </tr>
            </thead>
            <tbody>
              {listing.files.length === 0 && uploads.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-3 py-3 text-gray-500">
                    No files yet. Add the starter code, tests and grader.
                  </td>
                </tr>
              )}
              {listing.files.map((f) => {
                const removed = deletes.has(f.path);
                return (
                  <tr key={f.path} className={`border-t border-gray-100 ${removed ? "opacity-50" : ""}`}>
                    <td className="px-3 py-1">
                      <button type="button" onClick={() => viewFile(f.path)} className={`text-left hover:underline font-mono ${removed ? "line-through" : ""}`} title="View file">
                        {f.path}
                      </button>
                    </td>
                    <td className="px-3 py-1 text-gray-500">{formatBytes(f.size)}</td>
                    <td className="px-3 py-1">
                      <select
                        aria-label={`Role of ${f.path}`}
                        disabled={removed}
                        value={roles[f.path] ?? f.role}
                        onChange={(e) =>
                          setRoles((prev) => {
                            const next = { ...prev };
                            if (e.target.value === f.role) delete next[f.path];
                            else next[f.path] = e.target.value as GraderFileRole;
                            return next;
                          })
                        }
                        className={`${inputClass} w-full py-0.5`}
                      >
                        {Object.entries(ROLE_LABELS).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-1">
                      <button
                        type="button"
                        aria-label={removed ? `Keep ${f.path}` : `Delete ${f.path}`}
                        title={removed ? "Keep" : "Delete"}
                        onClick={() =>
                          setDeletes((prev) => {
                            const next = new Set(prev);
                            if (removed) next.delete(f.path);
                            else next.add(f.path);
                            return next;
                          })
                        }
                        className="text-gray-500 hover:text-red-600"
                      >
                        {removed ? <Undo2 size={14} /> : <Trash2 size={14} />}
                      </button>
                    </td>
                  </tr>
                );
              })}
              {uploads.map((u) => (
                <tr key={`new-${u.id}`} className="border-t border-gray-100 bg-green-50/60">
                  <td className="px-3 py-1">
                    <input
                      aria-label="Path in the bundle"
                      value={u.relativePath}
                      onChange={(e) => setUploads((prev) => prev.map((x) => (x.id === u.id ? { ...x, relativePath: e.target.value } : x)))}
                      className={`${inputClass} w-full py-0.5 font-mono text-[13px]`}
                    />
                    {/\.zip$/i.test(u.file.name) && (
                      <label className="mt-0.5 flex items-center gap-1.5 text-xs text-gray-600">
                        <input type="checkbox" checked={u.unzip} onChange={(e) => setUploads((prev) => prev.map((x) => (x.id === u.id ? { ...x, unzip: e.target.checked } : x)))} />
                        Unpack this zip into its files
                      </label>
                    )}
                  </td>
                  <td className="px-3 py-1 text-gray-500">{formatBytes(u.file.size)}</td>
                  <td className="px-3 py-1">
                    <select
                      aria-label={`Role of ${u.relativePath}`}
                      value={u.role}
                      onChange={(e) => setUploads((prev) => prev.map((x) => (x.id === u.id ? { ...x, role: e.target.value as GraderFileRole } : x)))}
                      className={`${inputClass} w-full py-0.5`}
                    >
                      {Object.entries(ROLE_LABELS).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-1">
                    <button type="button" aria-label={`Don't add ${u.relativePath}`} onClick={() => setUploads((prev) => prev.filter((x) => x.id !== u.id))} className="text-gray-500 hover:text-red-600">
                      <X size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {changeCount > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => void save()} disabled={saving !== null} className="bg-primary text-white px-3 py-1.5 disabled:opacity-50">
            {saving ?? `Save ${changeCount} change${changeCount === 1 ? "" : "s"}`}
          </button>
          <button type="button" onClick={discard} disabled={saving !== null} className="text-gray-600 underline">
            Discard
          </button>
          {saveError && <span className="text-red-600">{saveError}</span>}
        </div>
      )}
      <p className="text-xs text-gray-500">
        Students&apos; starter download is rebuilt from the files marked &quot;students get it&quot; when you save.
      </p>

      {openFile && <FileViewer file={openFile} onClose={() => setOpenFile(null)} />}
    </section>
  );
}

function FileViewer({ file, onClose }: { file: OpenFile; onClose: () => void }) {
  return (
    <div className="border border-gray-300">
      <div className="flex items-center justify-between gap-2 px-3 py-2 bg-gray-50 border-b border-gray-200">
        <code className="text-[13px] font-semibold truncate">{file.path}</code>
        <button type="button" onClick={onClose} aria-label="Close file" className="text-gray-500 hover:text-gray-800">
          <X size={16} />
        </button>
      </div>
      {"loading" in file ? (
        <p className="px-3 py-3 text-gray-500 inline-flex items-center gap-2">
          <Loader2 size={13} className="animate-spin" /> Loading…
        </p>
      ) : "error" in file ? (
        <p className="px-3 py-3 text-red-600">{file.error}</p>
      ) : file.binary ? (
        <p className="px-3 py-3 text-gray-500">Binary file ({file.size.toLocaleString()} bytes). Use Download all to get it.</p>
      ) : (
        <>
          <pre className="text-[13px] px-3 py-2 overflow-auto max-h-[32rem] whitespace-pre">{file.text}</pre>
          {file.truncated && <p className="px-3 py-2 text-xs text-gray-500 border-t border-gray-200">Showing the first 200 KB. Use Download all for the full file.</p>}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Settings

function SettingsSection({
  assignment,
  courseCode,
  lessonId,
  onChanged,
}: {
  assignment: InstructorProgrammingView;
  courseCode: string;
  lessonId: string;
  onChanged: () => void;
}) {
  const initial = assignment.grader!.runSpec;
  const submission = assignment.student.submission;
  const [run, setRun] = useState<RunSpec>({ ...initial, setup: [...(initial.setup ?? [])], commands: (initial.commands ?? []).map((c) => ({ ...c })) });
  const [setupText, setSetupText] = useState((initial.setup ?? []).join("\n"));
  const [extensions, setExtensions] = useState((submission.acceptedExtensions ?? []).join(", "));
  const [files, setFiles] = useState((submission.files ?? []).map((f) => f.path).join(", "));
  const [maxSubmissions, setMaxSubmissions] = useState(submission.maxSubmissions?.toString() ?? "");
  const [isLink, setIsLink] = useState(Boolean(submission.isLinkSubmission));
  const [points, setPoints] = useState(assignment.student.points?.toString() ?? "");
  const [status, setStatus] = useState(assignment.status);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  // Imported assignments without a real grader got their commands from the import's AI.
  const suggested = Boolean(assignment.sourceUrl) && (assignment.grader!.format === "tests" || assignment.grader!.format === "none");

  const touch = () => {
    setDirty(true);
    setMessage(null);
  };
  const editRun = (patch: Partial<RunSpec>) => {
    setRun((prev) => ({ ...prev, ...patch }));
    touch();
  };
  const editCommand = (i: number, patch: Partial<RunSpec["commands"][number]>) =>
    editRun({ commands: run.commands.map((c, k) => (k === i ? { ...c, ...patch } : c)) });
  const commandPoints = run.commands.reduce((sum, c) => sum + (c.points ?? 0), 0);

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const list = (text: string) => text.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
      await saveProgrammingSettingsForEditor(courseCode, lessonId, {
        runSpec: { ...run, setup: setupText.split("\n") },
        submission: {
          ...submission,
          acceptedExtensions: list(extensions),
          files: list(files).map((path) => ({ path, required: true })),
          maxSubmissions: maxSubmissions.trim() ? Number(maxSubmissions) : null,
          isLinkSubmission: isLink,
        },
        points: points.trim() ? Number(points) : null,
        status,
      });
      setDirty(false);
      setMessage({ ok: true, text: "Saved" });
      onChanged();
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : "Couldn't save the settings." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="flex flex-col gap-4">
      <h3 className="text-base font-semibold">Grading</h3>

      <div className="grid grid-cols-[10rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5">
        <label htmlFor="run-image" className="text-gray-600">
          Docker image
        </label>
        <input id="run-image" value={run.image} onChange={(e) => editRun({ image: e.target.value })} placeholder="python:3.12-slim" className={`${inputClass} font-mono text-[13px]`} />

        <label htmlFor="run-timeout" className="text-gray-600">
          Time limit (seconds)
        </label>
        <input id="run-timeout" type="number" min={1} max={3600} value={run.timeoutSeconds} onChange={(e) => editRun({ timeoutSeconds: Number(e.target.value) })} className={`${inputClass} w-32`} />

        <span className="text-gray-600">Network</span>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={run.needsNetwork} onChange={(e) => editRun({ needsNetwork: e.target.checked })} />
          Grading needs network access
        </label>

        <label htmlFor="run-workdir" className="text-gray-600">
          Working directory
        </label>
        <input id="run-workdir" value={run.workdir} onChange={(e) => editRun({ workdir: e.target.value })} className={`${inputClass} font-mono text-[13px] w-72`} />

        <label htmlFor="run-dest" className="text-gray-600">
          Student files go to
        </label>
        <input id="run-dest" value={run.submissionDestination} onChange={(e) => editRun({ submissionDestination: e.target.value })} className={`${inputClass} font-mono text-[13px] w-72`} />

        <label htmlFor="run-result" className="text-gray-600">
          Scoring
        </label>
        <select id="run-result" value={run.resultFormat} onChange={(e) => editRun({ resultFormat: e.target.value as ResultFormat })} className={inputClass}>
          {Object.entries(RESULT_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="run-setup" className="text-gray-600">
          Setup commands <span className="text-xs text-gray-400">(one per line, run once when the image is built)</span>
        </label>
        <textarea
          id="run-setup"
          rows={Math.max(2, setupText.split("\n").length)}
          value={setupText}
          onChange={(e) => {
            setSetupText(e.target.value);
            touch();
          }}
          className={`${inputClass} font-mono text-[13px]`}
          placeholder="pip install -r requirements.txt"
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <p className="text-gray-600">
          {suggested ? "Grading commands (suggested by the import, check them)" : "Grading commands"}
          <span className="text-xs text-gray-400"> · run in the working directory after the student&apos;s files are copied in</span>
        </p>
        {run.commands.length === 0 && <p className="text-gray-500">None yet.</p>}
        {run.commands.map((c, i) => (
          <div key={i} className="grid grid-cols-[10rem_minmax(0,1fr)_5rem_2rem] items-center gap-2">
            <input aria-label={`Command ${i + 1} name`} placeholder="Name" value={c.name} onChange={(e) => editCommand(i, { name: e.target.value })} className={inputClass} />
            <input aria-label={`Command ${i + 1}`} placeholder="python -m pytest tests/test_a.py" value={c.run} onChange={(e) => editCommand(i, { run: e.target.value })} className={`${inputClass} font-mono text-[13px]`} />
            <input
              aria-label={`Command ${i + 1} points`}
              type="number"
              min={0}
              placeholder="pts"
              value={c.points ?? ""}
              onChange={(e) => editCommand(i, { points: e.target.value === "" ? null : Number(e.target.value) })}
              className={inputClass}
            />
            <button type="button" aria-label={`Delete command ${i + 1}`} onClick={() => editRun({ commands: run.commands.filter((_, k) => k !== i) })} className="text-gray-500 hover:text-red-600">
              <Trash2 size={14} />
            </button>
          </div>
        ))}
        <button type="button" onClick={() => editRun({ commands: [...run.commands, { name: "", run: "", points: null }] })} className="self-start inline-flex items-center gap-1 text-gray-700 underline">
          <Plus size={13} /> Add command
        </button>
      </div>

      <h3 className="text-base font-semibold mt-2">Submission</h3>
      <div className="grid grid-cols-[10rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5">
        <label htmlFor="sub-files" className="text-gray-600">
          Files students hand in
        </label>
        <input id="sub-files" value={files} onChange={(e) => (setFiles(e.target.value), touch())} placeholder="hw3.py, utils.py (empty = any files)" className={`${inputClass} font-mono text-[13px]`} />

        <label htmlFor="sub-ext" className="text-gray-600">
          Accepted file types
        </label>
        <input id="sub-ext" value={extensions} onChange={(e) => (setExtensions(e.target.value), touch())} placeholder=".py, .txt" className={`${inputClass} font-mono text-[13px]`} />

        <label htmlFor="sub-max" className="text-gray-600">
          Max submissions
        </label>
        <input id="sub-max" type="number" min={1} value={maxSubmissions} onChange={(e) => (setMaxSubmissions(e.target.value), touch())} placeholder="Unlimited" className={`${inputClass} w-32`} />

        <label htmlFor="sub-points" className="text-gray-600">
          Points
        </label>
        <div className="flex items-center gap-3">
          <input id="sub-points" type="number" min={0} value={points} onChange={(e) => (setPoints(e.target.value), touch())} className={`${inputClass} w-32`} />
          {commandPoints > 0 && <span className="text-xs text-gray-500">Commands add up to {commandPoints}</span>}
        </div>

        <span className="text-gray-600">Link submission</span>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={isLink} onChange={(e) => (setIsLink(e.target.checked), touch())} />
          Students submit a link (a repository or deployed app), not files
        </label>

        <label htmlFor="status" className="text-gray-600">
          Status
        </label>
        <select id="status" value={status} onChange={(e) => (setStatus(e.target.value as typeof status), touch())} className={`${inputClass} w-56`}>
          <option value="needs_review">Needs review</option>
          <option value="ready">Ready to autograde</option>
        </select>
      </div>

      <div className="flex items-center gap-3">
        <button type="button" onClick={() => void save()} disabled={!dirty || saving} className="bg-primary text-white px-3 py-1.5 disabled:opacity-40">
          {saving ? "Saving…" : "Save grading settings"}
        </button>
        {message && <span className={message.ok ? "text-green-700" : "text-red-600"}>{message.text}</span>}
      </div>
    </section>
  );
}
