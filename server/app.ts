import express, { type Express } from 'express';
import { env } from './config/env.ts';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.ts';
import { requestLogger } from './middleware/requestLogger.ts';
import { apiRouter } from './routes/index.ts';

function resolveAllowedCorsOrigins(): Set<string> {
  const allowed = new Set<string>();
  const rawList = [
    ...(env.CORS_ORIGIN ? env.CORS_ORIGIN.split(',') : []),
    env.APP_URL,
  ];
  for (const item of rawList) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    try {
      allowed.add(new URL(trimmed).origin);
    } catch {
      // Ignore malformed origin
    }
  }
  return allowed;
}

export function createApiApp(): Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    if (env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    const allowedOrigins = resolveAllowedCorsOrigins();
    const requestOrigin = req.header('origin');
    if (requestOrigin && allowedOrigins.has(requestOrigin)) {
      res.setHeader('Access-Control-Allow-Origin', requestOrigin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type,Authorization,X-Request-Id,X-Requested-With,X-Workspace-Access-Token,X-Google-Access-Token'
      );
      res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id');
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  });

  const defaultJsonParser = express.json({
    limit: '1mb',
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
    },
  });
  const largeUploadJsonParser = express.json({ limit: '12mb' });

  app.use((req, res, next) => {
    if (
      req.path.startsWith('/api/v1/ai') ||
      req.path.startsWith('/api/v1/documents') ||
      req.path.startsWith('/api/v1/knowledge') ||
      (req.path.startsWith('/api/v1/marketing/images') || req.path.startsWith('/api/v1/marketing/videos'))
    ) {
      largeUploadJsonParser(req, res, next);
      return;
    }
    defaultJsonParser(req, res, next);
  });

  app.use(requestLogger);

  app.use('/api', apiRouter);

  return app;
}

export function attachFinalErrorHandlers(app: Express): void {
  app.use('/api', notFoundHandler);
  app.use('/api', errorHandler);
  app.use(errorHandler);
}
