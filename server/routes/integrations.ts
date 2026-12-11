import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { env } from '../config/env.ts';
import { signJsonState, verifySignedJsonState } from '../lib/crypto.ts';
import { ForbiddenError, ValidationError } from '../lib/errors.ts';
import {
  buildShopifyOAuthUrl,
  buildSlackOAuthUrl,
  exchangeShopifyCode,
  exchangeSlackCode,
  isSupportedProviderId,
  normalizeShopifyDomain,
  verifyShopifyCallbackHmac,
  verifyShopifyWebhookSignature,
  verifySlackWebhookSignature,
} from '../lib/integrations/providers.ts';
import { getIntegrationProvider } from '../lib/integrations/registry.ts';
import {
  IntegrationNotConfiguredError,
  type IntegrationProviderId,
} from '../lib/integrations/types.ts';
import {
  getWorkspaceAccessToken,
  requireAuth,
  requireVerifiedEmail,
  type AuthRequest,
} from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { validateBody } from '../middleware/validate.ts';
import {
  connectIntegrationService,
  decideIntegrationApprovalService,
  executeIntegrationActionService,
} from '../services/integrationExecution.ts';
import { integrationStore } from '../services/integrationStore.ts';
import { teamStore } from '../services/teamStore.ts';

export const integrationsRouter = Router();

export const integrationsOauthRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 40,
  keyPrefix: 'integrations-oauth',
});

export const integrationsActionRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 60,
  keyPrefix: 'integrations-action',
});

export const integrationsWebhookRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 120,
  keyPrefix: 'integrations-webhook',
});

const connectSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  consentAccepted: z.boolean(),
  accountReference: z.string().trim().max(160).optional(),
  testTrackingNumber: z.string().trim().max(40).optional(),
});

const disconnectSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
});

const executeActionSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  input: z.record(z.string(), z.unknown()).optional(),
});

const approvalDecisionSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  decision: z.enum(['approve', 'decline']),
  decisionNote: z.string().trim().max(500).optional(),
});

interface OAuthStatePayload {
  nonce: string;
  organizationId: string;
  userId: string;
  providerId: IntegrationProviderId;
  shopDomain?: string;
  exp: number;
}

function parseProviderParam(raw: string | string[] | undefined): IntegrationProviderId {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (!val || !isSupportedProviderId(val)) {
    throw new ValidationError('Unsupported integration provider.');
  }
  return val;
}

function asyncHandler(
  fn: (req: AuthRequest, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    void fn(req, res, next).catch(next);
  };
}

function resolveOAuthPopupTargetOrigin(): string {
  try {
    return new URL(env.APP_URL).origin;
  } catch {
    return '';
  }
}

