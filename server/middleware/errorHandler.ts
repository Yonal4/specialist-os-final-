import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.ts';
import { AppError, NotFoundError } from '../lib/errors.ts';
import { logger, sanitizeLogUrl } from '../lib/logger.ts';
import { monitoringService } from '../services/monitoringService.ts';
import type { RequestWithId } from './requestLogger.ts';

export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(new NotFoundError(`API route not found: ${req.method} ${sanitizeLogUrl(req.originalUrl)}`));
}

function isMalformedJsonError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { type?: string; status?: number; statusCode?: number };
  return (
    err instanceof SyntaxError &&
    (candidate.type === 'entity.parse.failed' ||
      candidate.status === 400 ||
      candidate.statusCode === 400)
  );
}

export function errorHandler(
  err: unknown,
  req: RequestWithId,
  res: Response,
  _next: NextFunction
): void {
  const requestId = req.requestId || 'unknown';
  const safePath = sanitizeLogUrl(req.originalUrl || req.path || '/');

  if (isMalformedJsonError(err)) {
    logger.warn('Malformed JSON payload rejected', {
      requestId,
      method: req.method,
      path: safePath,
    });
    res.status(400).json({
      error: {
        code: 'INVALID_JSON',
        message: 'Request body contains malformed JSON.',
        requestId,
      },
    });
    return;
  }

  if (err instanceof AppError) {
    if (err.statusCode >= 500) {
      logger.error('Operational server error', {
        requestId,
        code: err.code,
        message: err.message,
      });
      monitoringService.recordError({
        requestId,
        code: err.code,
        statusCode: err.statusCode,
        method: req.method,
        path: safePath,
        message: err.message,
      });
    } else {
      logger.warn('Client request error', {
        requestId,
        code: err.code,
        statusCode: err.statusCode,
        message: err.message,
      });
    }

    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        requestId,
        ...(err.details ? { details: err.details } : {}),
      },
    });
    return;
  }

  const unexpectedMessage =
    err instanceof Error ? err.message : 'Unexpected server error';

  logger.error('Unhandled server exception', {
    requestId,
    path: safePath,
    message: unexpectedMessage,
    ...(env.NODE_ENV === 'development' && err instanceof Error
      ? { stack: err.stack }
      : {}),
  });

  monitoringService.recordError({
    requestId,
    code: 'INTERNAL_SERVER_ERROR',
    statusCode: 500,
    method: req.method,
    path: safePath,
    message: env.NODE_ENV === 'production' ? 'Unhandled server exception' : unexpectedMessage,
    isUnhandled: true,
  });

  res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message:
        env.NODE_ENV === 'production'
          ? 'An unexpected error occurred'
          : unexpectedMessage,
      requestId,
    },
  });
}
