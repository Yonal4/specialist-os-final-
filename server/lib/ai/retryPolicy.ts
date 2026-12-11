import { env } from '../../config/env.ts';
import { logger } from '../logger.ts';
import { AiProviderError } from './types.ts';

export const FALLBACK_GEMINI_MODEL = 'gemini-3.5-flash-lite';

const DAILY_QUOTA_COOLDOWN_MS = 15 * 60 * 1000;
const HIGH_DEMAND_COOLDOWN_MS = 2 * 60 * 1000;
const modelCooldownUntil = new Map<string, number>();

export function resetModelCooldownsForTesting(): void {
  modelCooldownUntil.clear();
}

function isModelCoolingDown(model: string, now = Date.now()): boolean {
  const until = modelCooldownUntil.get(model);
  if (!until) return false;
  if (until <= now) {
    modelCooldownUntil.delete(model);
    return false;
  }
  return true;
}

function markModelCooldown(model: string, durationMs: number, now = Date.now()): void {
  const existing = modelCooldownUntil.get(model) ?? 0;
  const target = now + durationMs;
  if (target > existing) {
    modelCooldownUntil.set(model, target);
  }
}

function extractErrorStatus(err: unknown): number | undefined {
  return typeof err === 'object' &&
    err !== null &&
    'status' in err &&
    typeof (err as { status?: unknown }).status === 'number'
    ? (err as { status: number }).status
    : undefined;
}

export function isDailyQuotaExhaustedError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /GenerateRequestsPerDay|PerDay|requests per day|free_tier_requests/i.test(message);
}

export function isModelNotFoundError(err: unknown): boolean {
  const status = extractErrorStatus(err);
  const message = err instanceof Error ? err.message : String(err);
  return (
    status === 404 ||
    /not_found|is not found for api version|model .* not found|unsupported model/i.test(message)
  );
}

export function isHighDemand503Error(err: unknown): boolean {
  const status = extractErrorStatus(err);
  if (status === 400 || status === 401 || status === 403 || status === 404) {
    return false;
  }
  const message = err instanceof Error ? err.message : String(err);
  return (
    status === 503 ||
    /unavailable|high demand|overloaded|service unavailable/i.test(message)
  );
}

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

export interface RetryPlanContext {
  attempt: number;
  maxAttempts: number;
  model: string;
  signal: AbortSignal;
}

