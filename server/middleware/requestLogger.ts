import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { logger, sanitizeLogUrl } from '../lib/logger.ts';
import { monitoringService } from '../services/monitoringService.ts';

export interface RequestWithId extends Request {
  requestId?: string;
}

export function requestLogger(req: RequestWithId, res: Response, next: NextFunction): void {
  const incomingId = req.header('x-request-id');
  const requestId =
    incomingId && /^[a-zA-Z0-9_-]{4,64}$/.test(incomingId)
      ? incomingId
      : crypto.randomUUID();

  req.requestId = requestId;
  res.setHeader('x-request-id', requestId);

  const startedAt = performance.now();

  res.on('finish', () => {
    const rawPath = req.originalUrl || req.path || '';
    if (!rawPath.startsWith('/api')) return;
    const durationMs = Number((performance.now() - startedAt).toFixed(2));
    const safePath = sanitizeLogUrl(rawPath);

    monitoringService.recordHttpRequest({
      path: rawPath,
      statusCode: res.statusCode,
      durationMs,
    });

    logger.info('HTTP request completed', {
      requestId,
      method: req.method,
      path: safePath,
      statusCode: res.statusCode,
      durationMs,
    });
  });

  next();
}
