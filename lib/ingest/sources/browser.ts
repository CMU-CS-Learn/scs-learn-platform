import { assertFetchableUrl, resolvesPublicly } from "@/lib/ingest/sources/http";

// Renders JavaScript-built pages (React/Vue course sites, some Notion and
// Google Sites exports) with a headless Chrome, over the Chrome DevTools
// Protocol. Needs a browser to connect to: set BROWSER_WS_ENDPOINT to a
// Browserless-style endpoint (wss://...?token=...) or a local Chrome started
// with --remote-debugging-port. Without it, such pages are reported, not read.
//
// Every request the page makes is checked, so a page's own scripts can't
// reach internal addresses from the browser either.

const RENDER_TIMEOUT_MS = 30_000;
/** Extra wait after the load event for client-side rendering to finish. */
const SETTLE_MS = 1500;

export function browserRenderingAvailable(): boolean {
  return Boolean(process.env.BROWSER_WS_ENDPOINT?.trim());
}

type CdpMessage = { id?: number; method?: string; params?: Record<string, unknown>; result?: Record<string, unknown>; error?: { message: string }; sessionId?: string };

/** The page's HTML after its scripts ran, or null if it couldn't be rendered. */
export async function renderPageHtml(pageUrl: string): Promise<string | null> {
  const endpoint = process.env.BROWSER_WS_ENDPOINT?.trim();
  if (!endpoint) return null;
  assertFetchableUrl(new URL(pageUrl));

  const socket = new WebSocket(endpoint);
  let nextId = 1;
  const pending = new Map<number, { resolve: (r: Record<string, unknown>) => void; reject: (e: Error) => void }>();
  const listeners: ((message: CdpMessage) => void)[] = [];

  const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });

  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data)) as CdpMessage;
    if (message.id !== undefined) {
      const waiter = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) waiter?.reject(new Error(message.error.message));
      else waiter?.resolve(message.result ?? {});
      return;
    }
    for (const listener of listeners) listener(message);
  });

  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error(`Rendering ${pageUrl} timed out`)), RENDER_TIMEOUT_MS)
  );

  const run = async (): Promise<string> => {
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener("error", () => reject(new Error("Couldn't connect to BROWSER_WS_ENDPOINT")), { once: true });
    });

    const { targetId } = (await send("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    const { sessionId } = (await send("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string };
    try {
      // Vet every request the page makes; block anything that resolves privately.
      listeners.push((message) => {
        if (message.sessionId !== sessionId || message.method !== "Fetch.requestPaused") return;
        const { requestId, request } = message.params as { requestId: string; request: { url: string } };
        void (async () => {
          let allowed = false;
          try {
            const url = new URL(request.url);
            assertFetchableUrl(url);
            allowed = await resolvesPublicly(url.hostname.replace(/^\[|\]$/g, ""));
          } catch {
            allowed = false;
          }
          await send(allowed ? "Fetch.continueRequest" : "Fetch.failRequest", allowed ? { requestId } : { requestId, errorReason: "BlockedByClient" }, sessionId).catch(() => {});
        })();
      });
      await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }, sessionId);
      await send("Page.enable", {}, sessionId);

      const loaded = new Promise<void>((resolve) =>
        listeners.push((m) => m.sessionId === sessionId && m.method === "Page.loadEventFired" && resolve())
      );
      await send("Page.navigate", { url: pageUrl }, sessionId);
      await loaded;
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));

      const { result } = (await send(
        "Runtime.evaluate",
        { expression: "document.documentElement.outerHTML", returnByValue: true },
        sessionId
      )) as { result: { value?: string } };
      return result.value ?? "";
    } finally {
      await send("Target.closeTarget", { targetId }).catch(() => {});
    }
  };

  try {
    return await Promise.race([run(), timeout]);
  } catch (error) {
    console.warn(`browser: couldn't render ${pageUrl}:`, error instanceof Error ? error.message : error);
    return null;
  } finally {
    socket.close();
  }
}