export async function executeWithGeminiRetry<T>(params: {
  operationName: string;
  primaryModel: string;
  fallbackModel?: string;
  maxAttempts?: number;
  timeoutMs?: number;
  baseDelayMs?: number;
  externalSignal?: AbortSignal;
  canRetry?: () => boolean;
  preferFallbackOnRetry?: (ctx: {
    attempt: number;
    error: AiProviderError;
    model: string;
  }) => boolean;
  onBeforeRetry?: (ctx: {
    attempt: number;
    nextAttempt: number;
    previousModel: string;
    nextModel: string;
    error: AiProviderError;
  }) => void;
  classifyError: (err: unknown, timedOut: boolean, externalAborted: boolean) => AiProviderError;
  runAttempt: (ctx: RetryPlanContext) => Promise<T>;
}): Promise<{ value: T; modelUsed: string; attempts: number }> {
  const maxAttempts = params.maxAttempts ?? 4;
  const timeoutMs = params.timeoutMs ?? env.AI_REQUEST_TIMEOUT_MS;
  const fallbackModel = params.fallbackModel ?? FALLBACK_GEMINI_MODEL;
  let currentModel =
    fallbackModel &&
    params.primaryModel !== fallbackModel &&
    isModelCoolingDown(params.primaryModel) &&
    !isModelCoolingDown(fallbackModel)
      ? fallbackModel
      : params.primaryModel;
  let lastError: AiProviderError | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (params.externalSignal?.aborted) {
      throw new AiProviderError(
        'Request was cancelled before completion.',
        499,
        'AI_REQUEST_ABORTED',
        false
      );
    }

    const timeoutController = new AbortController();
    let timedOut = false;
    const onExternalAbort = () => timeoutController.abort();
    if (params.externalSignal) {
      if (params.externalSignal.aborted) {
        timeoutController.abort();
      } else {
        params.externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    const timer = setTimeout(() => {
      timedOut = true;
      timeoutController.abort();
    }, timeoutMs);

    try {
      const value = await params.runAttempt({
        attempt,
        maxAttempts,
        model: currentModel,
        signal: timeoutController.signal,
      });

      if (timedOut) {
        throw new AiProviderError(
          'The AI model timed out before completing its response. Please retry.',
          504,
          'AI_TIMEOUT',
          true
        );
      }

      return {
        value,
        modelUsed: currentModel,
        attempts: attempt,
      };
    } catch (err) {
      const classified = params.classifyError(
        err,
        timedOut,
        Boolean(params.externalSignal?.aborted)
      );
      lastError = classified;

      const highDemand = isHighDemand503Error(err);
      const dailyQuotaExhausted = isDailyQuotaExhaustedError(err);
      const modelNotFound = isModelNotFoundError(err);
      const preferFallback = Boolean(
        params.preferFallbackOnRetry?.({ attempt, error: classified, model: currentModel })
      );

      if (classified.code === 'AI_RATE_LIMITED' || modelNotFound) {
        markModelCooldown(
          currentModel,
          dailyQuotaExhausted || modelNotFound
            ? DAILY_QUOTA_COOLDOWN_MS
            : HIGH_DEMAND_COOLDOWN_MS
        );
      } else if (highDemand && (attempt >= 2 || preferFallback)) {
        markModelCooldown(currentModel, HIGH_DEMAND_COOLDOWN_MS);
      }

      const allowRetry =
        classified.retryable &&
        attempt < maxAttempts &&
        !params.externalSignal?.aborted &&
        (params.canRetry ? params.canRetry() : true);

      if (!allowRetry) {
        if (classified.code !== 'AI_REQUEST_ABORTED') {
          logger.warn('Gemini upstream request failed', {
            operation: params.operationName,
            model: currentModel,
            attempt,
            code: classified.code,
            statusCode: classified.statusCode,
            message: (err instanceof Error ? err.message : String(err)).slice(0, 260),
          });
        }
        throw classified;
      }

      const immediateModelSwitch =
        (classified.code === 'AI_RATE_LIMITED' || modelNotFound || preferFallback) &&
        Boolean(fallbackModel) &&
        currentModel !== fallbackModel;

      const shouldFallback =
        immediateModelSwitch ||
        (attempt >= 2 &&
          Boolean(fallbackModel) &&
          currentModel !== fallbackModel &&
          (highDemand ||
            classified.code === 'AI_TIMEOUT' ||
            classified.code === 'AI_UPSTREAM_ERROR'));
      const nextModel = shouldFallback && fallbackModel ? fallbackModel : currentModel;

      const delayMs =
        params.baseDelayMs !== undefined
          ? params.baseDelayMs * attempt
          : nextModel !== currentModel
            ? 150
            : (highDemand ? 750 : 750) * attempt + Math.floor(Math.random() * 350);

      logger.debug('Switching or retrying Gemini request', {
        operation: params.operationName,
        attempt,
        nextAttempt: attempt + 1,
        previousModel: currentModel,
        nextModel,
        code: classified.code,
        highDemand,
        delayMs,
      });

      params.onBeforeRetry?.({
        attempt,
        nextAttempt: attempt + 1,
        previousModel: currentModel,
        nextModel,
        error: classified,
      });

      currentModel = nextModel;
      await abortableSleep(delayMs, params.externalSignal);
    } finally {
      clearTimeout(timer);
      if (params.externalSignal) {
        params.externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  }

  throw (
    lastError ??
    new AiProviderError(
      'Unable to reach the AI provider right now. Please try again.',
      502,
      'AI_UPSTREAM_ERROR',
      true
    )
  );
}
