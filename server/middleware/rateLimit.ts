import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../lib/errors.ts';

export class RateLimitError extends AppError {
  public readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    super(
      'Too many authentication requests. Please wait before trying again.',
      429,
      'RATE_LIMIT_EXCEEDED',
      { retryAfterSeconds }
    );
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

interface RateLimitBucket {
  timestamps: number[];
}

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
}

export function createRateLimiter(options: RateLimiterOptions) {
  const buckets = new Map<string, RateLimitBucket>();

  const middleware = (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const clientIp =
      req.ip ||
      req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
      'unknown';
    const key = `${options.keyPrefix}:${clientIp}`;

    const bucket = buckets.get(key) ?? { timestamps: [] };
    const windowStart = now - options.windowMs;
    bucket.timestamps = bucket.timestamps.filter((ts) => ts > windowStart);

    if (bucket.timestamps.length >= options.maxRequests) {
      const oldest = bucket.timestamps[0] ?? now;
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + options.windowMs - now) / 1000)
      );
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
      res.setHeader('X-RateLimit-Remaining', '0');
      buckets.set(key, bucket);
      next(new RateLimitError(retryAfterSeconds));
      return;
    }

    bucket.timestamps.push(now);
    buckets.set(key, bucket);

    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader(
      'X-RateLimit-Remaining',
      String(Math.max(0, options.maxRequests - bucket.timestamps.length))
    );
    next();
  };

  return Object.assign(middleware, {
    resetForTesting: () => buckets.clear(),
  });
}
