import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import type { LookupFunction } from "node:net";
import type { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { isPrivateAddress } from "@/lib/ingest/sources/urls";

// Fetching user-supplied URLs from the server. The connection itself goes
// through a DNS lookup that rejects private addresses, so the address that is
// checked is the address that is connected to: a course link can't reach
// internal services (the cloud metadata endpoint, a database on localhost),
// not via a redirect and not by changing its DNS answer between check and use.

const MAX_REDIRECTS = 5;
const USER_AGENT = "CS-Learn-Import/1.0 (course material importer)";

/** dns.lookup, but refusing any private address. Used for the actual connection. */
const publicOnlyLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses: LookupAddress[]) => {
    if (error) return callback(error, "", 0);
    if (addresses.length === 0 || addresses.some((a) => isPrivateAddress(a.address))) {
      return callback(new Error(`Refusing to fetch ${hostname}: it resolves to a private address`), "", 0);
    }
    if (options.all) return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, addresses);
    callback(null, addresses[0]!.address, addresses[0]!.family);
  });
};

/** Throws for URLs that are never fetched, before any network access. */
export function assertFetchableUrl(url: URL): void {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Refusing to fetch ${url.protocol} URL`);
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) {
    throw new Error(`Refusing to fetch internal host ${host}`);
  }
  // A literal IP never goes through DNS, so check it here.
  if ((/^[\d.]+$/.test(host) || host.includes(":")) && isPrivateAddress(host)) {
    throw new Error(`Refusing to fetch private address ${host}`);
  }
}

/** Whether a hostname resolves only to public addresses, for requests made by something other than safeFetch. */
export function resolvesPublicly(hostname: string): Promise<boolean> {
  if (/^[\d.]+$/.test(hostname) || hostname.includes(":")) return Promise.resolve(!isPrivateAddress(hostname));
  return new Promise((resolve) => publicOnlyLookup(hostname, { all: true }, (error) => resolve(!error)));
}

type RawResponse = { status: number; headers: http.IncomingHttpHeaders; body: Readable };

function request(url: URL, headers: Record<string, string>, timeoutMs: number): Promise<RawResponse> {
  const client = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const req = client.request(
      url,
      {
        method: "GET",
        headers: { "user-agent": USER_AGENT, "accept-encoding": "gzip, deflate, br", ...headers },
        lookup: publicOnlyLookup,
        timeout: timeoutMs,
      },
      (res) => {
        const encoding = String(res.headers["content-encoding"] ?? "").toLowerCase();
        const body =
          encoding === "gzip"
            ? res.pipe(createGunzip())
            : encoding === "deflate"
              ? res.pipe(createInflate())
              : encoding === "br"
                ? res.pipe(createBrotliDecompress())
                : res;
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body });
      }
    );
    req.on("timeout", () => req.destroy(new Error(`Timed out fetching ${url.href}`)));
    req.on("error", reject);
    req.end();
  });
}

async function readCapped(body: Readable, maxBytes: number, href: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += (chunk as Buffer).length;
    if (size > maxBytes) {
      body.destroy();
      throw new Error(`${href} is larger than ${Math.round(maxBytes / 1e6)} MB`);
    }
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

export type FetchedResource = { url: URL; contentType: string; body: Buffer; headers: http.IncomingHttpHeaders };

/**
 * GET a public URL with a size cap and timeout. Returns null on a non-2xx
 * response; throws when the URL is refused or the body is too large.
 */
export async function safeFetch(
  input: string | URL,
  options: { maxBytes: number; timeoutMs?: number; headers?: Record<string, string> }
): Promise<FetchedResource | null> {
  let url = new URL(input);
  const origin = url.origin;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    assertFetchableUrl(url);
    // Credentials never follow a redirect to another host.
    const headers = { ...options.headers };
    if (url.origin !== origin) delete headers.authorization;

    const response = await request(url, headers, options.timeoutMs ?? 30_000);
    if (response.status >= 300 && response.status < 400) {
      response.body.resume();
      const location = response.headers.location;
      if (!location) return null;
      url = new URL(location, url);
      continue;
    }
    if (response.status < 200 || response.status >= 300) {
      response.body.resume();
      return null;
    }
    if (Number(response.headers["content-length"] ?? 0) > options.maxBytes) {
      response.body.destroy();
      throw new Error(`${url.href} is larger than ${Math.round(options.maxBytes / 1e6)} MB`);
    }
    return {
      url,
      contentType: String(response.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase(),
      body: await readCapped(response.body, options.maxBytes, url.href),
      headers: response.headers,
    };
  }
  throw new Error(`Too many redirects fetching ${new URL(input).href}`);
}
