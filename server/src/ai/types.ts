import { z } from 'zod';

export const PLATFORMS = ['facebook', 'instagram'] as const;
export type Platform = (typeof PLATFORMS)[number];

export const TONES = ['friendly', 'professional', 'playful', 'inspirational', 'witty', 'urgent', 'luxury', 'educational'] as const;

/** What the model must return. Parsed with zod, so malformed model output never reaches the DB. */
export const DraftSchema = z.object({
  caption: z.string().trim().min(1).max(2200),
  hashtags: z
    .array(z.string())
    .max(30)
    .transform((tags) =>
      [...new Set(tags.map((t) => t.trim().replace(/^#+/, '').replace(/\s+/g, '')).filter(Boolean))].slice(0, 30),
    ),
  cta: z.string().trim().max(200).default(''),
  imageIdea: z.string().trim().max(500).optional().default(''),
});
export type ContentDraft = z.infer<typeof DraftSchema>;

export interface BusinessContext {
  name: string;
  industry: string;
  description: string;
  website?: string | null;
  verifiedFacts: string[];
}

export interface GenerateInput {
  business: BusinessContext;
  topic: string;
  audience: string;
  tone: string;
  platforms: Platform[];
  extraInstructions?: string | null;
  /** Regeneration only: the previous draft and what the user wants changed. */
  previous?: ContentDraft;
  feedback?: string | null;
}

export type IssueSeverity = 'error' | 'warning';
export interface ValidationIssue {
  severity: IssueSeverity;
  /** rule = deterministic check, ai = model fact-check */
  source: 'rule' | 'ai';
  type:
    | 'regulated_claim'
    | 'superlative_claim'
    | 'unverified_number'
    | 'unsupported_claim'
    | 'platform_limit'
    | 'format';
  message: string;
  excerpt?: string;
}

export interface ValidationReport {
  passed: boolean; // no 'error' issues
  issues: ValidationIssue[];
  aiFactCheck: 'done' | 'skipped' | 'unavailable';
  checkedAt: string;
}

export interface Usage {
  inputTokens?: number;
  outputTokens?: number;
}

/** The AI capability the app needs. Implemented by a real LLM, or by a clearly-labelled mock. */
export interface ContentModel {
  readonly info: { provider: string; model: string; isMock: boolean };
  generate(input: GenerateInput): Promise<{ draft: ContentDraft; usage?: Usage }>;
  factCheck(draft: ContentDraft, business: BusinessContext): Promise<{ issues: ValidationIssue[]; usage?: Usage }>;
  revise(
    draft: ContentDraft,
    issues: ValidationIssue[],
    input: GenerateInput,
  ): Promise<{ draft: ContentDraft; usage?: Usage }>;
}
