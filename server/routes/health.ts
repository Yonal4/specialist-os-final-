import { Router } from 'express';
import { env, validateProductionConfig } from '../config/env.ts';
import { getDatabaseMetadata, MIGRATIONS } from '../db/migrations/index.ts';
import { ValidationError } from '../lib/errors.ts';
import {
  requireAuth,
  requireVerifiedEmail,
  type AuthRequest,
} from '../middleware/auth.ts';
import { monitoringService } from '../services/monitoringService.ts';
import { teamStore } from '../services/teamStore.ts';

export const healthRouter = Router();

healthRouter.get('/health', (_req, res) => {
  const dbMeta = getDatabaseMetadata();
  const latestMigration = MIGRATIONS[MIGRATIONS.length - 1];
  const prodCheck =
    env.NODE_ENV === 'production'
      ? validateProductionConfig(process.env)
      : { valid: true, errors: [], warnings: [] };

  res.status(200).json({
    status: dbMeta.configured && prodCheck.valid ? 'ok' : 'degraded',
    service: 'specialist-os-api',
    environment: env.NODE_ENV,
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    database: {
      provider: dbMeta.provider,
      configured: dbMeta.configured,
      // Do not expose raw GCP project/database identifiers on unauthenticated health endpoint
      projectId: null,
      databaseId: null,
    },
    migrations: {
      count: MIGRATIONS.length,
      latestVersion: latestMigration?.version ?? null,
    },
  });
});

healthRouter.get('/health/live', (_req, res) => {
  res.status(200).json({
    status: 'alive',
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

healthRouter.get('/health/ready', (_req, res) => {
  const dbMeta = getDatabaseMetadata();
  const latestMigration = MIGRATIONS[MIGRATIONS.length - 1];
  const prodValidation = validateProductionConfig(process.env);
  const ready =
    dbMeta.configured &&
    (env.NODE_ENV !== 'production' || prodValidation.valid);

  res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'not_ready',
    environment: env.NODE_ENV,
    checks: {
      databaseConfigured: dbMeta.configured,
      migrationsCount: MIGRATIONS.length,
      latestMigration: latestMigration?.version ?? null,
      productionConfigValid:
        env.NODE_ENV === 'production' ? prodValidation.valid : true,
    },
    ...(env.NODE_ENV !== 'production'
      ? {}
      : { errorCount: prodValidation.errors.length }),
    timestamp: new Date().toISOString(),
  });
});

healthRouter.get('/v1/system/foundation', (_req, res) => {
  const dbMeta = getDatabaseMetadata();

  res.status(200).json({
    product: 'Specialist OS',
    apiVersion: 'v1',
    multiTenant: {
      isolationMode: 'organization-scoped',
      tenantKey: 'organizationId',
    },
    databaseConfigured: dbMeta.configured,
    modules: {
      auth: 'active',
      companyWorkspace: 'active',
      aiWorkspace: 'active',
      aiOrchestrator: 'active',
      aiAgents: 'active',
      knowledgeHub: 'active',
      documentIntelligence: 'active',
      approvals: 'active',
      workflows: 'active',
      team: 'active',
      analytics: 'active',
      activity: 'active',
      billing: 'active',
      integrations: 'active',
      salesCustomers: 'active',
    },
  });
});

healthRouter.get(
  '/v1/system/metrics',
  requireAuth,
  requireVerifiedEmail,
  (req: AuthRequest, res) => {
    const organizationId = String(req.query.organizationId || '').trim();
    if (!organizationId) {
      throw new ValidationError('organizationId query parameter is required.');
    }

    teamStore.assertPermission(
      organizationId,
      req.authUser!.uid,
      'audit:view',
      'You do not have permission to view system metrics.'
    );

    const dbMeta = getDatabaseMetadata();
    const prodConfig = validateProductionConfig(process.env);
    const snapshot = monitoringService.getSnapshot();

    res.status(200).json({
      organizationId,
      environment: env.NODE_ENV,
      database: dbMeta,
      migrations: {
        count: MIGRATIONS.length,
        latestVersion: MIGRATIONS[MIGRATIONS.length - 1]?.version ?? null,
      },
      monitoring: snapshot,
      configDiagnostics: {
        productionReady: prodConfig.valid,
        errors: prodConfig.errors,
        warnings: prodConfig.warnings,
        providersConfigured: {
          gemini: Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
          stripe: Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET),
          slack: Boolean(env.SLACK_CLIENT_ID && env.SLACK_CLIENT_SECRET),
          shopify: Boolean(env.SHOPIFY_CLIENT_ID && env.SHOPIFY_CLIENT_SECRET),
          dhl: Boolean(env.DHL_API_KEY),
        },
      },
    });
  }
);
