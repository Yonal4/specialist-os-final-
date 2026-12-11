import dotenv from 'dotenv';
import { z } from 'zod';
import { isStrongProductionSecret } from '../lib/crypto.ts';

dotenv.config({ quiet: true });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  APP_URL: z.string().default('http://localhost:3000'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  CORS_ORIGIN: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  IMAGE_PROVIDER_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300000).default(300000),
  MARKETING_IMAGE_STORAGE_DIR: z.string().optional(),
  BYTEPLUS_ARK_API_KEY: z.string().optional(),
  MARKETING_VIDEO_TIMEOUT_MS: z.coerce.number().int().min(60000).max(3600000).default(1200000),
  MARKETING_VIDEO_STORAGE_DIR: z.string().optional(),
  GOOGLE_CLOUD_PROJECT: z.string().optional(),
  GOOGLE_CLOUD_LOCATION: z.string().regex(/^[a-z0-9-]+$/).default('us-central1'),
  GOOGLE_CLOUD_SERVICE_ACCOUNT_JSON: z.string().optional(),
  GOOGLE_CLOUD_VIDEO_STORAGE_URI: z.string().optional(),
  AI_PROVIDER: z.enum(['gemini']).default('gemini'),
  AI_MODEL: z.string().trim().min(1).default('gemini-4-hydrogen'),
  AI_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(45000),
  SESSION_SECRET: z.string().optional(),
  INTEGRATIONS_ENCRYPTION_KEY: z.string().optional(),
  INTEGRATIONS_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(15000),
  SLACK_CLIENT_ID: z.string().optional(),
  SLACK_CLIENT_SECRET: z.string().optional(),
  SLACK_SIGNING_SECRET: z.string().optional(),
  SHOPIFY_CLIENT_ID: z.string().optional(),
  SHOPIFY_CLIENT_SECRET: z.string().optional(),
  DHL_API_KEY: z.string().optional(),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_PUBLISHABLE_KEY: z.string().optional(),
  STRIPE_PRICE_BUSINESS_MONTHLY: z.string().optional(),
  STRIPE_PRICE_BUSINESS_ANNUAL: z.string().optional(),
  STRIPE_PRICE_ENTERPRISE_MONTHLY: z.string().optional(),
  STRIPE_PRICE_ENTERPRISE_ANNUAL: z.string().optional(),
});

export type AppEnv = z.infer<typeof envSchema>;

export interface ProductionConfigValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function validateProductionConfig(
  rawEnv: Record<string, string | undefined> = process.env
): ProductionConfigValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!isStrongProductionSecret(rawEnv.SESSION_SECRET)) {
    errors.push(
      'SESSION_SECRET must be set to a non-placeholder secret with at least 32 characters.'
    );
  }
  if (!isStrongProductionSecret(rawEnv.INTEGRATIONS_ENCRYPTION_KEY)) {
    errors.push(
      'INTEGRATIONS_ENCRYPTION_KEY must be set to a non-placeholder key with at least 32 characters.'
    );
  }

  const appUrl = (rawEnv.APP_URL || '').trim();
  if (!appUrl) {
    errors.push('APP_URL must be configured for OAuth callbacks and Stripe redirects.');
  } else {
    try {
      const parsed = new URL(appUrl);
      if (
        parsed.protocol !== 'https:' &&
        parsed.hostname !== 'localhost' &&
        parsed.hostname !== '127.0.0.1'
      ) {
        errors.push('APP_URL must use https:// for non-local production deployments.');
      }
    } catch {
      errors.push('APP_URL must be a valid absolute URL.');
    }
  }

  const geminiKey = (rawEnv.GEMINI_API_KEY || '').trim();
  if (!geminiKey || geminiKey === 'MY_GEMINI_API_KEY') {
    errors.push('GEMINI_API_KEY must be configured with a valid server-side API key.');
  }

  const hasStripeSecret = Boolean(rawEnv.STRIPE_SECRET_KEY?.trim());
  const hasStripeWebhook = Boolean(rawEnv.STRIPE_WEBHOOK_SECRET?.trim());
  if (hasStripeSecret !== hasStripeWebhook) {
    errors.push(
      'Both STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET must be configured together.'
    );
  } else if (!hasStripeSecret) {
    warnings.push('Stripe billing secrets are unset; paid checkout upgrades are disabled.');
  }

  if (Boolean(rawEnv.SLACK_CLIENT_ID?.trim()) !== Boolean(rawEnv.SLACK_CLIENT_SECRET?.trim())) {
    errors.push('SLACK_CLIENT_ID and SLACK_CLIENT_SECRET must both be set when enabling Slack.');
  }
  if (Boolean(rawEnv.SHOPIFY_CLIENT_ID?.trim()) !== Boolean(rawEnv.SHOPIFY_CLIENT_SECRET?.trim())) {
    errors.push(
      'SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET must both be set when enabling Shopify.'
    );
  }

  if (rawEnv.CORS_ORIGIN?.trim() === '*') {
    errors.push('CORS_ORIGIN must never be set to wildcard "*" in production.');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

export function parseEnv(rawEnv: Record<string, string | undefined> = process.env): AppEnv {
  const parsed = envSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid server environment configuration: ${details}`);
  }
  return parsed.data;
}

export const env: AppEnv = parseEnv();
