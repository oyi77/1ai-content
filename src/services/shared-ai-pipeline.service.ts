/**
 * Shared AI Pipeline Service
 *
 * OpenAI-compatible text generation with environment-based configuration and
 * graceful fallback. If no routing URL is configured (or the call fails),
 * consumers fall back to their existing provider-specific code.
 *
 * Environment variables:
 *   AI_PIPELINE_MODE      - 'direct' (default) or 'hub'
 *   AI_PIPELINE_DIRECT_URL - OpenAI-compatible endpoint (fallback: OMNIROUTE_URL)
 *   AI_PIPELINE_DIRECT_API_KEY - API key for direct mode
 *   AI_PIPELINE_HUB_URL   - 1ai-hub URL for hub mode
 *   AI_PIPELINE_HUB_API_KEY - API key for hub mode
 *   AI_PIPELINE_DEFAULT_MODEL - Default model (default: auto/pro-fast)
 *
 * ponytail: local implementation of the former @1ai/ai-pipeline workspace
 * package (it was never vendored). Swap back to the shared package if it is
 * ever published; the public interface here matches.
 */

import { logger } from '@/utils/logger';
import { getConfig } from '@/config/env';

export interface AIPipelineConfig {
  mode: 'direct' | 'hub';
  directUrl: string;
  directApiKey: string;
  hubUrl?: string;
  hubApiKey?: string;
  defaultModel: string;
  maxRetries: number;
  timeout: number;
  fallbackModels: string[];
}

export interface GenerateResult {
  text: string;
  content: string;
  model: string;
  usage?: { promptTokens?: number; completionTokens?: number; [key: string]: unknown };
  [key: string]: unknown;
}

export interface GenerateOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  systemPrompt?: string;
}

export class AIPipeline {
  constructor(private readonly cfg: AIPipelineConfig) {}

  private endpoint(): { url: string; apiKey: string } {
    const base = (this.cfg.mode === 'hub' ? this.cfg.hubUrl : this.cfg.directUrl) || '';
    return {
      url: `${base.replace(/\/+$/, '')}/chat/completions`,
      apiKey: (this.cfg.mode === 'hub' ? this.cfg.hubApiKey : this.cfg.directApiKey) || '',
    };
  }

  async generate(prompt: string, options?: GenerateOptions): Promise<GenerateResult> {
    const { url, apiKey } = this.endpoint();
    if (!url || url === '/chat/completions') throw new Error('AI pipeline not configured');

    const messages = [
      ...(options?.systemPrompt ? [{ role: 'system', content: options.systemPrompt }] : []),
      { role: 'user', content: prompt },
    ];

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: options?.model || this.cfg.defaultModel,
        messages,
        ...(options?.temperature !== undefined ? { temperature: options.temperature } : {}),
        ...(options?.maxTokens !== undefined ? { max_tokens: options.maxTokens } : {}),
      }),
      signal: AbortSignal.timeout(this.cfg.timeout),
    });

    if (!res.ok) throw new Error(`AI pipeline HTTP ${res.status}`);
    const data = (await res.json()) as {
      model?: string;
      choices?: { message?: { content?: string } }[];
      usage?: GenerateResult['usage'];
    };
    const text = data.choices?.[0]?.message?.content ?? '';
    return { text, content: text, model: data.model || options?.model || this.cfg.defaultModel, usage: data.usage };
  }
}

let _pipeline: AIPipeline | null = null;
let _initAttempted = false;

function getPipelineConfig(): AIPipelineConfig | null {
  const config = getConfig() as unknown as Record<string, string | number | undefined>;

  // Only initialise if at least one routing URL is available
  const directUrl = config.AI_PIPELINE_DIRECT_URL || config.OMNIROUTE_URL || '';
  const directApiKey = process.env.AI_PIPELINE_DIRECT_API_KEY || config.OMNIROUTE_API_KEY || '';
  const hubUrl = config.AI_PIPELINE_HUB_URL || '';
  const mode = (config.AI_PIPELINE_MODE as 'direct' | 'hub') || 'direct';

  // Must have a URL to work with
  if (mode === 'hub' && !hubUrl) return null;
  if (mode === 'direct' && !directUrl) return null;

  return {
    mode,
    directUrl: String(directUrl),
    directApiKey: String(directApiKey),
    hubUrl: hubUrl ? String(hubUrl) : undefined,
    hubApiKey: process.env.AI_PIPELINE_HUB_API_KEY,
    defaultModel: process.env.AI_PIPELINE_DEFAULT_MODEL || 'auto/pro-fast',
    maxRetries: 1,
    timeout: 30_000,
    fallbackModels: [],
  };
}

/**
 * Lazy-initialise and return the shared AIPipeline singleton.
 * Returns null if the pipeline cannot be configured.
 */
export function getSharedAIPipeline(): AIPipeline | null {
  if (_pipeline) return _pipeline;

  if (!_initAttempted) {
    _initAttempted = true;
    const cfg = getPipelineConfig();
    if (cfg) {
      try {
        _pipeline = new AIPipeline(cfg);
        logger.info('[SharedAIPipeline] Initialised', { mode: cfg.mode, url: cfg.mode === 'hub' ? cfg.hubUrl : cfg.directUrl });
      } catch (err) {
        logger.warn(`[SharedAIPipeline] Init failed: ${(err as Error).message}`);
      }
    }
  }

  return _pipeline;
}

/**
 * Generate text via the shared AI pipeline with automatic fallback.
 *
 * Returns null if the pipeline is unavailable or the call fails,
 * allowing callers to fall back to their existing provider code.
 */
export async function pipelineGenerate(
  prompt: string,
  options?: GenerateOptions,
): Promise<GenerateResult | null> {
  const pipeline = getSharedAIPipeline();
  if (!pipeline) return null;

  try {
    const result = await pipeline.generate(prompt, {
      model: options?.model,
      temperature: options?.temperature,
      maxTokens: options?.maxTokens,
      systemPrompt: options?.systemPrompt,
    });
    logger.info('[SharedAIPipeline] Generate succeeded', { model: result.model });
    return result;
  } catch (err) {
    logger.debug(`[SharedAIPipeline] Generate failed: ${(err as Error).message}`);
    return null;
  }
}

/**
 * Reset pipeline state (useful for tests or config changes).
 */
export function resetSharedAIPipeline(): void {
  _pipeline = null;
  _initAttempted = false;
}
