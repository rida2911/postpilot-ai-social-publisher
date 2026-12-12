import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { runClaimRules } from './claimRules.js';
import type {
  BusinessContext,
  ContentDraft,
  ContentModel,
  GenerateInput,
  Platform,
  Usage,
  ValidationIssue,
  ValidationReport,
} from './types.js';
import { logger } from '../lib/logger.js';

/**
 * Validation = deterministic rules + (optional) AI fact-check against verified facts.
 * Used by the graph, by manual edits, and by the approval gate.
 */
export async function validateContent(
  draft: ContentDraft,
  business: BusinessContext,
  platforms: Platform[],
  model: ContentModel | null,
): Promise<{ report: ValidationReport; usage?: Usage }> {
  const issues = runClaimRules(draft, business.verifiedFacts, platforms);
  let aiFactCheck: ValidationReport['aiFactCheck'] = 'skipped';
  let usage: Usage | undefined;
  if (model && !model.info.isMock) {
    try {
      const res = await model.factCheck(draft, business);
      usage = res.usage;
      // don't double-report something a rule already caught
      for (const ai of res.issues) {
        const dup = ai.excerpt && issues.some((r) => r.excerpt && overlaps(r.excerpt, ai.excerpt!));
        if (!dup) issues.push(ai);
      }
      aiFactCheck = 'done';
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'AI fact-check unavailable; rules-only validation');
      aiFactCheck = 'unavailable';
    }
  }
  return {
    report: {
      passed: !issues.some((i) => i.severity === 'error'),
      issues,
      aiFactCheck,
      checkedAt: new Date().toISOString(),
    },
    usage,
  };
}

const overlaps = (a: string, b: string) => {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x.includes(y) || y.includes(x);
};

export interface TraceStep {
  node: 'generate' | 'validate' | 'revise';
  ms: number;
  note?: string;
}

const last = <T>(_: T, next: T) => next;

/** Graph state. `trace` accumulates so the UI can show how the content was produced. */
const ContentState = Annotation.Root({
  input: Annotation<GenerateInput>({ reducer: last, default: () => undefined as unknown as GenerateInput }),
  draft: Annotation<ContentDraft | null>({ reducer: last, default: () => null }),
  report: Annotation<ValidationReport | null>({ reducer: last, default: () => null }),
  revisions: Annotation<number>({ reducer: last, default: () => 0 }),
  autoFixedIssues: Annotation<ValidationIssue[]>({ reducer: (a, b) => a.concat(b), default: () => [] }),
  trace: Annotation<TraceStep[]>({ reducer: (a, b) => a.concat(b), default: () => [] }),
  inputTokens: Annotation<number>({ reducer: (a, b) => a + b, default: () => 0 }),
  outputTokens: Annotation<number>({ reducer: (a, b) => a + b, default: () => 0 }),
});
type State = typeof ContentState.State;

const tokens = (u?: Usage) => ({ inputTokens: u?.inputTokens ?? 0, outputTokens: u?.outputTokens ?? 0 });

/**
 *   START → generate → validate ──(passed or max revisions)──→ END
 *                         ↑  └──(blocking issues)──→ revise ─┘
 */
export function buildContentGraph(model: ContentModel, maxRevisions: number) {
  return new StateGraph(ContentState)
    .addNode('generate', async (s: State) => {
      const t = Date.now();
      const { draft, usage } = await model.generate(s.input);
      return { draft, trace: [{ node: 'generate' as const, ms: Date.now() - t }], ...tokens(usage) };
    })
    .addNode('validate', async (s: State) => {
      const t = Date.now();
      const { report, usage } = await validateContent(s.draft!, s.input.business, s.input.platforms, model);
      const errors = report.issues.filter((i) => i.severity === 'error').length;
      return {
        report,
        trace: [{ node: 'validate' as const, ms: Date.now() - t, note: `${errors} blocking, ${report.issues.length - errors} warnings` }],
        ...tokens(usage),
      };
    })
    .addNode('revise', async (s: State) => {
      const t = Date.now();
      const blocking = s.report!.issues.filter((i) => i.severity === 'error');
      const { draft, usage } = await model.revise(s.draft!, blocking, s.input);
      return {
        draft,
        revisions: s.revisions + 1,
        autoFixedIssues: blocking,
        trace: [{ node: 'revise' as const, ms: Date.now() - t, note: `fixing ${blocking.length} issue(s)` }],
        ...tokens(usage),
      };
    })
    .addEdge(START, 'generate')
    .addEdge('generate', 'validate')
    .addConditionalEdges('validate', (s: State) =>
      !s.report!.passed && s.revisions < maxRevisions ? 'revise' : END,
    )
    .addEdge('revise', 'validate')
    .compile();
}

export async function runContentPipeline(model: ContentModel, input: GenerateInput, maxRevisions: number) {
  const started = Date.now();
  const graph = buildContentGraph(model, maxRevisions);
  const out = await graph.invoke({ input });
  return {
    draft: out.draft as ContentDraft,
    report: out.report as ValidationReport,
    meta: {
      provider: model.info.provider,
      model: model.info.model,
      isMock: model.info.isMock,
      revisions: out.revisions,
      autoFixedIssues: out.autoFixedIssues,
      trace: out.trace,
      inputTokens: out.inputTokens,
      outputTokens: out.outputTokens,
      totalMs: Date.now() - started,
    },
  };
}
