"use client";

import { useRef, useState, useTransition, type DragEvent } from "react";
import { Download, FileCode2, FlaskConical, Loader2, Upload, X } from "lucide-react";
import type { TestRunResult } from "@/lib/instructor/data/programming";
import { getStarterFilesLink, submitProgrammingAssignment } from "@/lib/student/data/programming";
import type { ProgrammingAssignmentStatus } from "@/lib/student/types";

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / 1024 / 1024)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatPoints(points: number): string {
  return Number.isInteger(points) ? String(points) : points.toFixed(1);
}

/** Problems with the chosen files, against what the assignment asks for. */
function checkFiles(files: File[], spec: ProgrammingAssignmentStatus["submission"]): string[] {
  const problems: string[] = [];
  const names = new Set(files.map((f) => f.name));
  for (const required of spec.files.filter((f) => f.required)) {
    const name = required.path.split("/").pop()!;
    if (!names.has(name)) problems.push(`Missing ${name}.`);
  }
  if (spec.files.length === 0 && spec.acceptedExtensions.length > 0) {
    for (const file of files) {
      if (!spec.acceptedExtensions.some((ext) => file.name.toLowerCase().endsWith(ext.toLowerCase()))) {
        problems.push(`${file.name} isn't an accepted file type.`);
      }
    }
  }
  const total = files.reduce((n, f) => n + f.size, 0);
  if (total > spec.maxBytes) problems.push(`Files total ${formatBytes(total)}; the limit is ${formatBytes(spec.maxBytes)}.`);
  return problems;
}

/** One test run's result: score, each test, and the engine's output. Nothing here was saved. */
function TestRunPanel({ run, label, onClose }: { run: TestRunResult; label: string; onClose: () => void }) {
  return (
    <div className="mt-4 border border-gray-200 bg-gray-50 px-4 py-3 text-sm" role="status">
      <div className="flex items-start justify-between gap-3 mb-2">
        <p className="text-xs text-gray-500">
          {label}
          {run.ok ? ` · ${run.engine} engine` : ""} · not saved
        </p>
        <button type="button" onClick={onClose} aria-label="Close result" className="text-gray-400 hover:text-black p-0.5">
          <X size={14} />
        </button>
      </div>
      {!run.ok ? (
        <p className="text-red-600">{run.error}</p>
      ) : (
        <>
          <p className="text-lg mb-2">
            <span className="tabular-nums">{formatPoints(run.result.score)}</span>
            {run.result.maxScore != null && <span className="text-gray-500"> / {formatPoints(run.result.maxScore)}</span>}
            <span className="text-xs text-gray-500 ml-2">{run.result.status}</span>
          </p>
          <ul className="flex flex-col gap-0.5 mb-3">
            {run.result.tests.map((test) => (
              <li key={test.name} className="flex justify-between gap-4 max-w-md">
                <span className={test.maxScore != null && test.score >= test.maxScore ? "" : "text-red-700"}>{test.name}</span>
                <span className="text-gray-500 tabular-nums shrink-0">
                  {formatPoints(test.score)}
                  {test.maxScore != null ? ` / ${formatPoints(test.maxScore)}` : ""}
                </span>
              </li>
            ))}
          </ul>
          <pre className="text-xs text-gray-600 whitespace-pre-wrap border-t border-gray-200 pt-2">{run.result.output}</pre>
        </>
      )}
    </div>
  );
}

/**
 * Where a student hands in a programming assignment: starter download, what
 * to submit, and an upload box. Submit works once an instructor marks the
 * assignment ready (assignment.acceptingSubmissions); it grades and shows the
 * result but saves nothing yet. With `testRun` (the instructor preview) the
 * box can also send a test run, and Submit goes through it too.
 */
