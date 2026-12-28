#!/usr/bin/env node
// Route smoke check for a running copy of the app. No dependencies, read-only (GET only).
//
//   node .claude/skills/verify/smoke.mjs [baseUrl]      default: http://localhost:3217
//
// It checks that every public page answers 200 with the right <title>, that every
// signed-in route sends a visitor to /login, that the gated API answers 401, that the
// redirects in next.config.ts fire, and that every same-site link, image and script the
// public pages point at resolves. When you add a public page or a gated route, add it
// to the lists below in the same pull request.

import http from "node:http";
import https from "node:https";

const BASE = new URL(process.argv[2] ?? "http://localhost:3217");
const IS_LOCAL = BASE.hostname === "localhost" || BASE.hostname === "127.0.0.1";

// [path, text the <title> must contain]
const PUBLIC_PAGES = [
  ["/", "CS Learn"],
  ["/courses", "Find a course"],
  ["/courses/15-110", "15-110"],
  ["/instructors/franceska-xhakaj", "Franceska Xhakaj"],
  ["/about", "About"],
  ["/support", "Support CS Learn"],
  ["/login", "Sign in"],
  ["/login?mode=signup", "Sign in"],
  ["/privacy", "Privacy"],
  ["/terms", "Terms"],
];

// Routes in proxy.ts's matcher: a signed-out visitor is sent to /login?next=<path>.
const GATED_PAGES = ["/student", "/instructor", "/instructor-access", "/account", "/dashboard", "/admin"];

// API routes in proxy.ts's matcher: a signed-out request gets 401.
const GATED_API = ["/api/autolab/sync", "/api/lti/launch/smoke-check"];

const CRAWLER = "Slackbot-LinkExpanding 1.0";
const LEARN_HOST = "learn.cs.cmu.edu";

let failures = 0;

function report(ok, label, detail) {
  if (!ok) failures += 1;
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
}

// One GET, redirects not followed. `headers` can override Host and User-Agent.
function get(path, headers = {}) {
  const url = new URL(path, BASE);
  const client = url.protocol === "https:" ? https : http;
  return new Promise((resolve) => {
    const req = client.get(url, { headers: { "user-agent": "verify-smoke", ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () =>
        resolve({ status: res.statusCode, location: res.headers.location ?? "", body: Buffer.concat(chunks).toString("utf8") })
      );
    });
    req.setTimeout(120000, () => req.destroy(new Error("timed out after 120s")));
    req.on("error", (error) => resolve({ status: 0, location: "", body: "", error: error.code || error.message }));
  });
}

function titleOf(html) {
  const match = html.match(/<title>([^<]*)<\/title>/);
  return match ? match[1] : "";
}

// Same-site href and src values in a page, without fragments, HTML entities decoded.
function sameSiteAssets(html) {
  const found = new Set();
  for (const match of html.matchAll(/\s(?:href|src)="(\/[^"]*)"/g)) {
    const path = match[1].replaceAll("&amp;", "&").split("#")[0];
    if (path && !path.startsWith("//")) found.add(path);
  }
  return found;
}

async function main() {
  const first = await get("/");
  if (first.status === 0) {
    console.error(`No server at ${BASE.origin} (${first.error}). Start the dev server first; see SKILL.md.`);
    process.exit(2);
  }
  const firstTarget = first.location ? new URL(first.location, BASE) : null;
  if (first.status >= 300 && first.status < 400 && firstTarget !== null && firstTarget.host !== BASE.host) {
    console.error(`${BASE.origin} redirects to ${firstTarget.host}, which looks like a sign-in wall (Vercel previews have one).`);
    console.error("The route check only works against a local server or the live site; see layer 3 in SKILL.md.");
    process.exit(2);
  }

  console.log(`\nPublic pages at ${BASE.origin}`);
  const assets = new Set();
  for (const [path, expected] of PUBLIC_PAGES) {
    const res = await get(path);
    const title = titleOf(res.body);
    report(res.status === 200 && title.includes(expected), `${path}`, `${res.status} "${title}"`);
    for (const asset of sameSiteAssets(res.body)) assets.add(asset);
  }

  console.log("\nSigned-out visitors are sent to the login page");
  for (const path of GATED_PAGES) {
    const res = await get(path);
    const to = res.location ? new URL(res.location, BASE) : null;
    const ok = res.status === 307 && to !== null && to.pathname === "/login" && to.searchParams.get("next") === path;
    report(ok, path, `${res.status} -> ${to ? to.pathname + to.search : "(no redirect)"}`);
  }
  for (const path of GATED_API) {
    const res = await get(path);
    report(res.status === 401, path, `${res.status}`);
  }

  console.log("\nRedirects from next.config.ts (compare each destination with the file)");
  for (const path of ["/give", "/give/youtube"]) {
    const res = await get(path);
    const ok = res.status === 307 && res.location.startsWith("https://") && !res.location.includes(BASE.host);
    report(ok, path, `${res.status} -> ${res.location}`);
  }
  const card = await get("/give", { "user-agent": CRAWLER });
  report(card.status === 200 && card.body.includes('property="og:image"'), "/give for a link-preview crawler", `${card.status}, preview card ${card.body.includes('property="og:image"') ? "present" : "missing"}`);
  if (IS_LOCAL) {
    const home = await get("/", { host: LEARN_HOST });
    report(home.status === 307 && home.location.startsWith("https://"), `/ on ${LEARN_HOST}`, `${home.status} -> ${home.location}`);
    for (const path of ["/privacy", "/terms"]) {
      const res = await get(path, { host: LEARN_HOST });
      report(res.status === 200, `${path} on ${LEARN_HOST}`, `${res.status}`);
    }
  } else {
    console.log(`skip  ${LEARN_HOST} rules (they can only be faked against a local server)`);
  }
  const missing = await get("/this-page-does-not-exist");
  report(missing.status === 404, "unknown path", `${missing.status}`);

  console.log(`\nSame-site links, images and scripts on the public pages (${assets.size})`);
  let broken = 0;
  for (const asset of [...assets].sort()) {
    const res = await get(asset);
    if (res.status === 0 || res.status >= 400) {
      broken += 1;
      report(false, asset, `${res.status}${res.error ? ` ${res.error}` : ""}`);
    }
  }
  if (broken === 0) report(true, `all ${assets.size} resolve`);

  console.log(failures === 0 ? "\nPASS" : `\nFAIL: ${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
}

main();
