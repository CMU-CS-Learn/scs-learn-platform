import { test } from "node:test";
import assert from "node:assert/strict";
import { isBlockedContentType } from "./blocked-content-types.ts";

test("blocks SVG and XML-family types, whatever the case or parameters", () => {
  for (const type of [
    "image/svg+xml",
    "IMAGE/SVG+XML",
    "image/svg+xml; charset=utf-8",
    "text/xml",
    "application/xml",
    "application/xhtml+xml",
    "text/xsl",
    "application/rss+xml",
    " image/svg+xml",
  ]) {
    assert.equal(isBlockedContentType(type), true, type);
  }
});

test("allows everything else courses upload", () => {
  for (const type of [
    "",
    "image/png",
    "image/heic",
    "image/tiff",
    "image/bmp",
    "video/mp4",
    "audio/mpeg",
    "application/pdf",
    "application/zip",
    "application/x-zip-compressed",
    "application/gzip",
    "application/x-ipynb+json",
    "text/x-java",
    "text/x-csrc",
    "text/x-python-script",
    "text/html",
    "text/javascript",
    "application/octet-stream",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ]) {
    assert.equal(isBlockedContentType(type), false, type);
  }
});
