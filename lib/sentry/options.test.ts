import assert from "node:assert/strict";
import test from "node:test";
import type { ErrorEvent } from "@sentry/nextjs";
import { scrubBreadcrumb, scrubEvent, scrubText, urlPath } from "./options.ts";

// Run with: node --experimental-strip-types --test lib/sentry/*.test.ts
//
// What Sentry receives must not identify a learner. Every value below is fake,
// and none of them may survive the scrubber.

const FAKE = ["fake.student", "Fake Student", "FAKE_COOKIE", "FAKE_TOKEN", "203.0.113.77", "fake-user-0001", "fakestudent"];
const USER_ID = "3f2b8c1e-1111-4222-8333-444455556666";

test("urlPath keeps the path and nothing else", () => {
  assert.equal(urlPath("https://example.edu/student/15-110/learn?email=fake.student@example.edu#top"), "/student/15-110/learn");
  assert.equal(urlPath("/api/lti/launch?lis_person_name_full=Fake+Student"), "/api/lti/launch");
  assert.equal(urlPath(`https://db.example.com/auth/v1/admin/users/${USER_ID}`), "/auth/v1/admin/users/[id]");
  assert.equal(urlPath("https://example.edu"), "/");
});

test("scrubText removes query strings, emails, UUIDs, home folders and embedded JSON", () => {
  assert.equal(scrubText("Key (email)=(fake.student@example.edu) already exists."), "Key (email)=([email]) already exists.");
  assert.equal(scrubText(`No row for ${USER_ID} at /rest/v1/profiles?email=eq.fake.student%40example.edu`), "No row for [id] at /rest/v1/profiles");
  assert.equal(scrubText('AGS score POST failed (400): {"name":"Fake Student"}'), "AGS score POST failed (400): {...}");
  assert.equal(scrubText("ENOENT: open '/Users/fakestudent/site/file.ts'"), "ENOENT: open '~/site/file.ts'");
  assert.equal(scrubText("Cannot read properties of undefined (reading 'id')"), "Cannot read properties of undefined (reading 'id')");
});

test("scrubBreadcrumb keeps requests and navigations, by path only", () => {
  assert.equal(scrubBreadcrumb({ category: "console", message: "fake.student@example.edu" }), null);
  assert.equal(scrubBreadcrumb({ category: "ui.click", message: 'button[aria-label="Fake Student"]' }), null);
  assert.deepEqual(
    scrubBreadcrumb({
      type: "http",
      category: "fetch",
      data: { method: "POST", url: "/api/x?user_id=fake-user-0001", status_code: 500, request_body_size: 9 },
    }),
    { type: "http", category: "fetch", level: undefined, timestamp: undefined, data: { method: "POST", status_code: 500, url: "/api/x" } },
  );
  assert.deepEqual(scrubBreadcrumb({ category: "navigation", data: { from: "/login?next=/a", to: "/a?email=fake.student@example.edu" } })?.data, {
    from: "/login",
    to: "/a",
  });
});

test("scrubEvent leaves no identity in an event", () => {
  const dirty = {
    type: undefined,
    message: "Sign-in failed for fake.student@example.edu",
    transaction: "POST /api/x?email=fake.student@example.edu",
    server_name: "fakestudent-laptop.local",
    user: { id: "fake-user-0001", email: "fake.student@example.edu", ip_address: "203.0.113.77" },
    extra: { __serialized__: { details: "Key (email)=(fake.student@example.edu) already exists." } },
    request: {
      method: "POST",
      url: "https://example.edu/api/x?email=fake.student@example.edu",
      query_string: "email=fake.student@example.edu",
      cookies: { session: "FAKE_COOKIE" },
      headers: { authorization: "Bearer FAKE_TOKEN", "x-forwarded-for": "203.0.113.77" },
      data: { name: "Fake Student" },
    },
    exception: {
      values: [
        {
          type: "Error",
          value: `No profile for ${USER_ID} (fake.student@example.edu)`,
          stacktrace: { frames: [{ filename: "/Users/fakestudent/site/node_modules/next/server.js", abs_path: "/Users/fakestudent/site" }] },
        },
      ],
    },
    breadcrumbs: [
      { category: "console", message: "Fake Student" },
      { category: "fetch", data: { url: "/api/x?email=fake.student@example.edu", method: "GET" } },
    ],
    contexts: { culture: { timezone: "America/New_York" }, nextjs: { request_path: "/api/x?email=fake.student@example.edu" } },
  } satisfies ErrorEvent;

  const sent = JSON.stringify(scrubEvent(dirty));
  for (const value of [...FAKE, USER_ID, "?", "America"]) {
    assert.ok(!sent.includes(value), `"${value}" survived: ${sent}`);
  }
  assert.deepEqual(JSON.parse(sent).request, { method: "POST", url: "/api/x" });
  assert.equal(JSON.parse(sent).exception.values[0].stacktrace.frames[0].filename, "~/site/node_modules/next/server.js");
});
