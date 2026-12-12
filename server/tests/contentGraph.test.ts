import { describe, expect, it, vi } from 'vitest';
import { runContentPipeline } from '../src/ai/contentGraph.js';
import type { ContentDraft, ContentModel, GenerateInput, ValidationIssue } from '../src/ai/types.js';

const input: GenerateInput = {
  business: { name: 'Brew & Bloom', industry: 'Cafe', description: '', verifiedFacts: ['Open daily 7 AM to 10 PM'] },
  topic: 'Morning coffee',
  audience: 'office goers',
  tone: 'friendly',
  platforms: ['facebook', 'instagram'],
};

const d = (caption: string): ContentDraft => ({ caption, hashtags: ['coffee'], cta: 'Visit', imageIdea: '' });

/** A fake "real" model so we exercise the AI fact-check branch too. */
function fakeModel(opts: { first: string; revised: string[]; aiIssues?: ValidationIssue[] }): ContentModel & { revise: ReturnType<typeof vi.fn> } {
  let r = 0;
  return {
    info: { provider: 'fake', model: 'fake-1', isMock: false },
    generate: vi.fn(async () => ({ draft: d(opts.first), usage: { inputTokens: 10, outputTokens: 5 } })),
    factCheck: vi.fn(async () => ({ issues: opts.aiIssues ?? [] })),
    revise: vi.fn(async () => ({ draft: d(opts.revised[Math.min(r++, opts.revised.length - 1)]) })),
  };
}

describe('LangGraph content pipeline', () => {
  it('returns a clean draft without revising when validation passes', async () => {
    const m = fakeModel({ first: 'Fresh coffee from 7 AM!', revised: [] });
    const out = await runContentPipeline(m, input, 2);
    expect(out.report.passed).toBe(true);
    expect(out.meta.revisions).toBe(0);
    expect(m.revise).not.toHaveBeenCalled();
    expect(out.meta.trace.map((t) => t.node)).toEqual(['generate', 'validate']);
    expect(out.meta.inputTokens).toBe(10);
  });

  it('self-corrects unsupported claims via the revise loop', async () => {
    const m = fakeModel({ first: 'The best coffee in town, 50% off!', revised: ['Fresh coffee from 7 AM!'] });
    const out = await runContentPipeline(m, input, 2);
    expect(out.report.passed).toBe(true);
    expect(out.draft.caption).toBe('Fresh coffee from 7 AM!');
    expect(out.meta.revisions).toBe(1);
    expect(out.meta.autoFixedIssues.length).toBeGreaterThan(0);
    expect(out.meta.trace.map((t) => t.node)).toEqual(['generate', 'validate', 'revise', 'validate']);
  });

  it('stops after maxRevisions and surfaces remaining issues to the human', async () => {
    const m = fakeModel({ first: 'Guaranteed results', revised: ['Still guaranteed', 'Guaranteed again'] });
    const out = await runContentPipeline(m, input, 2);
    expect(out.meta.revisions).toBe(2);
    expect(out.report.passed).toBe(false);
    expect(m.revise).toHaveBeenCalledTimes(2);
  });

  it('merges AI fact-check findings with rule findings', async () => {
    const m = fakeModel({
      first: 'Our beans come from Colombia',
      revised: ['Our beans come from Colombia'],
      aiIssues: [{ severity: 'error', source: 'ai', type: 'unsupported_claim', excerpt: 'from Colombia', message: 'Origin not verified' }],
    });
    const out = await runContentPipeline(m, input, 0);
    expect(out.report.aiFactCheck).toBe('done');
    expect(out.report.issues.some((i) => i.source === 'ai')).toBe(true);
    expect(out.report.passed).toBe(false);
  });

  it('degrades to rules-only validation when the fact-check call fails', async () => {
    const m = fakeModel({ first: 'Fresh coffee', revised: [] });
    m.factCheck = vi.fn(async () => {
      throw new Error('provider down');
    });
    const out = await runContentPipeline(m, input, 1);
    expect(out.report.aiFactCheck).toBe('unavailable');
    expect(out.report.passed).toBe(true);
  });
});
