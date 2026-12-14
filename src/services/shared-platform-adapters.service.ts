import { getConfig } from '@/config/env';
import { logger } from '@/utils/logger';
type PostBridgeAdapter = {
  publishToMultiple(params: {
    caption: string;
    mediaUrl?: string;
    socialAccountIds: number[];
    scheduledAt?: Date;
  }): Promise<Array<{
    success: boolean;
    postId?: string;
    postUrl?: string;
    platform: string;
    error?: string;
  }> | null>;
  getAccounts(): Promise<unknown>;
  healthCheck(): Promise<unknown>;
};

let adapterInstance: PostBridgeAdapter | null = null;

async function getAdapter() {
  if (adapterInstance) return adapterInstance;

  try {
    // Variable specifier: optional private workspace package, resolved at
    // runtime only. tsc must not require it to exist.
    const optionalPackage = '@1ai/platform-adapters';
    const adapterModule = await import(optionalPackage) as any;
    const PostBridgePlatformAdapter = adapterModule.PostBridgePlatformAdapter;
    if (!PostBridgePlatformAdapter) return null;
    const config = getConfig();
    adapterInstance = new PostBridgePlatformAdapter({
      apiKey: config.POSTBRIDGE_API_KEY || '',
      mode: 'direct',
      hubUrl: config.OMNIROUTE_URL,
      hubApiKey: config.OMNIROUTE_API_KEY,
    });
    return adapterInstance;
  } catch (err) {
    logger.warn('Shared platform-adapters not available, using fallback:', (err as Error).message);
    return null;
  }
}

export async function getPostBridgeAccountsViaAdapter() {
  const adapter = await getAdapter();
  if (!adapter) return null;
  try {
    return await adapter.getAccounts();
  } catch (err) {
    logger.warn('Adapter getAccounts failed:', (err as Error).message);
    return null;
  }
}

export async function publishViaAdapter(params: {
  caption: string;
  mediaUrl?: string;
  socialAccountIds: number[];
  scheduledAt?: Date;
}) {
  const adapter = await getAdapter();
  if (!adapter) return null;
  try {
    return await adapter.publishToMultiple(params);
  } catch (err) {
    logger.warn('Adapter publishToMultiple failed:', (err as Error).message);
    return null;
  }
}

export async function healthCheckViaAdapter() {
  const adapter = await getAdapter();
  if (!adapter) return null;
  try {
    return await adapter.healthCheck();
  } catch {
    return null;
  }
}