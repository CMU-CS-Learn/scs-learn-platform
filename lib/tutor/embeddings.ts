// OpenAI embeddings over plain fetch (the project has no OpenAI SDK, and one
// endpoint does not justify adding one). Server-only: needs OPENAI_API_KEY.
//
// Alias-free on purpose: the ingestion script imports this file directly.

import { EMBEDDING } from "./config.ts";

export class EmbeddingError extends Error {
  status: number | null;
  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = "EmbeddingError";
    this.status = status;
  }
}

export type EmbedResult = { vectors: number[][]; tokens: number };

const RETRYABLE = new Set([408, 409, 429, 500, 502, 503, 504]);

/** Embeds up to a few hundred texts in one call, retrying rate limits and server errors. */
export async function embedTexts(
  texts: string[],
  opts: { apiKey?: string; maxRetries?: number; timeoutMs?: number } = {},
): Promise<EmbedResult> {
  if (texts.length === 0) return { vectors: [], tokens: 0 };
  const apiKey = opts.apiKey ?? process.env.OPENAI_API_KEY;
  if (!apiKey) throw new EmbeddingError("OPENAI_API_KEY is not set");
  const maxRetries = opts.maxRetries ?? 5;

  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch("https://api.openai.com/v1/embeddings", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: EMBEDDING.model, input: texts }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000),
      });
    } catch (err) {
      if (attempt < maxRetries) {
        await sleep(backoff(attempt));
        continue;
      }
      throw new EmbeddingError(`Embedding request failed: ${(err as Error).message}`);
    }

    if (res.ok) {
      const body = (await res.json()) as {
        data: { index: number; embedding: number[] }[];
        usage: { total_tokens: number };
      };
      const vectors = [...body.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
      if (vectors.length !== texts.length) {
        throw new EmbeddingError(`Expected ${texts.length} embeddings, got ${vectors.length}`);
      }
      return { vectors, tokens: body.usage?.total_tokens ?? 0 };
    }

    if (RETRYABLE.has(res.status) && attempt < maxRetries) {
      const retryAfter = Number(res.headers.get("retry-after"));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : backoff(attempt));
      continue;
    }
    // Never echo the request (it carries the key); the error body is safe.
    const detail = (await res.text()).slice(0, 300);
    throw new EmbeddingError(`OpenAI embeddings error ${res.status}: ${detail}`, res.status);
  }
}

export async function embedOne(text: string, opts?: Parameters<typeof embedTexts>[1]) {
  const { vectors, tokens } = await embedTexts([text], opts);
  return { vector: vectors[0], tokens };
}

/** pgvector text form, accepted by PostgREST for vector / halfvec columns and arguments. */
export function toVectorLiteral(v: number[]): string {
  return `[${v.join(",")}]`;
}

/** Rough token estimate for budgeting before any call (English averages ~1.3 tokens a word). */
export function estimateTokens(text: string): number {
  const words = text.split(/\s+/).filter(Boolean).length;
  return Math.ceil(words * 1.4) + 8;
}

function backoff(attempt: number) {
  return Math.min(30_000, 1000 * 2 ** attempt) + Math.floor(Math.random() * 250);
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}
