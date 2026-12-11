import { isFirebaseOAuthConfigured } from './providers.ts';
import type {
  IntegrationProviderId,
  IntegrationProviderMetadata,
} from './types.ts';

interface StaticProviderDefinition
  extends Omit<IntegrationProviderMetadata, 'serverConfigured' | 'missingEnvVars'> {
  checkServerConfig: () => { configured: boolean; missingEnvVars: string[] };
}

const PROVIDER_DEFINITIONS: StaticProviderDefinition[] = [
  {
    id: 'google-drive',
    name: 'Google Drive',
    shortInitial: 'GD',
    category: 'Google Workspace',
    summary: 'Browse and search company files and shared documents.',
    description:
      'Connect Google Drive with read-only Workspace permission so team members can search and inspect files directly from Specialist OS.',
    authType: 'firebase_workspace_oauth',
    authLabel: 'Google Workspace Consent',
    supportsWebhooks: false,
    webhookNotes: 'Uses on-demand read-only Drive API v3 queries with user consent.',
    requiredEnvVars: [],
    checkServerConfig: () => ({
      configured: isFirebaseOAuthConfigured(),
      missingEnvVars: isFirebaseOAuthConfigured() ? [] : ['FIREBASE_OAUTH_CLIENT'],
    }),
    permissions: [
      {
        scope: 'https://www.googleapis.com/auth/drive.readonly',
        label: 'Read & search Google Drive files',
        accessLevel: 'read',
        description: 'View file names, metadata, and modified timestamps in Google Drive.',
      },
    ],
    actions: [
      {
        id: 'list_files',
        label: 'List recent files',
        description: 'Fetches up to 15 recently modified files from Google Drive.',
        riskLevel: 'read',
        requiresApproval: false,
        requiredScope: 'https://www.googleapis.com/auth/drive.readonly',
        fields: [
          {
            name: 'query',
            label: 'Filter by filename (optional)',
            type: 'text',
            required: false,
            placeholder: 'e.g. Invoice, SOP, Q4',
          },
        ],
      },
    ],
    docsUrl: 'https://developers.google.com/drive/api/guides/about-sdk',
  },
  {
    id: 'gmail',
    name: 'Gmail',
    shortInitial: 'GM',
    category: 'Google Workspace',
    summary: 'Read inbox threads and send human-approved emails.',
    description:
      'Connect Gmail with explicit consent to search messages and prepare outgoing emails. Every email send requires human approval before dispatch.',
    authType: 'firebase_workspace_oauth',
    authLabel: 'Google Workspace Consent',
    supportsWebhooks: false,
    webhookNotes: 'Polls Gmail API v1 on demand and enforces human sign-off before sending.',
    requiredEnvVars: [],
    checkServerConfig: () => ({
      configured: isFirebaseOAuthConfigured(),
      missingEnvVars: isFirebaseOAuthConfigured() ? [] : ['FIREBASE_OAUTH_CLIENT'],
    }),
    permissions: [
      {
        scope: 'https://www.googleapis.com/auth/gmail.readonly',
        label: 'Read Gmail messages & metadata',
        accessLevel: 'read',
        description: 'Inspect message subjects, senders, and snippets from Gmail.',
      },
      {
        scope: 'https://www.googleapis.com/auth/gmail.send',
        label: 'Send approved emails',
        accessLevel: 'write',
        description: 'Send emails only after explicit human approval in Specialist OS.',
      },
    ],
    actions: [
      {
        id: 'list_messages',
        label: 'Fetch recent emails',
        description: 'Reads the latest 8 message headers and snippets from Gmail.',
        riskLevel: 'read',
        requiresApproval: false,
        requiredScope: 'https://www.googleapis.com/auth/gmail.readonly',
        fields: [
          {
            name: 'query',
            label: 'Search filter (optional)',
            type: 'text',
            required: false,
            placeholder: 'e.g. from:vendor@company.com',
          },
        ],
      },
      {
        id: 'send_email',
        label: 'Send email (Approval required)',
        description:
          'Queues an outgoing email for human approval before calling the Gmail Send API.',
        riskLevel: 'sensitive_write',
        requiresApproval: true,
        requiredScope: 'https://www.googleapis.com/auth/gmail.send',
        fields: [
          {
            name: 'to',
            label: 'Recipient email',
            type: 'email',
            required: true,
            placeholder: 'recipient@company.com',
          },
          {
            name: 'subject',
            label: 'Subject',
            type: 'text',
            required: true,
            placeholder: 'Follow-up on shipment #4812',
          },
          {
            name: 'body',
            label: 'Message body',
            type: 'textarea',
            required: true,
            placeholder: 'Write the email message to review and approve...',
          },
        ],
      },
    ],
    docsUrl: 'https://developers.google.com/gmail/api/guides',
  },
  {
    id: 'slack',
    name: 'Slack',
    shortInitial: 'SL',
    category: 'Messaging',
    summary: 'List workspace channels, receive events, and post approved updates.',
    description:
      'Connect your Slack workspace via official OAuth 2.0 to read channels, verify signed Slack webhooks, and post messages after human approval.',
    authType: 'oauth2_popup',
    authLabel: 'OAuth 2.0 Popup',
    supportsWebhooks: true,
    webhookNotes:
      'Receives Slack Events API POSTs with X-Slack-Signature HMAC-SHA256 verification.',
    requiredEnvVars: ['SLACK_CLIENT_ID', 'SLACK_CLIENT_SECRET'],
    checkServerConfig: () => {
      const missing: string[] = [];
      if (!process.env.SLACK_CLIENT_ID?.trim()) missing.push('SLACK_CLIENT_ID');
      if (!process.env.SLACK_CLIENT_SECRET?.trim()) missing.push('SLACK_CLIENT_SECRET');
      return { configured: missing.length === 0, missingEnvVars: missing };
    },
    permissions: [
      {
        scope: 'channels:read',
        label: 'View public channels',
        accessLevel: 'read',
        description: 'List public Slack channels in the connected workspace.',
      },
      {
        scope: 'groups:read',
        label: 'View invited private channels',
        accessLevel: 'read',
        description: 'List private Slack channels where the Specialist OS app is invited.',
      },
      {
        scope: 'team:read',
        label: 'View workspace name & ID',
        accessLevel: 'read',
        description: 'Display connected Slack workspace identity.',
      },
      {
        scope: 'chat:write',
        label: 'Post approved messages',
        accessLevel: 'write',
        description: 'Send messages to a chosen channel only after human approval.',
      },
    ],
    actions: [
      {
        id: 'list_channels',
        label: 'List workspace channels',
        description: 'Reads active Slack channels via conversations.list.',
        riskLevel: 'read',
        requiresApproval: false,
        requiredScope: 'channels:read',
        fields: [],
      },
      {
        id: 'post_message',
        label: 'Post Slack message (Approval required)',
        description:
          'Creates a human-approval request before calling Slack chat.postMessage.',
        riskLevel: 'sensitive_write',
        requiresApproval: true,
        requiredScope: 'chat:write',
        fields: [
          {
            name: 'channel',
            label: 'Channel ID',
            type: 'text',
            required: true,
            placeholder: 'e.g. C0123456789',
          },
          {
            name: 'text',
            label: 'Message text',
            type: 'textarea',
            required: true,
            placeholder: 'Operational update to approve before posting...',
          },
        ],
      },
    ],
    docsUrl: 'https://api.slack.com/authentication/oauth-v2',
  },
  {
    id: 'shopify',
    name: 'Shopify',
    shortInitial: 'SH',
    category: 'Commerce',
    summary: 'Sync store metadata, read recent orders, and verify store webhooks.',
    description:
      'Connect your Shopify store via official Admin OAuth to inspect store details, read orders, and process HMAC-verified Shopify webhook events.',
    authType: 'oauth2_popup',
    authLabel: 'Shopify OAuth 2.0',
    supportsWebhooks: true,
    webhookNotes:
      'Verifies X-Shopify-Hmac-Sha256 webhook signatures using SHOPIFY_CLIENT_SECRET.',
    requiredEnvVars: ['SHOPIFY_CLIENT_ID', 'SHOPIFY_CLIENT_SECRET'],
    checkServerConfig: () => {
      const missing: string[] = [];
      if (!process.env.SHOPIFY_CLIENT_ID?.trim()) missing.push('SHOPIFY_CLIENT_ID');
      if (!process.env.SHOPIFY_CLIENT_SECRET?.trim()) missing.push('SHOPIFY_CLIENT_SECRET');
      return { configured: missing.length === 0, missingEnvVars: missing };
    },
    permissions: [
      {
        scope: 'read_orders',
        label: 'Read orders & fulfillment status',
        accessLevel: 'read',
        description: 'Inspect order totals, payment status, and fulfillment state.',
      },
      {
        scope: 'read_products',
        label: 'Read product catalog metadata',
        accessLevel: 'read',
        description: 'Inspect store products and SKUs without write permissions.',
      },
    ],
    actions: [
      {
        id: 'get_shop',
        label: 'Fetch store details',
        description: 'Reads live Shopify store details via the Admin API.',
        riskLevel: 'read',
        requiresApproval: false,
        requiredScope: 'read_orders',
        fields: [],
      },
      {
        id: 'list_orders',
        label: 'Fetch recent orders',
        description: 'Reads the 10 most recent orders from your Shopify store.',
        riskLevel: 'read',
        requiresApproval: false,
        requiredScope: 'read_orders',
        fields: [],
      },
    ],
    docsUrl: 'https://shopify.dev/docs/apps/build/authentication-authorization',
  },
  {
    id: 'dhl',
    name: 'DHL',
    shortInitial: 'DH',
    category: 'Logistics',
    summary: 'Track live shipments via the official DHL Unified Tracking API.',
    description:
      'Enable DHL Shipment Tracking using a server-managed DHL_API_KEY. Carrier API keys remain strictly on the server and are never exposed to the browser.',
    authType: 'server_api_key',
    authLabel: 'Server API Key',
    supportsWebhooks: false,
    webhookNotes: 'Uses official DHL Tracking Unified API v2 with rate-limit protection.',
    requiredEnvVars: ['DHL_API_KEY'],
    checkServerConfig: () => {
      const missing = process.env.DHL_API_KEY?.trim() ? [] : ['DHL_API_KEY'];
      return { configured: missing.length === 0, missingEnvVars: missing };
    },
    permissions: [
      {
        scope: 'shipments:track:read',
        label: 'Track shipment milestones',
        accessLevel: 'read',
        description: 'Query official DHL shipment status and transit milestones by tracking number.',
      },
    ],
    actions: [
      {
        id: 'track_shipment',
        label: 'Track shipment',
        description: 'Queries the live DHL Shipment Tracking API for a tracking number.',
        riskLevel: 'read',
        requiresApproval: false,
        requiredScope: 'shipments:track:read',
        fields: [
          {
            name: 'trackingNumber',
            label: 'DHL Tracking Number',
            type: 'text',
            required: true,
            placeholder: 'e.g. 00340434292135100186',
          },
        ],
      },
    ],
    docsUrl: 'https://developer.dhl.com/api-reference/shipment-tracking',
  },
];

export function listIntegrationProviders(): IntegrationProviderMetadata[] {
  return PROVIDER_DEFINITIONS.map((def) => {
    const configStatus = def.checkServerConfig();
    return {
      id: def.id,
      name: def.name,
      shortInitial: def.shortInitial,
      category: def.category,
      summary: def.summary,
      description: def.description,
      authType: def.authType,
      authLabel: def.authLabel,
      supportsWebhooks: def.supportsWebhooks,
      webhookNotes: def.webhookNotes,
      requiredEnvVars: def.requiredEnvVars,
      serverConfigured: configStatus.configured,
      missingEnvVars: configStatus.missingEnvVars,
      permissions: def.permissions,
      actions: def.actions,
      docsUrl: def.docsUrl,
    };
  });
}

export function getIntegrationProvider(
  providerId: IntegrationProviderId
): IntegrationProviderMetadata {
  const found = listIntegrationProviders().find((item) => item.id === providerId);
  if (!found) {
    throw new Error(`Unknown integration provider: ${providerId}`);
  }
  return found;
}
