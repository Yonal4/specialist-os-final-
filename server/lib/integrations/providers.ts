import crypto from 'node:crypto';
import firebaseConfig from '../../../firebase-applet-config.json' with { type: 'json' };
import { env } from '../../config/env.ts';
import {
  IntegrationTokenExpiredError,
  UpstreamProviderError,
  UpstreamRateLimitError,
  type IntegrationCredentialsSecret,
  type IntegrationProviderId,
} from './types.ts';

export type FetchLike = typeof fetch;

const SHOPIFY_DOMAIN_REGEX = /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]\.myshopify\.com$/;
const SAFE_SLACK_CHANNEL_REGEX = /^[a-zA-Z0-9_-]{1,80}$/;

export function getNormalizedAppUrl(): string {
  return (process.env.APP_URL || env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
}

export function normalizeShopifyDomain(rawShop: string): string {
  const cleaned = rawShop
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');
  if (!SHOPIFY_DOMAIN_REGEX.test(cleaned)) {
    throw new UpstreamProviderError(
      'Shopify',
      'Enter a valid Shopify store domain (for example, your-store.myshopify.com).',
      400
    );
  }
  return cleaned;
}

export function getIntegrationTimeoutMs(): number {
  const raw = Number(process.env.INTEGRATIONS_REQUEST_TIMEOUT_MS);
  if (Number.isFinite(raw) && raw >= 1000 && raw <= 60000) {
    return raw;
  }
  return env.INTEGRATIONS_REQUEST_TIMEOUT_MS;
}

export async function fetchIntegrationJson<T = Record<string, unknown>>(params: {
  providerName: string;
  url: string;
  init?: RequestInit;
  fetchImpl?: FetchLike;
}): Promise<{ status: number; data: T; headers: Headers }> {
  const fetchFn = params.fetchImpl || fetch;
  const timeoutMs = getIntegrationTimeoutMs();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchFn(params.url, {
      ...params.init,
      signal: controller.signal,
    });

    if (response.status === 429) {
      const retryRaw = response.headers.get('retry-after');
      const retryAfterSeconds = Math.max(1, Number.parseInt(retryRaw || '30', 10) || 30);
      throw new UpstreamRateLimitError(params.providerName, retryAfterSeconds);
    }

    const contentType = response.headers.get('content-type') || '';
    const text = await response.text();
    let parsed: unknown = {};
    if (text.trim()) {
      if (contentType.includes('application/json') || text.trim().startsWith('{') || text.trim().startsWith('[')) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = { raw: text.slice(0, 300) };
        }
      } else {
        parsed = { raw: text.slice(0, 300) };
      }
    }

    if (response.status === 401) {
      throw new IntegrationTokenExpiredError(
        `${params.providerName} authorization expired or was revoked. Please reconnect.`
      );
    }

    if (!response.ok) {
      const errObj = parsed as Record<string, unknown>;
      const upstreamMsg =
        (typeof errObj.error === 'object' &&
          errObj.error !== null &&
          typeof (errObj.error as Record<string, unknown>).message === 'string' &&
          String((errObj.error as Record<string, unknown>).message)) ||
        (typeof errObj.error_description === 'string' && errObj.error_description) ||
        (typeof errObj.detail === 'string' && errObj.detail) ||
        (typeof errObj.title === 'string' && errObj.title) ||
        (typeof errObj.errors === 'string' && errObj.errors) ||
        (typeof errObj.error === 'string' && errObj.error) ||
        `Request failed with HTTP ${response.status}`;
      throw new UpstreamProviderError(
        params.providerName,
        upstreamMsg.slice(0, 500),
        response.status >= 400 && response.status < 500 ? response.status : 502
      );
    }

    return { status: response.status, data: parsed as T, headers: response.headers };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new UpstreamProviderError(
        params.providerName,
        `Upstream API timed out after ${Math.round(timeoutMs / 1000)}s`,
        504
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export function isFirebaseOAuthConfigured(): boolean {
  return Boolean(firebaseConfig.projectId && firebaseConfig.oAuthClientId);
}

export async function verifyGoogleDriveToken(
  accessToken: string,
  fetchImpl?: FetchLike
): Promise<{ email: string; displayName: string }> {
  const { data } = await fetchIntegrationJson<{
    user?: { emailAddress?: string; displayName?: string };
  }>({
    providerName: 'Google Drive',
    url: 'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)',
    init: {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    fetchImpl,
  });

  const email = data.user?.emailAddress || '';
  const displayName = data.user?.displayName || email || 'Google Drive Account';
  return { email, displayName };
}

export async function verifyGmailToken(
  accessToken: string,
  fetchImpl?: FetchLike
): Promise<{ email: string; messagesTotal: number }> {
  const { data } = await fetchIntegrationJson<{
    emailAddress?: string;
    messagesTotal?: number;
  }>({
    providerName: 'Gmail',
    url: 'https://gmail.googleapis.com/gmail/v1/users/me/profile',
    init: {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    fetchImpl,
  });

  return {
    email: data.emailAddress || '',
    messagesTotal: Number(data.messagesTotal || 0),
  };
}

function encodeBase64Url(value: string): string {
  return Buffer.from(value, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

export async function executeGoogleDriveAction(params: {
  actionId: string;
  input: Record<string, string>;
  accessToken: string;
  fetchImpl?: FetchLike;
}): Promise<{ summary: string; data: unknown }> {
  if (params.actionId === 'list_files' || params.actionId === 'search_files') {
    const queryText = (params.input.query || '').trim();
    const qParts = ['trashed = false'];
    if (queryText) {
      const escaped = queryText.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      qParts.push(`name contains '${escaped}'`);
    }
    const qs = new URLSearchParams({
      pageSize: '15',
      fields: 'files(id,name,mimeType,modifiedTime,webViewLink,size)',
      orderBy: 'modifiedTime desc',
      q: qParts.join(' and '),
    });
    const { data } = await fetchIntegrationJson<{
      files?: Array<{
        id: string;
        name: string;
        mimeType: string;
        modifiedTime?: string;
        webViewLink?: string;
        size?: string;
      }>;
    }>({
      providerName: 'Google Drive',
      url: `https://www.googleapis.com/drive/v3/files?${qs.toString()}`,
      init: {
        method: 'GET',
        headers: { Authorization: `Bearer ${params.accessToken}` },
      },
      fetchImpl: params.fetchImpl,
    });

    const files = data.files || [];
    return {
      summary: `Fetched ${files.length} Google Drive file(s)${queryText ? ` matching "${queryText}"` : ''}.`,
      data: { files },
    };
  }

  throw new UpstreamProviderError('Google Drive', `Unsupported action: ${params.actionId}`, 400);
}

export async function executeGmailAction(params: {
  actionId: string;
  input: Record<string, string>;
  accessToken: string;
  fetchImpl?: FetchLike;
}): Promise<{ summary: string; data: unknown }> {
  if (params.actionId === 'list_messages') {
    const q = (params.input.query || '').trim();
    const qs = new URLSearchParams({ maxResults: '8' });
    if (q) qs.set('q', q);

    const listRes = await fetchIntegrationJson<{
      messages?: Array<{ id: string; threadId: string }>;
    }>({
      providerName: 'Gmail',
      url: `https://gmail.googleapis.com/gmail/v1/users/me/messages?${qs.toString()}`,
      init: {
        method: 'GET',
        headers: { Authorization: `Bearer ${params.accessToken}` },
      },
      fetchImpl: params.fetchImpl,
    });

    const refs = listRes.data.messages || [];
    const details = await Promise.all(
      refs.slice(0, 8).map(async (ref) => {
        const msgRes = await fetchIntegrationJson<{
          id: string;
          threadId: string;
          snippet?: string;
          payload?: { headers?: Array<{ name: string; value: string }> };
        }>({
          providerName: 'Gmail',
          url: `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(ref.id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`,
          init: {
            method: 'GET',
            headers: { Authorization: `Bearer ${params.accessToken}` },
          },
          fetchImpl: params.fetchImpl,
        });
        const headers = msgRes.data.payload?.headers || [];
        const pick = (name: string) =>
          headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || '';
        return {
          id: msgRes.data.id,
          subject: pick('Subject') || '(No subject)',
          from: pick('From'),
          date: pick('Date'),
          snippet: msgRes.data.snippet || '',
        };
      })
    );

    return {
      summary: `Fetched ${details.length} Gmail message(s)${q ? ` matching "${q}"` : ''}.`,
      data: { messages: details },
    };
  }

  if (params.actionId === 'send_email') {
    const to = sanitizeHeaderValue(params.input.to || '');
    const subject = sanitizeHeaderValue(params.input.subject || '');
    const body = (params.input.body || '').trim();

    if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
      throw new UpstreamProviderError('Gmail', 'A valid recipient email address is required.', 400);
    }
    if (!subject) {
      throw new UpstreamProviderError('Gmail', 'Email subject is required.', 400);
    }
    if (!body) {
      throw new UpstreamProviderError('Gmail', 'Email body is required.', 400);
    }

    const rfc2822 = [
      `To: ${to}`,
      `Subject: ${subject}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset="UTF-8"',
      '',
      body,
    ].join('\r\n');

    const { data } = await fetchIntegrationJson<{ id?: string; threadId?: string }>({
      providerName: 'Gmail',
      url: 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
      init: {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ raw: encodeBase64Url(rfc2822) }),
      },
      fetchImpl: params.fetchImpl,
    });

    return {
      summary: `Email sent to ${to} (Message ID: ${data.id || 'queued'}).`,
      data: { messageId: data.id || '', threadId: data.threadId || '' },
    };
  }

  throw new UpstreamProviderError('Gmail', `Unsupported action: ${params.actionId}`, 400);
}

export function buildSlackOAuthUrl(state: string): string {
  const clientId = process.env.SLACK_CLIENT_ID?.trim();
  if (!clientId) {
    throw new UpstreamProviderError('Slack', 'SLACK_CLIENT_ID is not configured.', 400);
  }
  const redirectUri = `${getNormalizedAppUrl()}/api/v1/integrations/oauth/slack/callback`;
  const qs = new URLSearchParams({
    client_id: clientId,
    scope: 'channels:read,groups:read,chat:write,team:read',
    redirect_uri: redirectUri,
    state,
  });
  return `https://slack.com/oauth/v2/authorize?${qs.toString()}`;
}

export async function exchangeSlackCode(
  code: string,
  fetchImpl?: FetchLike
): Promise<{
  accountLabel: string;
  externalAccountId: string;
  scopes: string[];
  credentials: IntegrationCredentialsSecret;
}> {
  const clientId = process.env.SLACK_CLIENT_ID?.trim();
  const clientSecret = process.env.SLACK_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new UpstreamProviderError('Slack', 'Slack OAuth client credentials are not configured.', 400);
  }

  const redirectUri = `${getNormalizedAppUrl()}/api/v1/integrations/oauth/slack/callback`;
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    code,
    redirect_uri: redirectUri,
  });

  const { data } = await fetchIntegrationJson<{
    ok: boolean;
    error?: string;
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    token_type?: string;
    team?: { id?: string; name?: string };
  }>({
    providerName: 'Slack',
    url: 'https://slack.com/api/oauth.v2.access',
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    },
    fetchImpl,
  });

  if (!data.ok || !data.access_token) {
    throw new UpstreamProviderError('Slack', data.error || 'Slack OAuth exchange failed.', 400);
  }

  const expiresAt = data.expires_in
    ? new Date(Date.now() + data.expires_in * 1000).toISOString()
    : undefined;

  return {
    accountLabel: data.team?.name || 'Slack Workspace',
    externalAccountId: data.team?.id || '',
    scopes: (data.scope || '').split(',').map((s) => s.trim()).filter(Boolean),
    credentials: {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt,
      tokenType: data.token_type || 'bot',
      grantedScopes: (data.scope || '').split(',').map((s) => s.trim()).filter(Boolean),
    },
  };
}

export async function refreshSlackToken(
  refreshToken: string,
  fetchImpl?: FetchLike
): Promise<IntegrationCredentialsSecret> {
  const clientId = process.env.SLACK_CLIENT_ID?.trim();
  const clientSecret = process.env.SLACK_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new IntegrationTokenExpiredError('Slack client configuration is missing; reconnect required.');
  }

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });

  const { data } = await fetchIntegrationJson<{
    ok: boolean;
    error?: string;
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  }>({
    providerName: 'Slack',
    url: 'https://slack.com/api/oauth.v2.access',
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    },
    fetchImpl,
  });

  if (!data.ok || !data.access_token) {
    throw new IntegrationTokenExpiredError(
      data.error ? `Slack token refresh failed (${data.error}). Please reconnect.` : undefined
    );
  }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || refreshToken,
    expiresAt: data.expires_in
      ? new Date(Date.now() + data.expires_in * 1000).toISOString()
      : undefined,
    grantedScopes: (data.scope || '').split(',').map((s) => s.trim()).filter(Boolean),
  };
}

