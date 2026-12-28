import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectSourceKind, driveFolderIdFromUrl, githubBlobRef, googleFileRef, normalizeSourceLinks, isPrivateAddress, mimeTypeForPath, parseGithubUrl } from "./urls.ts";

describe("detectSourceKind", () => {
  it("routes Drive, GitHub and everything else", () => {
    assert.equal(detectSourceKind("https://drive.google.com/drive/folders/abc123"), "drive");
    assert.equal(detectSourceKind("1AbC_d-Ef"), "drive");
    assert.equal(detectSourceKind("https://github.com/cmu/15-451"), "github");
    assert.equal(detectSourceKind("https://www.cs.cmu.edu/~15451/"), "web");
  });

  it("rejects non-links and non-http schemes", () => {
    assert.throws(() => detectSourceKind("not a link"));
    assert.throws(() => detectSourceKind("file:///etc/passwd"));
  });
});

describe("parseGithubUrl", () => {
  it("reads owner, repo, ref and folder", () => {
    assert.deepEqual(parseGithubUrl("https://github.com/cmu/algos.git"), { owner: "cmu", repo: "algos", ref: null, path: "" });
    assert.deepEqual(parseGithubUrl("https://github.com/cmu/algos/tree/f24/lectures/week%201"), {
      owner: "cmu",
      repo: "algos",
      ref: "f24",
      path: "lectures/week 1",
    });
  });

  it("rejects links that aren't a repository", () => {
    assert.throws(() => parseGithubUrl("https://github.com/cmu"));
    assert.throws(() => parseGithubUrl("https://github.com/cmu/algos/issues/3"));
  });
});

describe("mimeTypeForPath", () => {
  it("knows documents and ignores code", () => {
    assert.equal(mimeTypeForPath("lec/Lecture 3.PDF"), "application/pdf");
    assert.equal(mimeTypeForPath("hw1.ipynb"), "application/x-ipynb+json");
    assert.equal(mimeTypeForPath("solver.py"), null);
    assert.equal(mimeTypeForPath("Makefile"), null);
  });
});

describe("googleFileRef", () => {
  it("reads Drive ids from Docs, Slides and Drive file links", () => {
    assert.deepEqual(googleFileRef(new URL("https://docs.google.com/presentation/d/AbC123/edit#slide=id.p")), {
      fileId: "AbC123",
      nativeMime: "application/vnd.google-apps.presentation",
    });
    assert.equal(googleFileRef(new URL("https://docs.google.com/document/d/X9/view"))?.nativeMime, "application/vnd.google-apps.document");
    assert.deepEqual(googleFileRef(new URL("https://drive.google.com/file/d/F1/view?usp=sharing")), { fileId: "F1", nativeMime: null });
    assert.deepEqual(googleFileRef(new URL("https://drive.google.com/open?id=F2")), { fileId: "F2", nativeMime: null });
    assert.equal(googleFileRef(new URL("https://docs.google.com/spreadsheets/d/X9")), null);
  });

  it("reads folder ids from Drive folder links", () => {
    assert.equal(driveFolderIdFromUrl(new URL("https://drive.google.com/drive/u/0/folders/FOLD_1?usp=sharing")), "FOLD_1");
    assert.equal(driveFolderIdFromUrl(new URL("https://drive.google.com/file/d/F1/view")), null);
  });
});

describe("githubBlobRef", () => {
  it("maps a GitHub file page to its raw file and GitHub-import id", () => {
    assert.deepEqual(githubBlobRef(new URL("https://github.com/mlip-cmu/f2026/blob/main/labs/lab%2001.md")), {
      sourceRef: "github:mlip-cmu/f2026:labs/lab 01.md",
      rawUrl: "https://raw.githubusercontent.com/mlip-cmu/f2026/main/labs/lab%2001.md",
      path: "labs/lab 01.md",
    });
    assert.equal(githubBlobRef(new URL("https://github.com/mlip-cmu/f2026/tree/main/labs")), null);
    assert.equal(githubBlobRef(new URL("https://github.com/mlip-cmu/f2026")), null);
  });
});

describe("isPrivateAddress", () => {
  it("blocks loopback, private, link-local and metadata addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"]) {
      assert.equal(isPrivateAddress(ip), true, ip);
    }
  });

  it("allows public addresses", () => {
    for (const ip of ["128.2.42.10", "8.8.8.8", "172.32.0.1", "2607:f8b0:4004::200e"]) {
      assert.equal(isPrivateAddress(ip), false, ip);
    }
  });
});

describe("normalizeSourceLinks", () => {
  it("trims and drops blanks and repeats", () => {
    assert.deepEqual(normalizeSourceLinks([" https://github.com/a/b", "", "https://drive.google.com/drive/folders/x", "https://github.com/a/b "]), [
      "https://github.com/a/b",
      "https://drive.google.com/drive/folders/x",
    ]);
    assert.throws(() => normalizeSourceLinks(["  ", ""]));
    assert.throws(() => normalizeSourceLinks(["a", "b", "c", "d", "e", "f"]));
  });
});
