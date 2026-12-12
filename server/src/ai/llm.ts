import { env } from '../config/env.js';
import type { Usage } from './types.js';

/** Thin JSON-mode chat client. Two real providers cover Gemini and every OpenAI-compatible API. */
export interface LlmClient {
  provider: string;
  model: string;
  completeJson(system: string, user: string, temperature?: number): Promise<{ text: string; usage?: Usage }>;
}

export class LlmError extends Error {
  constructor(
    message: string,
    public retryable: boolean,
  ) {
    super(message);
  }
}

async function postJson(url: string, body: unknown, headers: Record<string, string>) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), env.AI_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      const retryable = res.status === 429 || res.status >= 500;
      throw new LlmError(`AI provider HTTP ${res.status}: ${text.slice(0, 300)}`, retryable);
    }
    return JSON.parse(text);
  } catch (err) {
    if (err instanceof LlmError) throw err;
    if ((err as Error).name === 'AbortError') throw new LlmError('AI provider timed out', true);
    throw new LlmError(`AI provider request failed: ${(err as Error).message}`, true);
  } finally {
    clearTimeout(timer);
  }
}

export class GeminiClient implements LlmClient {
  provider = 'gemini';
  /** If the configured model id is retired (404), fall back to these — model names change often. */
  private candidates: string[];
  constructor(
    private apiKey: string,
    public model: string,
  ) {
    this.candidates = [...new Set([model, 'gemini-flash-latest', 'gemini-3.5-flash', 'gemini-2.5-flash'])];
  }

  async completeJson(system: string, user: string, temperature = 0.8) {
    let data: any;
    for (;;) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
      try {
        data = await postJson(
          url,
          {
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: 'user', parts: [{ text: user }] }],
            generationConfig: { temperature, responseMimeType: 'application/json' },
          },
          { 'x-goog-api-key': this.apiKey },
        );
        break;
      } catch (err) {
        const next = this.candidates[this.candidates.indexOf(this.model) + 1];
        if (err instanceof LlmError && err.message.includes('HTTP 404') && next) {
          this.model = next; // remember the working model for later calls
          continue;
        }
        throw err;
      }
    }
    const text: string | undefined = data?.candidates?.[0]?.content?.parts
      ?.filter((p: { thought?: boolean }) => !p.thought)
      .map((p: { text?: string }) => p.text ?? '')
      .join('');
    if (!text) {
      const reason = data?.promptFeedback?.blockReason ?? data?.candidates?.[0]?.finishReason ?? 'empty response';
      throw new LlmError(`Gemini returned no content (${reason})`, false);
    }
    return {
      text,
      usage: {
        inputTokens: data?.usageMetadata?.promptTokenCount,
        outputTokens: data?.usageMetadata?.candidatesTokenCount,
      },
    };
  }
}

export class OpenAICompatibleClient implements LlmClient {
  provider = 'openai-compatible';
  constructor(
    private apiKey: string,
    private baseUrl: string,
    public model: string,
  ) {}

  async completeJson(system: string, user: string, temperature = 0.8) {
    const data = await postJson(
      `${this.baseUrl.replace(/\/$/, '')}/chat/completions`,
      {
        model: this.model,
        temperature,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      },
      { authorization: `Bearer ${this.apiKey}` },
    );
    const text: string | undefined = data?.choices?.[0]?.message?.content;
    if (!text) throw new LlmError('AI provider returned no content', false);
    return {
      text,
      usage: { inputTokens: data?.usage?.prompt_tokens, outputTokens: data?.usage?.completion_tokens },
    };
  }
}

/** Returns null when no real provider is configured (the app then falls back to the labelled mock). */
export function createLlmClient(): LlmClient | null {
  const choice = env.AI_PROVIDER;
  if (choice === 'mock') return null;
  if ((choice === 'gemini' || choice === 'auto') && env.GEMINI_API_KEY) {
    return new GeminiClient(env.GEMINI_API_KEY, env.GEMINI_MODEL);
  }
  if ((choice === 'openai' || choice === 'auto') && env.OPENAI_API_KEY) {
    return new OpenAICompatibleClient(env.OPENAI_API_KEY, env.OPENAI_BASE_URL, env.OPENAI_MODEL);
  }
  if (choice !== 'auto') throw new Error(`AI_PROVIDER=${choice} but its API key is not set`);
  return null;
}