export async function executeSlackAction(params: {
  actionId: string;
  input: Record<string, string>;
  accessToken: string;
  fetchImpl?: FetchLike;
}): Promise<{ summary: string; data: unknown }> {
  if (params.actionId === 'list_channels') {
    const { data } = await fetchIntegrationJson<{
      ok: boolean;
      error?: string;
      channels?: Array<{ id: string; name: string; is_private?: boolean; num_members?: number }>;
    }>({
      providerName: 'Slack',
      url: 'https://slack.com/api/conversations.list?types=public_channel,private_channel&limit=25&exclude_archived=true',
      init: {
        method: 'GET',
        headers: { Authorization: `Bearer ${params.accessToken}` },
      },
      fetchImpl: params.fetchImpl,
    });

    if (!data.ok) {
      if (data.error === 'invalid_auth' || data.error === 'token_revoked' || data.error === 'token_expired') {
        throw new IntegrationTokenExpiredError(`Slack authorization error: ${data.error}`);
      }
      if (data.error === 'ratelimited') {
        throw new UpstreamRateLimitError('Slack', 30);
      }
      throw new UpstreamProviderError('Slack', data.error || 'Failed to list Slack channels.', 400);
    }

    const channels = (data.channels || []).map((c) => ({
      id: c.id,
      name: c.name,
      isPrivate: Boolean(c.is_private),
      memberCount: c.num_members ?? 0,
    }));
    return {
      summary: `Fetched ${channels.length} Slack channel(s).`,
      data: { channels },
    };
  }

  if (params.actionId === 'post_message') {
    const channel = (params.input.channel || '').trim();
    const text = (params.input.text || '').trim();
    if (!channel || !SAFE_SLACK_CHANNEL_REGEX.test(channel)) {
      throw new UpstreamProviderError('Slack', 'Valid Slack channel ID is required.', 400);
    }
    if (!text) {
      throw new UpstreamProviderError('Slack', 'Message text is required.', 400);
    }

    const { data } = await fetchIntegrationJson<{
      ok: boolean;
      error?: string;
      channel?: string;
      ts?: string;
    }>({
      providerName: 'Slack',
      url: 'https://slack.com/api/chat.postMessage',
      init: {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ channel, text }),
      },
      fetchImpl: params.fetchImpl,
    });

    if (!data.ok) {
      if (data.error === 'invalid_auth' || data.error === 'token_revoked' || data.error === 'token_expired') {
        throw new IntegrationTokenExpiredError(`Slack authorization error: ${data.error}`);
      }
      if (data.error === 'ratelimited') {
        throw new UpstreamRateLimitError('Slack', 30);
      }
      throw new UpstreamProviderError('Slack', data.error || 'Failed to post Slack message.', 400);
    }

    return {
      summary: `Posted message to Slack channel ${data.channel || channel}.`,
      data: { channel: data.channel || channel, ts: data.ts || '' },
    };
  }

  throw new UpstreamProviderError('Slack', `Unsupported action: ${params.actionId}`, 400);
}

