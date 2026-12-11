import type { ModelPricingEntry } from './types.ts';

export const MODEL_PRICING_SCHEDULE: ModelPricingEntry[] = [
  {
    model: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    inputUsdPer1M: 0.15,
    outputUsdPer1M: 0.6,
  },
  {
    model: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite',
    inputUsdPer1M: 0.075,
    outputUsdPer1M: 0.3,
  },
  {
    model: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash',
    inputUsdPer1M: 0.15,
    outputUsdPer1M: 0.6,
  },
  {
    model: 'gemini-2.5-pro',
    label: 'Gemini 2.5 Pro',
    inputUsdPer1M: 1.25,
    outputUsdPer1M: 10.0,
  },
  {
    model: 'gemini-2.0-flash',
    label: 'Gemini 2.0 Flash',
    inputUsdPer1M: 0.1,
    outputUsdPer1M: 0.4,
  },
  {
    model: 'gemini-1.5-pro',
    label: 'Gemini 1.5 Pro',
    inputUsdPer1M: 1.25,
    outputUsdPer1M: 5.0,
  },
  {
    model: 'gemini-1.5-flash',
    label: 'Gemini 1.5 Flash',
    inputUsdPer1M: 0.075,
    outputUsdPer1M: 0.3,
  },
];

const DEFAULT_FALLBACK_RATES = {
  inputUsdPer1M: 0.15,
  outputUsdPer1M: 0.6,
};

export function resolveModelPricing(modelName: string): {
  inputUsdPer1M: number;
  outputUsdPer1M: number;
} {
  const normalized = (modelName || '').trim().toLowerCase();
  if (!normalized) {
    return DEFAULT_FALLBACK_RATES;
  }

  const exact = MODEL_PRICING_SCHEDULE.find((entry) => entry.model === normalized);
  if (exact) {
    return {
      inputUsdPer1M: exact.inputUsdPer1M,
      outputUsdPer1M: exact.outputUsdPer1M,
    };
  }

  if (normalized.includes('pro')) {
    return { inputUsdPer1M: 1.25, outputUsdPer1M: 10.0 };
  }
  if (normalized.includes('lite')) {
    return { inputUsdPer1M: 0.075, outputUsdPer1M: 0.3 };
  }
  return DEFAULT_FALLBACK_RATES;
}

export function roundUsd(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function estimateModelCostUsd(params: {
  model: string;
  provider?: string;
  promptTokens: number;
  completionTokens: number;
}): number {
  const prompt = Math.max(0, Number(params.promptTokens) || 0);
  const completion = Math.max(0, Number(params.completionTokens) || 0);
  if (prompt === 0 && completion === 0) return 0;

  const rates = resolveModelPricing(params.model);
  const raw =
    (prompt / 1_000_000) * rates.inputUsdPer1M +
    (completion / 1_000_000) * rates.outputUsdPer1M;
  return roundUsd(raw);
}
