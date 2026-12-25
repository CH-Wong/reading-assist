import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fetchTranslation, TranslationError } from './translation';

function mockFetchOnce(status: number, body: unknown) {
  return vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response);
}

describe('fetchTranslation / DeepSeek request shape', () => {
  const validResult = {
    sourceLang: 'zh-CN',
    targetLang: 'en',
    selectedText: '你好',
    rawTranslation: 'hello',
    entries: [],
  };

  beforeEach(() => {
    vi.stubGlobal('fetch', mockFetchOnce(200, {
      choices: [{ message: { content: JSON.stringify(validResult) } }],
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('calls the DeepSeek chat completions endpoint at /v1/chat/completions', async () => {
    await fetchTranslation('https://api.deepseek.com', 'sk-test', '你好', 'zh-CN', 'en');

    const fetchMock = globalThis.fetch as ReturnType<typeof vi.fn>;
    const [url] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.deepseek.com/v1/chat/completions');
  });

  it('sends the deepseek-v4-flash model id with thinking disabled', async () => {
    await fetchTranslation('https://api.deepseek.com', 'sk-test', '你好', 'zh-CN', 'en');

    const fetchMock = globalThis.fetch as ReturnType<typeof vi.fn>;
    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe('deepseek-v4-flash');
    expect(body.thinking).toEqual({ type: 'disabled' });
  });

  it('requests enough max_tokens headroom that a multi-entry dictionary response is not truncated', async () => {
    // Regression guard: the dictionary prompt returns one full entry (definitions +
    // examples + synonyms) per word/phrase found, which exhausts a 1500-token
    // budget after about 15 short entries and truncates mid-JSON on any
    // realistic sentence-length selection (finish_reason "length"). Verified
    // live against the real DeepSeek API: a 222-character passage truncated
    // at max_tokens: 1500 and completed cleanly at max_tokens: 4096.
    await fetchTranslation('https://api.deepseek.com', 'sk-test', '你好', 'zh-CN', 'en');

    const fetchMock = globalThis.fetch as ReturnType<typeof vi.fn>;
    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(init.body as string);
    expect(body.max_tokens).toBeGreaterThanOrEqual(4096);
  });

  it('parses the result from choices[0].message.content', async () => {
    const result = await fetchTranslation('https://api.deepseek.com', 'sk-test', '你好', 'zh-CN', 'en');
    expect(result.selectedText).toBe('你好');
    expect(result.rawTranslation).toBe('hello');
  });

  it('falls back to reasoning_content when content is empty', async () => {
    vi.stubGlobal('fetch', mockFetchOnce(200, {
      choices: [{ message: { content: '', reasoning_content: JSON.stringify(validResult) } }],
    }));

    const result = await fetchTranslation('https://api.deepseek.com', 'sk-test', '你好', 'zh-CN', 'en');
    expect(result.selectedText).toBe('你好');
  });

  it('throws API_ERROR with the status code on a non-OK response (e.g. invalid key)', async () => {
    vi.stubGlobal('fetch', mockFetchOnce(401, {
      error: { message: 'Authentication Fails, Your api key: ****cted is invalid' },
    }));

    await expect(
      fetchTranslation('https://api.deepseek.com', 'sk-bad', '你好', 'zh-CN', 'en')
    ).rejects.toMatchObject({ code: 'API_ERROR', status: 401 } satisfies Partial<TranslationError>);
  });

  it('throws EMPTY_RESPONSE when both content and reasoning_content are missing', async () => {
    vi.stubGlobal('fetch', mockFetchOnce(200, { choices: [{ message: {} }] }));

    await expect(
      fetchTranslation('https://api.deepseek.com', 'sk-test', '你好', 'zh-CN', 'en')
    ).rejects.toMatchObject({ code: 'EMPTY_RESPONSE' } satisfies Partial<TranslationError>);
  });

  it('throws TRUNCATED without retrying when the response hits max_tokens', async () => {
    const fetchMock = mockFetchOnce(200, {
      choices: [{ finish_reason: 'length', message: { content: '{"sourceLang":"zh-CN","entr' } }],
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      fetchTranslation('https://api.deepseek.com', 'sk-test', '你好', 'zh-CN', 'en')
    ).rejects.toMatchObject({ code: 'TRUNCATED' } satisfies Partial<TranslationError>);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