export function buildShopifyOAuthUrl(shopInput: string, state: string): string {
  const clientId = process.env.SHOPIFY_CLIENT_ID?.trim();
  if (!clientId) {
    throw new UpstreamProviderError('Shopify', 'SHOPIFY_CLIENT_ID is not configured.', 400);
  }
  const shop = normalizeShopifyDomain(shopInput);
  const redirectUri = `${getNormalizedAppUrl()}/api/v1/integrations/oauth/shopify/callback`;
  const qs = new URLSearchParams({
    client_id: clientId,
    scope: 'read_orders,read_products',
    redirect_uri: redirectUri,
    state,
  });
  return `https://${shop}/admin/oauth/authorize?${qs.toString()}`;
}

export function verifyShopifyCallbackHmac(query: Record<string, string | undefined>): boolean {
  const clientSecret = process.env.SHOPIFY_CLIENT_SECRET?.trim();
  const providedHmac = query.hmac;
  if (!clientSecret || !providedHmac) return false;

  const message = Object.keys(query)
    .filter((key) => key !== 'hmac' && key !== 'signature' && query[key] !== undefined)
    .sort()
    .map((key) => `${key}=${query[key]}`)
    .join('&');

  const expectedHmac = crypto
    .createHmac('sha256', clientSecret)
    .update(message)
    .digest('hex');

  const providedBuf = Buffer.from(providedHmac, 'hex');
  const expectedBuf = Buffer.from(expectedHmac, 'hex');
  if (providedBuf.length !== expectedBuf.length || providedBuf.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

export async function exchangeShopifyCode(
  shopInput: string,
  code: string,
  fetchImpl?: FetchLike
): Promise<{
  accountLabel: string;
  accountEmail: string;
  externalAccountId: string;
  scopes: string[];
  credentials: IntegrationCredentialsSecret;
}> {
  const clientId = process.env.SHOPIFY_CLIENT_ID?.trim();
  const clientSecret = process.env.SHOPIFY_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new UpstreamProviderError('Shopify', 'Shopify OAuth credentials are not configured.', 400);
  }

  const shop = normalizeShopifyDomain(shopInput);
  const { data } = await fetchIntegrationJson<{
    access_token?: string;
    scope?: string;
  }>({
    providerName: 'Shopify',
    url: `https://${shop}/admin/oauth/access_token`,
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
      }),
    },
    fetchImpl,
  });

  if (!data.access_token) {
    throw new UpstreamProviderError('Shopify', 'Shopify did not return an access token.', 400);
  }

  let accountLabel = shop;
  let accountEmail = '';
  let externalAccountId = shop;
  try {
    const shopInfo = await fetchIntegrationJson<{
      shop?: { id?: number; name?: string; email?: string; myshopify_domain?: string };
    }>({
      providerName: 'Shopify',
      url: `https://${shop}/admin/api/2024-10/shop.json`,
      init: {
        method: 'GET',
        headers: { 'X-Shopify-Access-Token': data.access_token },
      },
      fetchImpl,
    });
    if (shopInfo.data.shop) {
      accountLabel = shopInfo.data.shop.name || shop;
      accountEmail = shopInfo.data.shop.email || '';
      externalAccountId = shopInfo.data.shop.myshopify_domain || shop;
    }
  } catch {
    // Store domain verified via OAuth token exchange even if shop metadata call fails
  }

  const scopes = (data.scope || '').split(',').map((s) => s.trim()).filter(Boolean);
  return {
    accountLabel,
    accountEmail,
    externalAccountId,
    scopes,
    credentials: {
      accessToken: data.access_token,
      shopDomain: shop,
      grantedScopes: scopes,
    },
  };
}