export default function ProgrammingSubmissionCard({
  assignment,
  getStarterLink = () => getStarterFilesLink(assignment.id),
  testRun,
  submit = (formData) => submitProgrammingAssignment(assignment.id, formData),
}: {
  assignment: ProgrammingAssignmentStatus;
  /** Where the Starter files button gets its link; the instructor preview passes its own. */
  getStarterLink?: () => Promise<string>;
  /** Grades the chosen files once through the grading engine without saving anything. */
  testRun?: (formData: FormData) => Promise<TestRunResult>;
  /** What Submit calls; the instructor preview routes it through testRun. */
  submit?: (formData: FormData) => Promise<TestRunResult>;
}) {
  const { submission } = assignment;
  const [files, setFiles] = useState<File[]>([]);
  const [link, setLink] = useState("");
  const [dragging, setDragging] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [isDownloading, startDownload] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);
  const [run, setRun] = useState<{ result: TestRunResult; label: string } | null>(null);
  const [isTesting, startTest] = useTransition();
  const problems = files.length > 0 ? checkFiles(files, submission) : [];
  const ready = submission.isLinkSubmission ? /^https?:\/\/\S+$/.test(link.trim()) : files.length > 0 && problems.length === 0;

  const addFiles = (incoming: FileList | null) => {
    if (!incoming) return;
    setFiles((current) => {
      const byName = new Map(current.map((f) => [f.name, f]));
      for (const file of Array.from(incoming)) byName.set(file.name, file);
      return [...byName.values()];
    });
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    addFiles(event.dataTransfer.files);
  };

  const send = (grade: (formData: FormData) => Promise<TestRunResult>, label: string) => {
    const formData = new FormData();
    if (submission.isLinkSubmission) formData.set("link", link.trim());
    else for (const file of files) formData.append("files", file);
    setRun(null);
    startTest(async () => {
      try {
        setRun({ result: await grade(formData), label });
      } catch (error) {
        setRun({ result: { ok: false, error: error instanceof Error ? error.message : "Grading failed." }, label });
      }
    });
  };

  const downloadStarter = () => {
    setDownloadError(null);
    startDownload(async () => {
      try {
        window.location.assign(await getStarterLink());
      } catch (error) {
        setDownloadError(error instanceof Error ? error.message : "Couldn't download the starter files.");
      }
    });
  };

  return (
    <section aria-labelledby={`programming-${assignment.id}`} className="border border-gray-200 p-4 bg-white">
      <div className="flex items-start justify-between gap-4 mb-4">
        <div>
          <p className="text-xs text-gray-500 mb-1">
            Programming assignment
            {assignment.points != null ? ` · ${formatPoints(assignment.points)} points` : ""}
          </p>
          <h2 id={`programming-${assignment.id}`} className="text-lg">
            {assignment.title}
          </h2>
          <p className="text-sm text-gray-500 mt-0.5">
            {[
              assignment.language ? assignment.language.charAt(0).toUpperCase() + assignment.language.slice(1) : null,
              submission.maxSubmissions != null ? `${submission.maxSubmissions} submissions allowed` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        {assignment.hasStarterFiles && (
          <button
            type="button"
            onClick={downloadStarter}
            disabled={isDownloading}
            className="shrink-0 flex items-center gap-1.5 text-sm border border-gray-300 px-3 py-1.5 text-gray-700 btn-fill-gray-50 disabled:opacity-60"
          >
            {isDownloading ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
            Starter files
          </button>
        )}
      </div>
      {downloadError && (
        <p className="text-sm text-red-600 mb-3" role="alert">
          {downloadError}
        </p>
      )}

      <div className="mb-4">
        <p className="text-xs text-gray-500 mb-1.5">What to submit</p>
        {submission.isLinkSubmission ? (
          <p className="text-sm text-gray-700">A link (for example, to your repository or deployed service).</p>
        ) : submission.files.length > 0 ? (
          <ul className="text-sm flex flex-col gap-1">
            {submission.files.map((file) => (
              <li key={file.path} className="flex items-center gap-2">
                <FileCode2 size={14} className="text-gray-400 shrink-0" />
                <code className="text-[13px]">{file.path}</code>
                {!file.required && <span className="text-xs text-gray-500">optional</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-gray-700">
            Your project files
            {submission.acceptedExtensions.length > 0 ? ` (${submission.acceptedExtensions.join(", ")})` : ""}.
          </p>
        )}
        {!submission.isLinkSubmission && <p className="text-xs text-gray-500 mt-1.5">Up to {formatBytes(submission.maxBytes)} in total.</p>}
      </div>

      {assignment.scoreCategories.length > 0 && (
        <div className="mb-4">
          <p className="text-xs text-gray-500 mb-1.5">Graded on</p>
          <ul className="text-sm flex flex-col gap-0.5">
            {assignment.scoreCategories.map((category) => (
              <li key={category.name} className="flex justify-between max-w-sm">
                <span>{category.name}</span>
                {category.maxScore != null && <span className="text-gray-500 tabular-nums">{formatPoints(category.maxScore)} pts</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {submission.isLinkSubmission ? (
        <label className="flex flex-col gap-1 mb-3">
          <span className="text-xs text-gray-500">Your link</span>
          <input
            type="url"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            placeholder="https://github.com/you/your-repo"
            className="text-sm border border-gray-200 px-3 py-2 outline-none focus:border-gray-500"
          />
        </label>
      ) : (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`border border-dashed px-4 py-5 text-center mb-3 ${dragging ? "border-gray-500 bg-gray-50" : "border-gray-300"}`}
        >
          <Upload size={20} className="mx-auto mb-2 text-gray-400" />
          <p className="text-sm text-gray-600">
            Drag your files here, or{" "}
            <button type="button" onClick={() => inputRef.current?.click()} className="underline hover:text-black">
              choose files
            </button>
          </p>
          <input
            ref={inputRef}
            type="file"
            multiple
            className="sr-only"
            aria-label="Choose files to submit"
            accept={submission.files.length === 0 && submission.acceptedExtensions.length > 0 ? submission.acceptedExtensions.join(",") : undefined}
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </div>
      )}

      {files.length > 0 && (
        <ul className="text-sm flex flex-col gap-1 mb-3">
          {files.map((file) => (
            <li key={file.name} className="flex items-center gap-2">
              <FileCode2 size={14} className="text-gray-400 shrink-0" />
              <span className="flex-1 truncate">{file.name}</span>
              <span className="text-xs text-gray-500 tabular-nums">{formatBytes(file.size)}</span>
              <button
                type="button"
                onClick={() => setFiles((current) => current.filter((f) => f !== file))}
                aria-label={`Remove ${file.name}`}
                className="text-gray-400 hover:text-black p-0.5"
              >
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {problems.length > 0 && (
        <ul className="text-xs text-amber-700 bg-amber-50 border border-amber-100 rounded px-3 py-2 mb-3 list-disc pl-6">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}

      <div className="flex items-center justify-between gap-4">
        <p className="text-xs text-gray-500">
          {testRun
            ? assignment.acceptingSubmissions
              ? "Test run and Submit both grade once and save nothing yet."
              : "Test run grades once and saves nothing. Students can't submit until this assignment is marked ready to autograde."
            : assignment.acceptingSubmissions
              ? "Your submission is graded automatically. Results aren't saved yet."
              : "Autograding isn't switched on for this course yet, so submissions can't be sent."}
        </p>
        <div className="flex shrink-0 gap-2">
          {testRun && (
            <button
              type="button"
              onClick={() => send(testRun, "Test run")}
              disabled={!ready || isTesting}
              className="flex items-center gap-1.5 text-sm border border-gray-300 px-3 py-2 text-gray-700 btn-fill-gray-50 disabled:opacity-60"
            >
              {isTesting ? <Loader2 size={14} className="animate-spin" /> : <FlaskConical size={14} />}
              {isTesting ? "Grading..." : "Test run"}
            </button>
          )}
          <button
            type="button"
            onClick={() => send(testRun ?? submit, "Submission")}
            disabled={!assignment.acceptingSubmissions || !ready || isTesting}
            className="text-sm font-bold bg-primary text-white px-4 py-2 hover:opacity-90 disabled:opacity-60"
          >
            Submit
          </button>
        </div>
      </div>
      {run && <TestRunPanel run={run.result} label={run.label} onClose={() => setRun(null)} />}
    </section>
  );
}
