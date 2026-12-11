import express from 'express';
import type http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { attachFinalErrorHandlers, createApiApp } from './server/app.ts';
import { env, validateProductionConfig } from './server/config/env.ts';
import { runSchemaMigrations } from './server/db/migrations/index.ts';
import { logger } from './server/lib/logger.ts';
import { monitoringService } from './server/services/monitoringService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  if (env.NODE_ENV === 'production') {
    const prodCheck = validateProductionConfig(process.env);
    if (!prodCheck.valid) {
      logger.error('Production configuration validation reported issues', {
        errors: prodCheck.errors,
        warnings: prodCheck.warnings,
      });
    } else if (prodCheck.warnings.length > 0) {
      logger.warn('Production configuration warnings', {
        warnings: prodCheck.warnings,
      });
    }
  }

  try {
    runSchemaMigrations();
  } catch (err) {
    logger.warn('Schema migration verification notice', {
      message: err instanceof Error ? err.message : String(err),
    });
  }

  const app = createApiApp();

  if (env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        etag: true,
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          } else if (filePath.endsWith('sitemap.xml')) {
            res.setHeader('Content-Type', 'application/xml; charset=utf-8');
            res.setHeader('Cache-Control', 'public, max-age=3600');
          } else if (filePath.endsWith('robots.txt')) {
            res.setHeader('Content-Type', 'text/plain; charset=utf-8');
            res.setHeader('Cache-Control', 'public, max-age=3600');
          } else if (filePath.endsWith('favicon.svg')) {
            res.setHeader('Content-Type', 'image/svg+xml');
            res.setHeader('Cache-Control', 'public, max-age=86400');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/api')) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  attachFinalErrorHandlers(app);

  const server: http.Server = app.listen(env.PORT, '0.0.0.0', () => {
    logger.info('Specialist OS server listening', {
      port: env.PORT,
      environment: env.NODE_ENV,
    });
  });

  const gracefulShutdown = (signal: string) => {
    logger.info('Shutdown signal received; closing HTTP server gracefully', { signal });
    server.close((err) => {
      if (err) {
        logger.error('Error while closing HTTP server', { message: err.message });
        process.exit(1);
      }
      logger.info('HTTP server closed cleanly');
      process.exit(0);
    });
    setTimeout(() => {
      logger.error('Forced shutdown after graceful drain timeout');
      process.exit(1);
    }, 10000).unref();
  };

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));

  process.on('unhandledRejection', (reason) => {
    const message = reason instanceof Error ? reason.message : String(reason);
    logger.error('Unhandled promise rejection', { message });
    monitoringService.recordError({
      requestId: 'process',
      code: 'UNHANDLED_REJECTION',
      statusCode: 500,
      message,
      isUnhandled: true,
    });
  });

  process.on('uncaughtException', (err) => {
    logger.error('Uncaught exception', { message: err.message });
    monitoringService.recordError({
      requestId: 'process',
      code: 'UNCAUGHT_EXCEPTION',
      statusCode: 500,
      message: err.message,
      isUnhandled: true,
    });
    gracefulShutdown('UNCAUGHT_EXCEPTION');
  });
}

startServer().catch((err) => {
  logger.error('Failed to start Specialist OS server', {
    message: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