export async function executeShopifyAction(params: {
  actionId: string;
  credentials: IntegrationCredentialsSecret;
  fetchImpl?: FetchLike;
}): Promise<{ summary: string; data: unknown }> {
  const shop = params.credentials.shopDomain;
  const accessToken = params.credentials.accessToken;
  if (!shop || !accessToken) {
    throw new IntegrationTokenExpiredError('Shopify store authorization is missing. Please reconnect.');
  }
  const safeShop = normalizeShopifyDomain(shop);

  if (params.actionId === 'get_shop') {
    const { data } = await fetchIntegrationJson<{
      shop?: {
        id: number;
        name: string;
        email: string;
        domain: string;
        currency: string;
        plan_display_name?: string;
      };
    }>({
      providerName: 'Shopify',
      url: `https://${safeShop}/admin/api/2024-10/shop.json`,
      init: {
        method: 'GET',
        headers: { 'X-Shopify-Access-Token': accessToken },
      },
      fetchImpl: params.fetchImpl,
    });
    return {
      summary: `Fetched store profile for ${data.shop?.name || safeShop}.`,
      data: { shop: data.shop || null },
    };
  }

  if (params.actionId === 'list_orders') {
    const { data } = await fetchIntegrationJson<{
      orders?: Array<{
        id: number;
        name: string;
        financial_status: string;
        fulfillment_status: string | null;
        total_price: string;
        currency: string;
        created_at: string;
      }>;
    }>({
      providerName: 'Shopify',
      url: `https://${safeShop}/admin/api/2024-10/orders.json?status=any&limit=10`,
      init: {
        method: 'GET',
        headers: { 'X-Shopify-Access-Token': accessToken },
      },
      fetchImpl: params.fetchImpl,
    });

    const orders = data.orders || [];
    return {
      summary: `Fetched ${orders.length} order(s) from ${safeShop}.`,
      data: { orders },
    };
  }

  throw new UpstreamProviderError('Shopify', `Unsupported action: ${params.actionId}`, 400);
}