export function renderOAuthPopupHtml(payload: {
  ok: boolean;
  providerId: IntegrationProviderId;
  organizationId?: string;
  message: string;
}): string {
  const safeJson = JSON.stringify({
    type: 'SOS_INTEGRATION_OAUTH_RESULT',
    ok: payload.ok,
    providerId: payload.providerId,
    organizationId: payload.organizationId || '',
    message: payload.message,
  })
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');

  const targetOriginJson = JSON.stringify(resolveOAuthPopupTargetOrigin()).replace(
    /</g,
    '\\u003c'
  );

  const safeTitle = payload.ok ? 'Integration Connected' : 'Authorization Failed';
  const safeBody = payload.message
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';" />
  <title>${safeTitle} · Specialist OS</title>
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      font-family: "Plus Jakarta Sans", Inter, system-ui, sans-serif;
      background: #F8F9FF;
      color: #17172B;
      padding: 20px;
    }
    .card {
      max-width: 420px;
      width: 100%;
      padding: 24px;
      border-radius: 20px;
      background: rgba(255,255,255,0.88);
      border: 1px solid rgba(255,255,255,0.9);
      box-shadow: 0 18px 40px rgba(112, 71, 245, 0.14);
      text-align: center;
    }
    h1 { font-size: 18px; margin: 0 0 8px; }
    p { font-size: 14px; color: #777A96; margin: 0 0 16px; line-height: 1.5; }
    button {
      border: 0;
      border-radius: 99px;
      padding: 10px 18px;
      font: inherit;
      font-weight: 600;
      font-size: 13px;
      color: #fff;
      background: linear-gradient(135deg, #7047F5, #438BFF);
      cursor: pointer;
    }
  </style>
</head>
<body>
  <div class="card">
    <h1>${safeTitle}</h1>
    <p>${safeBody}</p>
    <button type="button" onclick="window.close()">Close window</button>
  </div>
  <script>
    (function () {
      var payload = ${safeJson};
      var configuredOrigin = ${targetOriginJson};
      var targetOrigin = configuredOrigin || window.location.origin;
      try {
        if (window.opener && !window.opener.closed && targetOrigin && targetOrigin !== 'null') {
          window.opener.postMessage(payload, targetOrigin);
        }
      } catch (e) {}
      if (payload.ok) {
        setTimeout(function () { window.close(); }, 350);
      }
    })();
  </script>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Public OAuth Callback (Browser Redirect from 3P Provider)
// ---------------------------------------------------------------------------
integrationsRouter.get(
  [
    '/v1/integrations/oauth/:providerId/callback',
    '/v1/integrations/oauth/:providerId/callback/',
  ],
  integrationsOauthRateLimiter,
  async (req: Request, res: Response) => {
    let providerId: IntegrationProviderId = 'slack';
    try {
      providerId = parseProviderParam(req.params.providerId);
    } catch {
      res
        .status(400)
        .type('html')
        .send(
          renderOAuthPopupHtml({
            ok: false,
            providerId: 'slack',
            message: 'Unsupported integration provider.',
          })
        );
      return;
    }

    const queryError = typeof req.query.error === 'string' ? req.query.error : '';
    const stateParam = typeof req.query.state === 'string' ? req.query.state : '';
    const code = typeof req.query.code === 'string' ? req.query.code : '';

    if (queryError) {
      res
        .status(400)
        .type('html')
        .send(
          renderOAuthPopupHtml({
            ok: false,
            providerId,
            message: `Authorization was cancelled or denied (${queryError}).`,
          })
        );
      return;
    }

    if (!stateParam || !code) {
      res
        .status(400)
        .type('html')
        .send(
          renderOAuthPopupHtml({
            ok: false,
            providerId,
            message: 'Missing authorization code or state parameter.',
          })
        );
      return;
    }

    const decodedState = verifySignedJsonState<OAuthStatePayload>(stateParam);
    if (!decodedState || decodedState.providerId !== providerId) {
      res
        .status(400)
        .type('html')
        .send(
          renderOAuthPopupHtml({
            ok: false,
            providerId,
            message: 'Invalid or tampered OAuth state signature.',
          })
        );
      return;
    }

    const pendingNonce = integrationStore.consumeOAuthNonce(
      decodedState.nonce,
      providerId
    );
    if (
      !pendingNonce ||
      pendingNonce.organizationId !== decodedState.organizationId ||
      pendingNonce.userId !== decodedState.userId
    ) {
      res
        .status(400)
        .type('html')
        .send(
          renderOAuthPopupHtml({
            ok: false,
            providerId,
            organizationId: decodedState.organizationId,
            message: 'OAuth session expired or already used. Please restart the connection.',
          })
        );
      return;
    }

    try {
      teamStore.assertPermission(
        decodedState.organizationId,
        decodedState.userId,
        'integrations:manage',
        'You do not have permission to manage integrations in this organization.'
      );

      if (providerId === 'slack') {
        const exchanged = await exchangeSlackCode(code);
        integrationStore.saveConnection({
          organizationId: decodedState.organizationId,
          providerId: 'slack',
          userId: decodedState.userId,
          accountLabel: exchanged.accountLabel,
          externalAccountId: exchanged.externalAccountId,
          scopes: exchanged.scopes,
          consentAccepted: true,
          credentials: exchanged.credentials,
          persistCredentials: true,
        });
      } else if (providerId === 'shopify') {
        const flatQuery: Record<string, string | undefined> = {};
        for (const [k, v] of Object.entries(req.query)) {
          flatQuery[k] = typeof v === 'string' ? v : undefined;
        }
        if (!verifyShopifyCallbackHmac(flatQuery)) {
          throw new ForbiddenError('Shopify callback HMAC signature verification failed.');
        }
        const shopDomain = normalizeShopifyDomain(
          (typeof req.query.shop === 'string' ? req.query.shop : '') ||
            decodedState.shopDomain ||
            ''
        );
        const exchanged = await exchangeShopifyCode(shopDomain, code);
        integrationStore.saveConnection({
          organizationId: decodedState.organizationId,
          providerId: 'shopify',
          userId: decodedState.userId,
          accountLabel: exchanged.accountLabel,
          accountEmail: exchanged.accountEmail,
          externalAccountId: exchanged.externalAccountId,
          scopes: exchanged.scopes,
          consentAccepted: true,
          credentials: exchanged.credentials,
          persistCredentials: true,
        });
      } else {
        throw new ValidationError('This integration does not use popup OAuth callback.');
      }

      res
        .status(200)
        .type('html')
        .send(
          renderOAuthPopupHtml({
            ok: true,
            providerId,
            organizationId: decodedState.organizationId,
            message: `${getIntegrationProvider(providerId).name} is now connected. Returning to Specialist OS…`,
          })
        );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to complete integration OAuth flow.';
      res
        .status(400)
        .type('html')
        .send(
          renderOAuthPopupHtml({
            ok: false,
            providerId,
            organizationId: decodedState.organizationId,
            message: msg,
          })
        );
    }
  }
);

// ---------------------------------------------------------------------------
// Public Provider Webhooks (Verified strictly via HMAC Signatures)
// ---------------------------------------------------------------------------
integrationsRouter.post(
  '/v1/integrations/webhooks/:providerId',
  integrationsWebhookRateLimiter,
  (req: Request, res: Response) => {
    const providerId = parseProviderParam(req.params.providerId);
    const rawBody =
      (req as Request & { rawBody?: Buffer }).rawBody ||
      Buffer.from(JSON.stringify(req.body || {}), 'utf8');

    if (providerId === 'slack') {
      const valid = verifySlackWebhookSignature({
        rawBody,
        timestampHeader: req.header('x-slack-request-timestamp'),
        signatureHeader: req.header('x-slack-signature'),
      });
      if (!valid) {
        throw new ForbiddenError('Invalid Slack webhook signature.');
      }

      const body = (req.body || {}) as {
        type?: string;
        challenge?: string;
        team_id?: string;
        event?: { type?: string };
      };
      if (body.type === 'url_verification' && typeof body.challenge === 'string') {
        res.status(200).json({ challenge: body.challenge });
        return;
      }

      const matches = integrationStore.findOrganizationsByExternalAccount(
        'slack',
        body.team_id || ''
      );
      for (const conn of matches) {
        integrationStore.appendLog({
          organizationId: conn.organizationId,
          providerId: 'slack',
          actorUserId: 'webhook',
          eventType: 'webhook_received',
          status: 'success',
          message: `Verified Slack webhook event (${body.event?.type || body.type || 'event'}).`,
        });
      }
      res.status(200).json({ received: true, matchedOrganizations: matches.length });
      return;
    }

    if (providerId === 'shopify') {
      const valid = verifyShopifyWebhookSignature({
        rawBody,
        hmacHeader: req.header('x-shopify-hmac-sha256'),
      });
      if (!valid) {
        throw new ForbiddenError('Invalid Shopify webhook HMAC signature.');
      }

      const shopDomain = req.header('x-shopify-shop-domain') || '';
      const topic = req.header('x-shopify-topic') || 'webhook';
      const matches = integrationStore.findOrganizationsByExternalAccount(
        'shopify',
        shopDomain
      );
      for (const conn of matches) {
        integrationStore.appendLog({
          organizationId: conn.organizationId,
          providerId: 'shopify',
          actorUserId: 'webhook',
          eventType: 'webhook_received',
          status: 'success',
          message: `Verified Shopify webhook "${topic}" from ${shopDomain}.`,
        });
      }
      res.status(200).json({ received: true, matchedOrganizations: matches.length });
      return;
    }

    throw new ValidationError(`Webhooks are not supported for ${providerId}.`);
  }
);

// ---------------------------------------------------------------------------
// Authenticated, Organization-Scoped Endpoints
// ---------------------------------------------------------------------------
integrationsRouter.use('/v1/integrations', requireAuth, requireVerifiedEmail);

integrationsRouter.get('/v1/integrations', (req: AuthRequest, res: Response) => {
  const organizationId = String(req.query.organizationId || '').trim();
  if (!organizationId) {
    throw new ValidationError('organizationId query parameter is required.');
  }
  teamStore.assertPermission(
    organizationId,
    req.authUser!.uid,
    'integrations:view',
    'You do not have permission to view integrations in this organization.'
  );
  const integrations = integrationStore.listMarketplace(organizationId);
  res.status(200).json({ organizationId, integrations });
});

integrationsRouter.get('/v1/integrations/logs', (req: AuthRequest, res: Response) => {
  const organizationId = String(req.query.organizationId || '').trim();
  if (!organizationId) {
    throw new ValidationError('organizationId query parameter is required.');
  }
  teamStore.assertPermission(
    organizationId,
    req.authUser!.uid,
    'integrations:view',
    'You do not have permission to view integration logs.'
  );
  const providerQuery = req.query.providerId
    ? parseProviderParam(String(req.query.providerId))
    : undefined;
  const logs = integrationStore.listLogs(organizationId, providerQuery);
  res.status(200).json({ organizationId, logs });
});

integrationsRouter.get(
  '/v1/integrations/approvals',
  (req: AuthRequest, res: Response) => {
    const organizationId = String(req.query.organizationId || '').trim();
    if (!organizationId) {
      throw new ValidationError('organizationId query parameter is required.');
    }
    teamStore.assertPermission(
      organizationId,
      req.authUser!.uid,
      'integrations:view',
      'You do not have permission to view integration approvals.'
    );
    const approvals = integrationStore.listApprovals(organizationId);
    res.status(200).json({ organizationId, approvals });
  }
);

integrationsRouter.post(
  '/v1/integrations/approvals/:approvalId/decision',
  integrationsActionRateLimiter,
  validateBody(approvalDecisionSchema),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const approvalId = Array.isArray(req.params.approvalId)
      ? req.params.approvalId[0]
      : req.params.approvalId;
    const { organizationId, decision, decisionNote } = req.body as z.infer<
      typeof approvalDecisionSchema
    >;

    teamStore.assertPermission(
      organizationId,
      req.authUser!.uid,
      'approvals:review_high_risk',
      'High-risk approval permission ("approvals:review_high_risk") is required to decide external integration actions.'
    );
    const googleAccessToken = getWorkspaceAccessToken(req);

    const result = await decideIntegrationApprovalService({
      organizationId,
      approvalId,
      reviewerUserId: req.authUser!.uid,
      decision,
      decisionNote,
      googleAccessToken,
    });

    res.status(200).json(result);
  })
);

