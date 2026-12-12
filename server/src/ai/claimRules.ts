import type { ContentDraft, Platform, ValidationIssue } from './types.js';

/**
 * Deterministic guardrails against unsupported business claims.
 * These run on every generation, every manual edit and again at approval time, so a claim
 * can't reach publishing just because the AI fact-check was skipped or wrong.
 *
 * Principle: a specific, verifiable claim is allowed only if the business's verified facts back it.
 */

const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[’']/g, "'")
    .replace(/\s+/g, ' ');

/** Claims that are risky/regulated: health, finance, guarantees. Error unless the facts literally contain them. */
const REGULATED: { re: RegExp; label: string }[] = [
  { re: /\b(cures?|cured|heals?|treats?|prevents?)\s+(?:\w+\s+){0,2}(disease|cancer|diabetes|covid|illness|anxiety|depression|acne|pain)\b/i, label: 'medical claim' },
  { re: /\bclinically[-\s]proven\b/i, label: 'clinical claim' },
  { re: /\bno side[-\s]effects?\b/i, label: 'medical safety claim' },
  { re: /\b(fda|fssai|iso|government)[-\s]?(approved|certified)\b/i, label: 'certification claim' },
  { re: /\bguarantee(d|s)?\b/i, label: 'guarantee' },
  { re: /\brisk[-\s]free\b/i, label: 'risk-free claim' },
  { re: /\b100\s?%/i, label: 'absolute claim' },
  { re: /\b(guaranteed\s+)?(returns?|profits?)\s+of\s+\d/i, label: 'financial return claim' },
  { re: /\b(lose|losing)\s+\d+\s?(kg|kgs|kilos|pounds|lbs)\b/i, label: 'weight-loss claim' },
];

/** Comparative/superlative claims that need evidence. */
const SUPERLATIVE_STRICT: RegExp[] = [
  /#1\b/i,
  /\bno\.?\s?1\b/i,
  /\bnumber[-\s]one\b/i,
  /\bbest\s+(?:\w+\s+){0,3}in\s+(the\s+)?(town|city|india|world|country|bengaluru|bangalore|area|market)\b/i,
  /\baward[-\s]winning\b/i,
  /\btop[-\s]rated\b/i,
  /\b(cheapest|lowest\s+prices?)\b/i,
  /\b(market|industry)[-\s]leading\b/i,
  /\bworld[-\s](class|famous)\b/i,
  /\bmost\s+(popular|trusted|loved)\b/i,
  /\bonly\s+(\w+\s+){0,2}in\s+(town|the city|india|bengaluru|bangalore)\b/i,
];
const SUPERLATIVE_SOFT = /\b(best|finest|unbeatable|unmatched)\b/i;

/** Numbers that state a verifiable fact: percentages, money, ratings, counts with +, years. */
const AMOUNT = String.raw`\d+(?:,\d{2,3})*(?:\.\d+)?`;
const NUMBER_CLAIM = new RegExp(
  [
    String.raw`\d+(?:\.\d+)?\s?%`, // percentages
    String.raw`(?:₹|\$|\b(?:rs\.?|inr|usd))\s?` + AMOUNT, // prices
    AMOUNT + String.raw`\s?(?:rupees|dollars)`,
    String.raw`\d+(?:\.\d+)?\s?(?:stars?|\/\s?5)\b`, // ratings
    AMOUNT + String.raw`\s?\+`, // "500+"
    String.raw`\d{1,3}(?:,\d{2,3})+\s+(?:customers|clients|users|people|orders|members|followers)`, // big counts
    String.raw`\d{4,}\s+(?:customers|clients|users|people|orders|members|followers)`,
    String.raw`\b(?:since|est\.?|established(?:\s+in)?)\s+(?:19|20)\d{2}`, // years in business
  ].join('|'),
  'gi',
);

const digitsOf = (s: string) => (s.match(/\d+(?:\.\d+)?/g) ?? []).map((d) => d.replace(/^0+(?=\d)/, ''));

function factSupports(facts: string[], phrase: string): boolean {
  const p = normalize(phrase);
  return facts.some((f) => normalize(f).includes(p));
}

function numberSupported(facts: string[], claim: string): boolean {
  const nums = digitsOf(claim.replace(/,/g, ''));
  if (nums.length === 0) return true;
  const factNums = new Set(facts.flatMap((f) => digitsOf(f.replace(/,/g, ''))));
  return nums.every((n) => factNums.has(n));
}

export const PLATFORM_LIMITS: Record<Platform, { caption: number; hashtags: number }> = {
  instagram: { caption: 2200, hashtags: 30 },
  facebook: { caption: 63206, hashtags: 30 },
};

export function runClaimRules(draft: ContentDraft, facts: string[], platforms: Platform[]): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const text = `${draft.caption}\n${draft.cta}`;

  if (!draft.caption.trim()) {
    issues.push({ severity: 'error', source: 'rule', type: 'format', message: 'Caption is empty' });
  }

  for (const { re, label } of REGULATED) {
    const m = text.match(re);
    if (m && !factSupports(facts, m[0])) {
      issues.push({
        severity: 'error',
        source: 'rule',
        type: 'regulated_claim',
        excerpt: m[0],
        message: `Unsupported ${label}: "${m[0]}". Remove it or add it to the business's verified facts.`,
      });
    }
  }

  for (const re of SUPERLATIVE_STRICT) {
    const m = text.match(re);
    if (m && !factSupports(facts, m[0])) {
      issues.push({
        severity: 'error',
        source: 'rule',
        type: 'superlative_claim',
        excerpt: m[0],
        message: `Comparative claim "${m[0]}" is not backed by verified facts.`,
      });
    }
  }
  const soft = text.match(SUPERLATIVE_SOFT);
  if (soft && !issues.some((i) => i.type === 'superlative_claim') && !factSupports(facts, soft[0])) {
    issues.push({
      severity: 'warning',
      source: 'rule',
      type: 'superlative_claim',
      excerpt: soft[0],
      message: `"${soft[0]}" reads as subjective puffery — fine as opinion, but avoid it as a factual comparison.`,
    });
  }

  const seen = new Set<string>();
  for (const m of text.matchAll(NUMBER_CLAIM)) {
    const claim = m[0].trim();
    if (seen.has(claim)) continue;
    seen.add(claim);
    if (!numberSupported(facts, claim)) {
      issues.push({
        severity: 'error',
        source: 'rule',
        type: 'unverified_number',
        excerpt: claim,
        message: `"${claim}" states a figure that doesn't appear in the verified facts.`,
      });
    }
  }

  for (const p of platforms) {
    const limit = PLATFORM_LIMITS[p];
    if (draft.caption.length > limit.caption) {
      issues.push({
        severity: 'error',
        source: 'rule',
        type: 'platform_limit',
        message: `${p} captions are limited to ${limit.caption} characters (currently ${draft.caption.length}).`,
      });
    }
    if (draft.hashtags.length > limit.hashtags) {
      issues.push({
        severity: 'error',
        source: 'rule',
        type: 'platform_limit',
        message: `${p} allows at most ${limit.hashtags} hashtags (currently ${draft.hashtags.length}).`,
      });
    }
  }
  if (draft.hashtags.length > 15) {
    issues.push({
      severity: 'warning',
      source: 'rule',
      type: 'platform_limit',
      message: 'More than 15 hashtags tends to look spammy; 5–12 focused tags perform better.',
    });
  }
  const badTags = draft.hashtags.filter((t) => !/^[\p{L}\p{N}_]+$/u.test(t));
  if (badTags.length) {
    issues.push({
      severity: 'error',
      source: 'rule',
      type: 'format',
      excerpt: badTags.join(', '),
      message: `Hashtags can only contain letters, numbers and underscores: ${badTags.map((t) => '#' + t).join(', ')}`,
    });
  }
  return issues;
}
