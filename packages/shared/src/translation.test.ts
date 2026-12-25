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

  it('calls the current DeepSeek chat completions endpoint (no /v1 prefix)', async () => {
    await fetchTranslation('https://api.deepseek.com', 'sk-test', '你好', 'zh-CN', 'en');

    const fetchMock = globalThis.fetch as ReturnType<typeof vi.fn>;
    const [url] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.deepseek.com/chat/completions');
  });

  it('sends the current flash model id, not the retired deepseek-v4-flash alias', async () => {
    await fetchTranslation('https://api.deepseek.com', 'sk-test', '你好', 'zh-CN', 'en');

    const fetchMock = globalThis.fetch as ReturnType<typeof vi.fn>;
    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe('deepseek-flash');
    expect(body.thinking).toEqual({ type: 'disabled' });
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
});
