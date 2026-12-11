import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import {
  FALLBACK_GEMINI_MODEL,
  executeWithGeminiRetry,
  isHighDemand503Error,
  resetModelCooldownsForTesting,
} from '../lib/ai/retryPolicy.ts';
import { AiProviderError } from '../lib/ai/types.ts';

function defaultClassify(err: unknown, timedOut: boolean, externalAborted: boolean): AiProviderError {
  if (err instanceof AiProviderError) return err;
  if (timedOut) {
    return new AiProviderError('Timed out', 504, 'AI_TIMEOUT', true);
  }
  if (externalAborted) {
    return new AiProviderError('Aborted', 499, 'AI_REQUEST_ABORTED', false);
  }
  const status =
    typeof err === 'object' && err !== null && 'status' in err
      ? (err as { status?: number }).status
      : undefined;
  if (status === 429) {
    return new AiProviderError('Rate limited', 429, 'AI_RATE_LIMITED', true);
  }
  if (status === 400 || status === 401 || status === 403) {
    return new AiProviderError('Bad request', status, 'AI_INVALID_REQUEST', false);
  }
  if (isHighDemand503Error(err)) {
    return new AiProviderError('High demand', 503, 'AI_UPSTREAM_ERROR', true);
  }
  return new AiProviderError('Upstream error', 502, 'AI_UPSTREAM_ERROR', true);
}