export async function executeDhlAction(params: {
  actionId: string;
  input: Record<string, string>;
  fetchImpl?: FetchLike;
}): Promise<{ summary: string; data: unknown }> {
  const apiKey = process.env.DHL_API_KEY?.trim();
  if (!apiKey) {
    throw new UpstreamProviderError('DHL', 'DHL_API_KEY is not configured on the server.', 400);
  }

  if (params.actionId === 'track_shipment') {
    const trackingNumber = (params.input.trackingNumber || '').trim();
    if (!trackingNumber || !/^[a-zA-Z0-9-]{4,40}$/.test(trackingNumber)) {
      throw new UpstreamProviderError('DHL', 'Enter a valid alphanumeric DHL tracking number.', 400);
    }

    const qs = new URLSearchParams({ trackingNumber });
    const { data } = await fetchIntegrationJson<{
      shipments?: Array<{
        id?: string;
        service?: string;
        status?: {
          statusCode?: string;
          status?: string;
          description?: string;
          timestamp?: string;
        };
      }>;
    }>({
      providerName: 'DHL',
      url: `https://api-eu.dhl.com/track/shipments?${qs.toString()}`,
      init: {
        method: 'GET',
        headers: {
          'DHL-API-Key': apiKey,
          Accept: 'application/json',
        },
      },
      fetchImpl: params.fetchImpl,
    });

    const shipments = data.shipments || [];
    return {
      summary:
        shipments.length > 0
          ? `DHL status for ${trackingNumber}: ${shipments[0]?.status?.status || shipments[0]?.status?.statusCode || 'retrieved'}.`
          : `No DHL shipment record returned for ${trackingNumber}.`,
      data: { shipments },
    };
  }

  throw new UpstreamProviderError('DHL', `Unsupported action: ${params.actionId}`, 400);
}

