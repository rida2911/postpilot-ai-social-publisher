import { z } from 'zod';
import { createLlmClient, LlmError, type LlmClient } from './llm.js';
import {
  FACTCHECK_SYSTEM,
  GENERATE_SYSTEM,
  REVISE_SYSTEM,
  factCheckUser,
  generateUser,
  reviseUser,
} from './prompts.js';
import {
  DraftSchema,
  type BusinessContext,
  type ContentDraft,
  type ContentModel,
  type GenerateInput,
  type Usage,
  type ValidationIssue,
} from './types.js';
import { logger } from '../lib/logger.js';

const FactCheckSchema = z.object({
  claims: z
    .array(
      z.object({
        excerpt: z.string().default(''),
        reason: z.string().default('Unsupported claim'),
        severity: z.enum(['error', 'warning']).catch('warning'),
      }),
    )
    .default([]),
});

function extractJson(text: string): unknown {
  const cleaned = text.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
    throw new Error('Model did not return JSON');
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Real LLM-backed implementation: JSON mode + zod validation + one repair/retry. */
export class LlmContentModel implements ContentModel {
  info;
  constructor(private llm: LlmClient) {
    this.info = { provider: llm.provider, model: llm.model, isMock: false };
  }

  private async callStructured<T>(
    schema: z.ZodType<T>,
    system: string,
    user: string,
    temperature: number,
  ): Promise<{ data: T; usage?: Usage }> {
    let lastErr: unknown;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const prompt =
          attempt === 1
            ? user
            : `${user}\n\nIMPORTANT: your previous answer was not valid JSON for the required schema. Reply with the JSON object only.`;
        const { text, usage } = await this.llm.completeJson(system, prompt, temperature);
        return { data: schema.parse(extractJson(text)), usage };
      } catch (err) {
        lastErr = err;
        if (err instanceof LlmError && !err.retryable) throw err;
        logger.warn({ err: (err as Error).message, attempt }, 'LLM call failed, retrying');
        await sleep(800 * attempt);
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('LLM call failed');
  }

  async generate(input: GenerateInput) {
    const { data, usage } = await this.callStructured(DraftSchema, GENERATE_SYSTEM, generateUser(input), 0.9);
    return { draft: data, usage };
  }

  async factCheck(draft: ContentDraft, business: BusinessContext) {
    const { data, usage } = await this.callStructured(FactCheckSchema, FACTCHECK_SYSTEM, factCheckUser(draft, business), 0);
    const issues: ValidationIssue[] = data.claims
      .filter((c) => c.excerpt || c.reason)
      .map((c) => ({
        severity: c.severity,
        source: 'ai' as const,
        type: 'unsupported_claim' as const,
        excerpt: c.excerpt || undefined,
        message: c.reason,
      }));
    return { issues, usage };
  }

  async revise(draft: ContentDraft, issues: ValidationIssue[], input: GenerateInput) {
    const { data, usage } = await this.callStructured(DraftSchema, REVISE_SYSTEM, reviseUser(draft, issues, input), 0.4);
    return { draft: data, usage };
  }
}

/**
 * MOCK AI — used only when no AI key is configured, and labelled as such in the API and UI.
 * It produces deterministic template copy so the rest of the workflow can be demoed offline/in CI.
 */
export class MockContentModel implements ContentModel {
  info = { provider: 'mock', model: 'template-v1 (MOCK — set GEMINI_API_KEY or OPENAI_API_KEY)', isMock: true };
  private n = 0;

  async generate(input: GenerateInput) {
    this.n++;
    const hooks = ['Here’s something worth stopping for', 'Your next favourite thing is here', 'Plot twist for your day'];
    const hook = hooks[(this.n + input.topic.length) % hooks.length];
    const fact = input.business.verifiedFacts[0];
    const caption = [
      `${hook} ✨`,
      `${input.topic} at ${input.business.name} — made for ${input.audience}.`,
      fact ? `Good to know: ${fact}.` : `${input.business.description}`,
      input.feedback ? `(Updated: ${input.feedback})` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    const words = `${input.business.name} ${input.topic} ${input.business.industry}`
      .replace(/[^\p{L}\p{N}\s]/gu, '')
      .split(/\s+/)
      .filter((w) => w.length > 3)
      .slice(0, 6)
      .map((w) => w.toLowerCase());
    return {
      draft: DraftSchema.parse({
        caption,
        hashtags: [...words, 'smallbusiness', 'supportlocal'],
        cta: 'Drop by and say hi — we’d love to see you!',
        imageIdea: `A bright, natural-light photo that shows "${input.topic}" in a real moment.`,
      }),
    };
  }

  async factCheck() {
    return { issues: [] as ValidationIssue[] };
  }

  async revise(draft: ContentDraft, issues: ValidationIssue[]) {
    let caption = draft.caption;
    for (const i of issues) if (i.excerpt) caption = caption.split(i.excerpt).join('');
    return { draft: { ...draft, caption: caption.replace(/\s{2,}/g, ' ').trim() } };
  }
}

let cached: ContentModel | null = null;
export function getContentModel(): ContentModel {
  if (!cached) {
    const llm = createLlmClient();
    cached = llm ? new LlmContentModel(llm) : new MockContentModel();
    logger.info(cached.info, 'AI content model ready');
  }
  return cached;
}
