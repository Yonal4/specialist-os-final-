import { logger } from '../lib/logger.ts';
import { runSchemaMigrations } from './migrations/index.ts';

try {
  const result = runSchemaMigrations();
  logger.info('Database migration check completed successfully', {
    latestVersion: result.latestVersion,
    appliedCount: result.appliedVersions.length,
  });
} catch (error) {
  logger.error('Database migration check failed', {
    message: error instanceof Error ? error.message : String(error),
  });
  process.exitCode = 1;
}
