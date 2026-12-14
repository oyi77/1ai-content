import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { resetSharedAIPipeline, pipelineGenerate, getSharedAIPipeline } from '@/services/shared-ai-pipeline.service';

jest.mock('@/config/env', () => ({
  getConfig: jest.fn(() => ({
    OMNIROUTE_URL: 'http://localhost:20128/v1',
    OMNIROUTE_API_KEY: 'test-key',
  })),
}));

const fetchMock = jest.fn<any>();

describe('shared-ai-pipeline.service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const { getConfig } = require('@/config/env');
    getConfig.mockReturnValue({
      OMNIROUTE_URL: 'http://localhost:20128/v1',
      OMNIROUTE_API_KEY: 'test-key',
    });
    resetSharedAIPipeline();
    (global as any).fetch = fetchMock;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('pipelineGenerate returns null when no config available', async () => {
    const { getConfig } = require('@/config/env');
    getConfig.mockReturnValue({ OMNIROUTE_URL: '', OMNIROUTE_API_KEY: '' });
    resetSharedAIPipeline();
    const result = await pipelineGenerate('hello');
    expect(result).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('pipelineGenerate returns result on success', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        model: 'auto/pro-fast',
        choices: [{ message: { content: 'response text' } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      }),
    });
    const result = await pipelineGenerate('hello');
    expect(result).not.toBeNull();
    expect(result!.text).toBe('response text');
    expect(result!.model).toBe('auto/pro-fast');
  });

  it('pipelineGenerate returns null on failure', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network error'));
    const result = await pipelineGenerate('hello');
    expect(result).toBeNull();
  });

  it('pipelineGenerate passes options to the pipeline', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ model: 'openai/gpt-4o', choices: [{ message: { content: 'ok' } }] }),
    });
    await pipelineGenerate('prompt', { model: 'openai/gpt-4o', temperature: 0.5, maxTokens: 256 });
    const [url, init] = fetchMock.mock.calls[0] as [string, { body: string }];
    expect(url).toBe('http://localhost:20128/v1/chat/completions');
    const body = JSON.parse(init.body);
    expect(body.model).toBe('openai/gpt-4o');
    expect(body.temperature).toBe(0.5);
    expect(body.max_tokens).toBe(256);
    expect(body.messages.at(-1)).toEqual({ role: 'user', content: 'prompt' });
  });

  it('resetSharedAIPipeline clears internal state', () => {
    const first = getSharedAIPipeline();
    resetSharedAIPipeline();
    const second = getSharedAIPipeline();
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(first).not.toBe(second);
  });
});
