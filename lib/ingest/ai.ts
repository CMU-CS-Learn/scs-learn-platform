import Anthropic from "@anthropic-ai/sdk";
import { logAnthropicUsage } from "@/lib/anthropic/usage";

/** The one model every ingestion step uses. Change it here, not per call. */
export const INGEST_MODEL = "claude-opus-5-5";

export type ContentBlock =
  | { type: "document"; source: { type: "base64"; media_type: "application/pdf"; data: string } }
  | { type: "text"; text: string };

let client: Anthropic | null = null;

/**
 * One structured-output Claude call: sends `content`, constrains the reply to
 * `schema`, and returns the parsed JSON. Throws on a refusal or a reply with
 * no text, so every caller handles failure the same way (fall back or skip).
 */
export async function structuredCall<T>(options: {
  /** Tag for the anthropic_usage log line. */
  label: string;
  content: string | ContentBlock[];
  schema: Record<string, unknown>;
  maxTokens: number;
  timeoutMs: number;
}): Promise<T> {
  client ??= new Anthropic();
  const response = await client.messages.create(
    {
      model: INGEST_MODEL,
      max_tokens: options.maxTokens,
      output_config: { format: { type: "json_schema", schema: options.schema } },
      messages: [{ role: "user", content: options.content }],
    },
    { timeout: options.timeoutMs }
  );

  logAnthropicUsage(options.label, response);

  if (response.stop_reason === "refusal") {
    throw new Error(`${options.label}: Claude declined this request (${response.stop_details?.category ?? "no category"}).`);
  }
  const textBlock = response.content.find((block) => block.type === "text");
  if (!textBlock || textBlock.type !== "text") {
    throw new Error(`${options.label}: response contained no text (stop_reason: ${response.stop_reason ?? "unknown"}).`);
  }
  return JSON.parse(textBlock.text) as T;
}
