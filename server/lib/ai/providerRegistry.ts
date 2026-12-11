import { env } from '../../config/env.ts';
import { GeminiAiProvider } from './geminiProvider.ts';
import type { AiProvider } from './types.ts';

const defaultProviders = new Map<string, AiProvider>([
  ['gemini', new GeminiAiProvider(env.AI_MODEL)],
]);

let overrideProviderForTesting: AiProvider | null = null;

export function getActiveAiProvider(): AiProvider {
  if (overrideProviderForTesting) {
    return overrideProviderForTesting;
  }
  const provider = defaultProviders.get(env.AI_PROVIDER);
  if (!provider) {
    throw new Error(`Unsupported AI provider configured: ${env.AI_PROVIDER}`);
  }
  return provider;
}

export function registerAiProvider(provider: AiProvider): void {
  defaultProviders.set(provider.id, provider);
}

export function setAiProviderForTesting(provider: AiProvider | null): void {
  overrideProviderForTesting = provider;
}
