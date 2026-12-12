import { describe, expect, it } from 'vitest';
import { runClaimRules } from '../src/ai/claimRules.js';

const facts = [
  'Open daily 7 AM to 10 PM',
  'Weekend offer: 20% off on all cold brews (Saturday and Sunday)',
  'Coffee beans sourced from Chikmagalur estates',
];
const draft = (caption: string, hashtags: string[] = ['coffee'], cta = 'Visit us') => ({ caption, hashtags, cta, imageIdea: '' });
const errors = (caption: string, f = facts) =>
  runClaimRules(draft(caption), f, ['instagram']).filter((i) => i.severity === 'error');

describe('claim validation rules', () => {
  it('passes copy that only uses verified facts and opinion', () => {
    expect(errors('Cosy mornings, freshly brewed. 20% off cold brews this weekend — open 7 AM to 10 PM!')).toEqual([]);
  });

  it('flags numbers that are not in the verified facts', () => {
    const e = errors('Flat 50% off today, rated 4.9 stars by 10,000 customers');
    expect(e.map((i) => i.excerpt)).toEqual(expect.arrayContaining(['50%', '4.9 stars', '10,000 customers']));
    expect(e.every((i) => i.type === 'unverified_number')).toBe(true);
  });

  it('flags prices and "since <year>" claims', () => {
    expect(errors('Lattes for just ₹99, serving you since 2012').map((i) => i.excerpt)).toEqual(['₹99', 'since 2012']);
  });

  it('flags regulated claims: guarantees, health cures, 100%', () => {
    const types = errors('Guaranteed to cure anxiety. 100% risk-free!').map((i) => i.type);
    expect(types.filter((t) => t === 'regulated_claim').length).toBeGreaterThanOrEqual(3);
  });

  it('flags comparative superlatives like "best in town" and "#1"', () => {
    const e = errors('The best coffee in town — the #1 café, award-winning baristas');
    expect(e.filter((i) => i.type === 'superlative_claim').length).toBe(3);
  });

  it('allows a strong claim once it is added to verified facts', () => {
    const withAward = [...facts, 'Award-winning baristas (Coffee Fest 2024)'];
    expect(errors('Meet our award-winning baristas', withAward)).toEqual([]);
  });

  it('treats plain "best" as a warning, not a blocker', () => {
    const issues = runClaimRules(draft('Our best batch yet!'), facts, ['facebook']);
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe('warning');
  });

  it('enforces platform limits and hashtag format', () => {
    const long = runClaimRules(draft('x'.repeat(2300)), facts, ['instagram']);
    expect(long.some((i) => i.type === 'platform_limit' && i.severity === 'error')).toBe(true);
    const bad = runClaimRules(draft('ok', ['good_tag', 'bad-tag!']), facts, ['instagram']);
    expect(bad.some((i) => i.type === 'format')).toBe(true);
  });
});
