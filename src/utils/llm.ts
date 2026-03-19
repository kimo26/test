import Anthropic from "@anthropic-ai/sdk";
import { logger } from "./logger.js";

let _client: Anthropic | null = null;

function getClient(): Anthropic {
  if (!_client) {
    _client = new Anthropic();
  }
  return _client;
}

export interface LLMOptions {
  model?: string;
  maxTokens?: number;
  temperature?: number;
  system?: string;
}

/**
 * Call the LLM with a prompt and return the text response.
 */
export async function llmComplete(
  prompt: string,
  options: LLMOptions = {}
): Promise<string> {
  const {
    model = "claude-sonnet-4-6",
    maxTokens = 2048,
    temperature = 0.7,
    system,
  } = options;

  const client = getClient();

  logger.debug(`LLM request: model=${model}, prompt length=${prompt.length}`);

  const response = await client.messages.create({
    model,
    max_tokens: maxTokens,
    temperature,
    system: system ?? undefined,
    messages: [{ role: "user", content: prompt }],
  });

  const text = response.content
    .filter((block) => block.type === "text")
    .map((block) => {
      if (block.type === "text") return block.text;
      return "";
    })
    .join("");

  logger.debug(`LLM response: ${text.length} chars`);
  return text;
}

/**
 * Call LLM and parse JSON response.
 */
export async function llmJson<T>(
  prompt: string,
  options: LLMOptions = {}
): Promise<T> {
  const text = await llmComplete(prompt, {
    ...options,
    temperature: options.temperature ?? 0.3,
  });

  // Extract JSON from response (handle markdown code blocks)
  const jsonMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/) ?? [
    null,
    text,
  ];
  const jsonStr = jsonMatch[1]!.trim();

  try {
    return JSON.parse(jsonStr) as T;
  } catch (e) {
    logger.error(`Failed to parse LLM JSON response: ${jsonStr.slice(0, 200)}`);
    throw new Error(`LLM returned invalid JSON: ${(e as Error).message}`);
  }
}
