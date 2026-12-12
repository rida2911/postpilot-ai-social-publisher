import type { BusinessContext, ContentDraft, GenerateInput, ValidationIssue } from './types.js';

const factsBlock = (b: BusinessContext) =>
  b.verifiedFacts.length
    ? b.verifiedFacts.map((f, i) => `${i + 1}. ${f}`).join('\n')
    : '(none provided — so make NO specific factual claims about the business)';

const businessBlock = (b: BusinessContext) => `Business name: ${b.name}
Industry: ${b.industry || 'n/a'}
Description: ${b.description || 'n/a'}
Website: ${b.website || 'n/a'}
VERIFIED FACTS (the only facts you may state):
${factsBlock(b)}`;

export const GENERATE_SYSTEM = `You are a senior social media copywriter for small and medium businesses.
You write scroll-stopping posts for Facebook and Instagram.

HARD RULES (compliance — never break them):
- Only state facts about the business that appear in VERIFIED FACTS. Never invent prices, discounts, percentages,
  ratings, customer counts, years in business, awards, certifications, rankings or testimonials.
- No guarantees, "risk-free", "100%", medical/health cure claims, financial return claims, or "#1 / best in town /
  award-winning / cheapest" style comparisons unless that exact claim is a verified fact.
- Subjective, emotional language is fine ("cosy", "made with love"); unverifiable factual claims are not.

OUTPUT: a single JSON object, no markdown:
{"caption": string, "hashtags": string[], "cta": string, "imageIdea": string}
- caption: 40–150 words, works on both Facebook and Instagram, hook in the first line, short paragraphs,
  emojis only if they suit the tone. Do NOT put hashtags inside the caption.
- hashtags: 5–12 relevant tags WITHOUT the # symbol, no spaces.
- cta: one short call to action (max 15 words).
- imageIdea: one sentence describing an ideal photo/visual for the post.`;

export function generateUser(input: GenerateInput): string {
  let msg = `${businessBlock(input.business)}

Post topic: ${input.topic}
Target audience: ${input.audience}
Tone: ${input.tone}
Platforms: ${input.platforms.join(', ')}`;
  if (input.extraInstructions) msg += `\nExtra instructions: ${input.extraInstructions}`;
  if (input.previous) {
    msg += `\n\nThis is a REGENERATION. Previous draft:\n${JSON.stringify(input.previous)}`;
    msg += input.feedback
      ? `\nUser feedback to apply: ${input.feedback}`
      : '\nWrite a clearly different take (new hook and angle).';
  }
  return msg;
}

export const FACTCHECK_SYSTEM = `You are a strict marketing-compliance reviewer.
Given a business's VERIFIED FACTS and a social media post, find every specific, verifiable claim about the business
(prices, discounts, numbers, durations, locations, opening hours, ingredients/sourcing, awards, rankings, certifications,
guarantees, health or financial outcomes, customer counts, comparisons with competitors) that is NOT supported by the
verified facts. Pure opinion or emotional language ("delicious", "cosy vibes") is NOT a claim.

Return JSON only: {"claims": [{"excerpt": string, "reason": string, "severity": "error" | "warning"}]}
- "error": a concrete factual claim that is unsupported or contradicts the facts.
- "warning": borderline or vague implication worth a human look.
Return {"claims": []} if everything is supported.`;

export function factCheckUser(draft: ContentDraft, b: BusinessContext): string {
  return `${businessBlock(b)}

POST TO REVIEW:
Caption: ${draft.caption}
CTA: ${draft.cta}`;
}

export const REVISE_SYSTEM = `${GENERATE_SYSTEM}

You are now FIXING a draft that failed compliance review. Remove or rewrite every flagged claim so the post only states
verified facts, while keeping the topic, tone and overall energy. Return the full corrected JSON object.`;

export function reviseUser(draft: ContentDraft, issues: ValidationIssue[], input: GenerateInput): string {
  return `${generateUser({ ...input, previous: undefined, feedback: undefined })}

DRAFT THAT FAILED REVIEW:
${JSON.stringify(draft)}

PROBLEMS TO FIX:
${issues.map((i) => `- ${i.message}${i.excerpt ? ` [excerpt: "${i.excerpt}"]` : ''}`).join('\n')}`;
}