export function verifySlackWebhookSignature(params: {
  rawBody: Buffer;
  timestampHeader?: string;
  signatureHeader?: string;
  signingSecret?: string;
}): boolean {
  const secret = (params.signingSecret ?? process.env.SLACK_SIGNING_SECRET)?.trim();
  if (!secret || !params.timestampHeader || !params.signatureHeader) return false;

  const ts = Number.parseInt(params.timestampHeader, 10);
  if (!Number.isFinite(ts)) return false;

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSeconds - ts) > 300) {
    return false;
  }

  const baseString = `v0:${ts}:${params.rawBody.toString('utf8')}`;
  const expected = `v0=${crypto.createHmac('sha256', secret).update(baseString).digest('hex')}`;
  const providedBuf = Buffer.from(params.signatureHeader, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

export function verifyShopifyWebhookSignature(params: {
  rawBody: Buffer;
  hmacHeader?: string;
  clientSecret?: string;
}): boolean {
  const secret = (params.clientSecret ?? process.env.SHOPIFY_CLIENT_SECRET)?.trim();
  if (!secret || !params.hmacHeader) return false;

  const expected = crypto
    .createHmac('sha256', secret)
    .update(params.rawBody)
    .digest('base64');

  const providedBuf = Buffer.from(params.hmacHeader, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

export function isSupportedProviderId(value: string): value is IntegrationProviderId {
  return (
    value === 'google-drive' ||
    value === 'gmail' ||
    value === 'slack' ||
    value === 'shopify' ||
    value === 'dhl'
  );
}
