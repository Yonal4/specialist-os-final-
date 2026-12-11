import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { z } from 'zod';
import { parseEnv } from '../../server/config/env.ts';
import { attachFinalErrorHandlers, createApiApp } from '../../server/app.ts';
import { runSchemaMigrations } from '../../server/db/migrations/index.ts';
import { AppError, TenantIsolationError } from '../../server/lib/errors.ts';
import { redactSensitive } from '../../server/lib/logger.ts';
import {
  assertOrganizationAccess,
  scopeRecordToOrganization,
  type TenantContext,
} from '../../server/lib/tenant.ts';
import { validateBody } from '../../server/middleware/validate.ts';

describe('Specialist OS Backend Foundation', () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    const app = createApiApp();

    // Test route exercising Zod validation middleware
    app.post(
      '/api/test-validate',
      validateBody(
        z.object({
          name: z.string().min(2),
        })
      ),
      (req, res) => {
        res.status(200).json({ ok: true, name: req.body.name });
      }
    );

    // Test route exercising centralized error handling
    app.get('/api/test-error', () => {
      throw new AppError('Simulated operational failure', 422, 'TEST_FAILURE');
    });

    attachFinalErrorHandlers(app);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (address && typeof address === 'object') {
          baseUrl = `http://127.0.0.1:${address.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('GET /api/health returns healthy status with database and migration metadata', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.ok(res.headers.get('x-request-id'));

    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.service, 'specialist-os-api');
    assert.equal(body.database.provider, 'firestore');
    assert.equal(body.database.configured, true);
    assert.equal(body.migrations.latestVersion, '015');
  });

  it('GET /api/v1/system/foundation reports multi-tenant foundation state', async () => {
    const res = await fetch(`${baseUrl}/api/v1/system/foundation`);
    assert.equal(res.status, 200);

    const body = await res.json();
    assert.equal(body.product, 'Specialist OS');
    assert.equal(body.apiVersion, 'v1');
    assert.equal(body.modules.workflows, 'active');
    assert.equal(body.modules.team, 'active');
    assert.equal(body.modules.analytics, 'active');
    assert.equal(body.modules.activity, 'active');
    assert.equal(body.modules.billing, 'active');
    assert.equal(body.modules.salesCustomers, 'active');
    assert.equal(body.multiTenant.isolationMode, 'organization-scoped');
    assert.equal(body.multiTenant.tenantKey, 'organizationId');
  });

  it('returns centralized 404 JSON error for unknown /api routes', async () => {
    const res = await fetch(`${baseUrl}/api/non-existent-endpoint`);
    assert.equal(res.status, 404);

    const body = await res.json();
    assert.equal(body.error.code, 'NOT_FOUND');
    assert.ok(body.error.requestId);
  });

  it('validates request payloads with Zod and returns 400 VALIDATION_ERROR on invalid body', async () => {
    const invalidRes = await fetch(`${baseUrl}/api/test-validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'A' }),
    });
    assert.equal(invalidRes.status, 400);
    const invalidBody = await invalidRes.json();
    assert.equal(invalidBody.error.code, 'VALIDATION_ERROR');
    assert.ok(Array.isArray(invalidBody.error.details));

    const validRes = await fetch(`${baseUrl}/api/test-validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Acme Trading' }),
    });
    assert.equal(validRes.status, 200);
    const validBody = await validRes.json();
    assert.equal(validBody.name, 'Acme Trading');
  });

  it('handles AppError instances via centralized error middleware', async () => {
    const res = await fetch(`${baseUrl}/api/test-error`);
    assert.equal(res.status, 422);

    const body = await res.json();
    assert.equal(body.error.code, 'TEST_FAILURE');
    assert.equal(body.error.message, 'Simulated operational failure');
  });

  it('enforces multi-tenant organization isolation boundaries', () => {
    const ctx: TenantContext = {
      organizationId: 'org_acme',
      userId: 'user_123',
      role: 'admin',
    };

    assert.doesNotThrow(() => assertOrganizationAccess(ctx, 'org_acme'));
    assert.throws(
      () => assertOrganizationAccess(ctx, 'org_other'),
      TenantIsolationError
    );

    const scoped = scopeRecordToOrganization(ctx, { title: 'Test record' });
    assert.equal(scoped.organizationId, 'org_acme');
    assert.equal(scoped.title, 'Test record');
  });

  it('redacts sensitive fields in structured logs', () => {
    const sanitized = redactSensitive({
      requestId: 'req-1',
      apiKey: 'super-secret',
      nested: { password: '123', safe: 'ok' },
    }) as Record<string, unknown>;

    assert.equal(sanitized.apiKey, '[REDACTED]');
    assert.deepEqual(sanitized.nested, { password: '[REDACTED]', safe: 'ok' });
  });

  it('validates environment variables and rejects invalid ports', () => {
    const valid = parseEnv({ NODE_ENV: 'test', PORT: '3000', LOG_LEVEL: 'warn' });
    assert.equal(valid.PORT, 3000);
    assert.equal(valid.NODE_ENV, 'test');

    assert.throws(() => parseEnv({ PORT: '99999' }));
  });

  it('verifies schema migrations against firebase-blueprint.json', () => {
    const result = runSchemaMigrations();
    assert.equal(result.latestVersion, '015');
    assert.ok(result.appliedVersions.includes('001'));
    assert.ok(result.appliedVersions.includes('002'));
    assert.ok(result.appliedVersions.includes('003'));
    assert.ok(result.appliedVersions.includes('004'));
    assert.ok(result.appliedVersions.includes('005'));
    assert.ok(result.appliedVersions.includes('006'));
    assert.ok(result.appliedVersions.includes('007'));
    assert.ok(result.appliedVersions.includes('008'));
    assert.ok(result.appliedVersions.includes('009'));
    assert.ok(result.appliedVersions.includes('010'));
    assert.ok(result.appliedVersions.includes('011'));
    assert.ok(result.appliedVersions.includes('012'));
    assert.ok(result.appliedVersions.includes('013'));
    assert.ok(result.appliedVersions.includes('014'));
    assert.ok(result.appliedVersions.includes('015'));
  });
});