describe('Gemini retryPolicy', () => {
  beforeEach(() => {
    resetModelCooldownsForTesting();
  });

  it('recovers on attempt 2 on primaryModel after a transient 503 high-demand error', async () => {
    const modelsTried: string[] = [];

    const res = await executeWithGeminiRetry({
      operationName: 'test.recoverPrimary',
      primaryModel: 'gemini-4-hydrogen',
      maxAttempts: 3,
      baseDelayMs: 5,
      classifyError: defaultClassify,
      runAttempt: async ({ attempt, model }) => {
        modelsTried.push(model);
        if (attempt === 1) {
          throw Object.assign(
            new Error('{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}'),
            { status: 503 }
          );
        }
        return 'ok-primary';
      },
    });

    assert.equal(res.value, 'ok-primary');
    assert.equal(res.attempts, 2);
    assert.equal(res.modelUsed, 'gemini-4-hydrogen');
    assert.deepEqual(modelsTried, ['gemini-4-hydrogen', 'gemini-4-hydrogen']);
  });

  it('falls back to gemini-3.5-flash-lite on attempt 3 after two consecutive 503 high-demand errors', async () => {
    const modelsTried: string[] = [];

    const res = await executeWithGeminiRetry({
      operationName: 'test.fallbackModel',
      primaryModel: 'gemini-4-hydrogen',
      maxAttempts: 3,
      baseDelayMs: 5,
      classifyError: defaultClassify,
      runAttempt: async ({ attempt, model }) => {
        modelsTried.push(model);
        if (attempt <= 2) {
          throw Object.assign(
            new Error('Service temporarily unavailable due to high demand'),
            { status: 503 }
          );
        }
        return 'ok-fallback';
      },
    });

    assert.equal(res.value, 'ok-fallback');
    assert.equal(res.attempts, 3);
    assert.equal(res.modelUsed, FALLBACK_GEMINI_MODEL);
    assert.equal(res.modelUsed, 'gemini-3.5-flash-lite');
    assert.deepEqual(modelsTried, [
      'gemini-4-hydrogen',
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
    ]);
  });

  it('gives fallback gemini-3.5-flash-lite a second attempt under default 4-attempt budget when high demand persists briefly', async () => {
    const modelsTried: string[] = [];

    const res = await executeWithGeminiRetry({
      operationName: 'test.defaultFourAttempts',
      primaryModel: 'gemini-4-hydrogen',
      baseDelayMs: 5,
      classifyError: defaultClassify,
      runAttempt: async ({ attempt, model }) => {
        modelsTried.push(model);
        if (attempt <= 3) {
          throw Object.assign(
            new Error('Model is currently experiencing high demand.'),
            { status: 503 }
          );
        }
        return 'ok-attempt-4';
      },
    });

    assert.equal(res.value, 'ok-attempt-4');
    assert.equal(res.attempts, 4);
    assert.equal(res.modelUsed, 'gemini-3.5-flash-lite');
    assert.deepEqual(modelsTried, [
      'gemini-4-hydrogen',
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite',
    ]);
  });

  it('switches immediately to gemini-3.5-flash-lite on 404 model-not-found without treating 404 as 503 high demand', async () => {
    const modelsTried: string[] = [];
    const notFoundErr = Object.assign(
      new Error('models/invalid-model is not found for API version v1beta (unavailable)'),
      { status: 404 }
    );
    assert.equal(isHighDemand503Error(notFoundErr), false);

    const res = await executeWithGeminiRetry({
      operationName: 'test.modelNotFoundImmediateSwitch',
      primaryModel: 'gemini-4-hydrogen',
      baseDelayMs: 5,
      classifyError: defaultClassify,
      runAttempt: async ({ attempt, model }) => {
        modelsTried.push(model);
        if (attempt === 1) {
          throw notFoundErr;
        }
        return 'ok-after-404';
      },
    });

    assert.equal(res.value, 'ok-after-404');
    assert.equal(res.attempts, 2);
    assert.equal(res.modelUsed, 'gemini-3.5-flash-lite');
    assert.deepEqual(modelsTried, ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
  });

  it('switches immediately to gemini-3.5-flash-lite on 429 and skips the rate-limited model on subsequent calls', async () => {
    const firstModels: string[] = [];

    const first = await executeWithGeminiRetry({
      operationName: 'test.rateLimitImmediateSwitch',
      primaryModel: 'gemini-4-hydrogen',
      maxAttempts: 3,
      baseDelayMs: 5,
      classifyError: defaultClassify,
      runAttempt: async ({ attempt, model }) => {
        firstModels.push(model);
        if (attempt === 1) {
          throw Object.assign(
            new Error('GenerateRequestsPerDayPerProjectPerModel-FreeTier exceeded'),
            { status: 429 }
          );
        }
        return 'ok-rate-limit-fallback';
      },
    });

    assert.equal(first.value, 'ok-rate-limit-fallback');
    assert.equal(first.attempts, 2);
    assert.equal(first.modelUsed, 'gemini-3.5-flash-lite');
    assert.deepEqual(firstModels, ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);

    // Next call starts straight on gemini-3.5-flash-lite during cooldown without hitting 429 again
    const secondModels: string[] = [];
    const second = await executeWithGeminiRetry({
      operationName: 'test.rateLimitCooldownBypass',
      primaryModel: 'gemini-4-hydrogen',
      maxAttempts: 3,
      baseDelayMs: 5,
      classifyError: defaultClassify,
      runAttempt: async ({ model }) => {
        secondModels.push(model);
        return 'ok-direct-fallback';
      },
    });

    assert.equal(second.value, 'ok-direct-fallback');
    assert.equal(second.attempts, 1);
    assert.equal(second.modelUsed, 'gemini-3.5-flash-lite');
    assert.deepEqual(secondModels, ['gemini-3.5-flash-lite']);
  });

  it('does not retry when canRetry returns false (e.g., partial stream already emitted)', async () => {
    let attempts = 0;
    let emitted = false;

    await assert.rejects(
      () =>
        executeWithGeminiRetry({
          operationName: 'test.noRetryAfterStream',
          primaryModel: 'gemini-4-hydrogen',
          maxAttempts: 3,
          baseDelayMs: 5,
          canRetry: () => !emitted,
          classifyError: defaultClassify,
          runAttempt: async () => {
            attempts += 1;
            emitted = true;
            throw Object.assign(new Error('High demand'), { status: 503 });
          },
        }),
      (err: unknown) =>
        err instanceof AiProviderError && err.code === 'AI_UPSTREAM_ERROR' && err.statusCode === 503
    );

    assert.equal(attempts, 1);
  });

  it('does not retry non-retryable client errors such as 400 or 401/403', async () => {
    for (const status of [400, 401, 403]) {
      let attempts = 0;
      await assert.rejects(
        () =>
          executeWithGeminiRetry({
            operationName: `test.noRetry.${status}`,
            primaryModel: 'gemini-4-hydrogen',
            maxAttempts: 3,
            baseDelayMs: 5,
            classifyError: defaultClassify,
            runAttempt: async () => {
              attempts += 1;
              throw Object.assign(new Error(`HTTP ${status}`), { status });
            },
          }),
        (err: unknown) => err instanceof AiProviderError && !err.retryable
      );
      assert.equal(attempts, 1);
    }
  });

  it('stops immediately without extra attempts when externalSignal is aborted', async () => {
    const controller = new AbortController();
    let attempts = 0;

    await assert.rejects(
      () =>
        executeWithGeminiRetry({
          operationName: 'test.externalAbort',
          primaryModel: 'gemini-4-hydrogen',
          maxAttempts: 3,
          baseDelayMs: 50,
          externalSignal: controller.signal,
          classifyError: defaultClassify,
          runAttempt: async () => {
            attempts += 1;
            controller.abort();
            throw new Error('Cancelled');
          },
        }),
      (err: unknown) =>
        err instanceof AiProviderError &&
        err.code === 'AI_REQUEST_ABORTED' &&
        err.statusCode === 499
    );

    assert.equal(attempts, 1);
  });

  it('recovers from a mid-stream 503 interruption via onBeforeRetry stream reset and immediate fallback to gemini-3.5-flash-lite', async () => {
    const modelsTried: string[] = [];
    let buffer = '';
    let resetCalls = 0;

    const res = await executeWithGeminiRetry({
      operationName: 'test.midStreamReset',
      primaryModel: 'gemini-4-hydrogen',
      baseDelayMs: 5,
      preferFallbackOnRetry: () => buffer.length > 0,
      onBeforeRetry: () => {
        resetCalls += 1;
        buffer = '';
      },
      classifyError: defaultClassify,
      runAttempt: async ({ attempt, model }) => {
        modelsTried.push(model);
        if (attempt === 1) {
          buffer += 'Partial output before 503...';
          throw Object.assign(new Error('This model is currently experiencing high demand.'), {
            status: 503,
          });
        }
        buffer += 'Complete recovered output.';
        return buffer;
      },
    });

    assert.equal(resetCalls, 1);
    assert.equal(res.attempts, 2);
    assert.equal(res.modelUsed, 'gemini-3.5-flash-lite');
    assert.equal(res.value, 'Complete recovered output.');
    assert.deepEqual(modelsTried, ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
  });
});