integrationsRouter.get(
  '/v1/integrations/:providerId',
  (req: AuthRequest, res: Response) => {
    const organizationId = String(req.query.organizationId || '').trim();
    if (!organizationId) {
      throw new ValidationError('organizationId query parameter is required.');
    }
    const providerId = parseProviderParam(req.params.providerId);
    teamStore.assertPermission(
      organizationId,
      req.authUser!.uid,
      'integrations:view',
      'You do not have permission to view integration details.'
    );
    const item = integrationStore.getMarketplaceItem(organizationId, providerId);
    const logs = integrationStore.listLogs(organizationId, providerId).slice(0, 25);
    res.status(200).json({ ...item, logs });
  }
);

integrationsRouter.get(
  '/v1/integrations/:providerId/oauth/url',
  integrationsOauthRateLimiter,
  (req: AuthRequest, res: Response) => {
    const organizationId = String(req.query.organizationId || '').trim();
    if (!organizationId) {
      throw new ValidationError('organizationId query parameter is required.');
    }
    const consentAccepted = String(req.query.consentAccepted || '') === 'true';
    if (!consentAccepted) {
      throw new ValidationError('Explicit user consent is required before starting OAuth.');
    }

    const providerId = parseProviderParam(req.params.providerId);
    const provider = getIntegrationProvider(providerId);
    if (!provider.serverConfigured) {
      throw new IntegrationNotConfiguredError(provider.name, provider.missingEnvVars);
    }

    teamStore.assertPermission(
      organizationId,
      req.authUser!.uid,
      'integrations:manage',
      'You do not have permission to connect integrations.'
    );

    let shopDomain: string | undefined;
    if (providerId === 'shopify') {
      const rawShop = String(req.query.shop || '').trim();
      shopDomain = normalizeShopifyDomain(rawShop);
    }

    const nonceEntry = integrationStore.issueOAuthNonce({
      organizationId,
      userId: req.authUser!.uid,
      providerId,
      shopDomain,
    });

    const state = signJsonState<OAuthStatePayload>({
      nonce: nonceEntry.nonce,
      organizationId,
      userId: req.authUser!.uid,
      providerId,
      shopDomain,
      exp: nonceEntry.expiresAtMs,
    });

    const url =
      providerId === 'slack'
        ? buildSlackOAuthUrl(state)
        : providerId === 'shopify'
          ? buildShopifyOAuthUrl(shopDomain!, state)
          : (() => {
              throw new ValidationError(`${provider.name} does not use popup OAuth.`);
            })();

    res.status(200).json({ url, providerId, organizationId });
  }
);

