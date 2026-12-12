import { afterEach, describe, expect, it, vi } from 'vitest';
import { GeminiClient, LlmError, OpenAICompatibleClient } from '../src/ai/llm.js';
import { LlmContentModel } from '../src/ai/models.js';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const geminiOk = (text: string) =>
  json(200, { candidates: [{ content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 34 } });

afterEach(() => vi.unstubAllGlobals());

describe('AI provider clients', () => {
  it('Gemini: sends JSON-mode request with system instruction and parses usage', async () => {
    const fetchMock = vi.fn(async () => geminiOk('{"ok":true}'));
    vi.stubGlobal('fetch', fetchMock);
    const out = await new GeminiClient('key', 'gemini-x').completeJson('SYS', 'USER');
    expect(out).toEqual({ text: '{"ok":true}', usage: { inputTokens: 12, outputTokens: 34 } });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/models/gemini-x:generateContent');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('key');
    const body = JSON.parse(String(init.body));
    expect(body.systemInstruction.parts[0].text).toBe('SYS');
    expect(body.generationConfig.responseMimeType).toBe('application/json');
  });

  it('Gemini: falls back to another model id when the configured one is retired (404)', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(404, { error: { message: 'model not found' } }))
      .mockResolvedValueOnce(geminiOk('{}'));
    vi.stubGlobal('fetch', fetchMock);
    const c = new GeminiClient('key', 'gemini-old');
    await c.completeJson('s', 'u');
    expect(c.model).toBe('gemini-flash-latest');
    expect(String(fetchMock.mock.calls[1][0])).toContain('gemini-flash-latest');
  });

  it('marks 429/5xx as retryable and 4xx as not', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(429, {})));
    await expect(new OpenAICompatibleClient('k', 'https://x/v1', 'm').completeJson('s', 'u')).rejects.toMatchObject({ retryable: true });
    vi.stubGlobal('fetch', vi.fn(async () => json(401, {})));
    await expect(new OpenAICompatibleClient('k', 'https://x/v1', 'm').completeJson('s', 'u')).rejects.toMatchObject({ retryable: false });
  });

  it('OpenAI-compatible: uses json_object response format and bearer auth', async () => {
    const fetchMock = vi.fn(async () => json(200, { choices: [{ message: { content: '{"a":1}' } }], usage: { prompt_tokens: 1, completion_tokens: 2 } }));
    vi.stubGlobal('fetch', fetchMock);
    const out = await new OpenAICompatibleClient('sk', 'https://api.groq.com/openai/v1/', 'llama').completeJson('s', 'u');
    expect(out.text).toBe('{"a":1}');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(JSON.parse(String(init.body)).response_format).toEqual({ type: 'json_object' });
  });
});

describe('LlmContentModel', () => {
  const input = {
    business: { name: 'B', industry: 'x', description: '', verifiedFacts: [] },
    topic: 't', audience: 'a', tone: 'friendly', platforms: ['instagram' as const],
  };

  it('repairs invalid JSON with one retry and normalises hashtags', async () => {
    const llm = {
      provider: 'fake',
      model: 'm',
      completeJson: vi
        .fn()
        .mockResolvedValueOnce({ text: 'Sure! here you go' })
        .mockResolvedValueOnce({ text: '```json\n{"caption":"Hi","hashtags":["#Coffee","#coffee","two words"],"cta":"Go"}\n```' }),
    };
    const { draft } = await new LlmContentModel(llm).generate(input);
    expect(draft).toEqual({ caption: 'Hi', hashtags: ['Coffee', 'coffee', 'twowords'], cta: 'Go', imageIdea: '' });
    expect(llm.completeJson).toHaveBeenCalledTimes(2);
  });

  it('does not retry non-retryable provider errors', async () => {
    const llm = { provider: 'fake', model: 'm', completeJson: vi.fn(async () => { throw new LlmError('bad key', false); }) };
    await expect(new LlmContentModel(llm).generate(input)).rejects.toThrow('bad key');
    expect(llm.completeJson).toHaveBeenCalledTimes(1);
  });

  it('maps fact-check claims to validation issues', async () => {
    const llm = {
      provider: 'fake',
      model: 'm',
      completeJson: vi.fn(async () => ({ text: '{"claims":[{"excerpt":"open 24/7","reason":"Hours not verified","severity":"error"}]}' })),
    };
    const { issues } = await new LlmContentModel(llm).factCheck({ caption: 'open 24/7', hashtags: [], cta: '', imageIdea: '' }, input.business);
    expect(issues).toEqual([{ severity: 'error', source: 'ai', type: 'unsupported_claim', excerpt: 'open 24/7', message: 'Hours not verified' }]);
  });
});