integrationsRouter.post(
  '/v1/integrations/:providerId/connect',
  integrationsOauthRateLimiter,
  validateBody(connectSchema),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const providerId = parseProviderParam(req.params.providerId);
    const { organizationId, consentAccepted, accountReference, testTrackingNumber } =
      req.body as z.infer<typeof connectSchema>;

    teamStore.assertPermission(
      organizationId,
      req.authUser!.uid,
      'integrations:manage',
      'You do not have permission to connect integrations.'
    );
    const googleAccessToken = getWorkspaceAccessToken(req);

    const connection = await connectIntegrationService({
      organizationId,
      userId: req.authUser!.uid,
      userEmail: req.authUser!.email,
      providerId,
      consentAccepted,
      googleAccessToken,
      accountReference,
      testTrackingNumber,
    });

    res.status(200).json({ connection });
  })
);

integrationsRouter.post(
  '/v1/integrations/:providerId/disconnect',
  integrationsOauthRateLimiter,
  validateBody(disconnectSchema),
  (req: AuthRequest, res: Response) => {
    const providerId = parseProviderParam(req.params.providerId);
    const { organizationId } = req.body as z.infer<typeof disconnectSchema>;

    teamStore.assertPermission(
      organizationId,
      req.authUser!.uid,
      'integrations:manage',
      'You do not have permission to disconnect integrations.'
    );
    const connection = integrationStore.disconnect(
      organizationId,
      providerId,
      req.authUser!.uid
    );
    res.status(200).json({ connection });
  }
);

integrationsRouter.post(
  '/v1/integrations/:providerId/actions/:actionId',
  integrationsActionRateLimiter,
  validateBody(executeActionSchema),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const providerId = parseProviderParam(req.params.providerId);
    const actionId = Array.isArray(req.params.actionId)
      ? req.params.actionId[0]
      : req.params.actionId;
    if (!actionId || !/^[a-z0-9_.-]{2,64}$/i.test(actionId)) {
      throw new ValidationError('Invalid integration action identifier.');
    }
    const { organizationId, input } = req.body as z.infer<typeof executeActionSchema>;

    teamStore.assertPermission(
      organizationId,
      req.authUser!.uid,
      'integrations:execute',
      'You do not have permission to execute integration actions.'
    );
    const googleAccessToken = getWorkspaceAccessToken(req);

    const result = await executeIntegrationActionService({
      organizationId,
      userId: req.authUser!.uid,
      userEmail: req.authUser!.email,
      providerId,
      actionId,
      input,
      googleAccessToken,
    });

    if (result.approvalRequired) {
      res.status(202).json(result);
      return;
    }

    res.status(200).json(result);
  })
);
