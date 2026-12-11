import { z } from 'zod';
import {
  ALL_ORGANIZATION_ROLES,
  PRIMARY_ORGANIZATION_ROLES,
  normalizeCanonicalRole,
  type OrganizationRole,
  type PrimaryOrganizationRole,
} from './tenant.ts';

export const PERMISSION_KEYS = [
  'workspace:view',
  'workspace:manage',
  'workspace:delete',
  'team:view',
  'team:invite',
  'team:manage_roles',
  'team:manage_permissions',
  'team:remove_member',
  'ai:chat',
  'orchestrator:run',
  'agents:view',
  'agents:execute',
  'agents:configure',
  'knowledge:view',
  'knowledge:manage',
  'documents:view',
  'documents:manage',
  'documents:delete',
  'workflows:view',
  'workflows:author',
  'workflows:execute',
  'workflows:delete',
  'approvals:view',
  'approvals:create',
  'approvals:review',
  'approvals:review_high_risk',
  'integrations:view',
  'integrations:execute',
  'integrations:manage',
  'analytics:view',
  'audit:view',
  'billing:view',
  'billing:manage',
  'sales:view',
  'sales:manage',
  'sales:reports',
  'sales:delete',
  'marketing:view',
  'marketing:manage',
] as const;

export type PermissionKey = (typeof PERMISSION_KEYS)[number];

export type PermissionCategoryId =
  | 'workspace'
  | 'team'
  | 'ai'
  | 'agents'
  | 'knowledge'
  | 'documents'
  | 'workflows'
  | 'approvals'
  | 'integrations'
  | 'billing'
  | 'sales'
  | 'marketing'
  | 'audit';

export interface PermissionCategoryMeta {
  id: PermissionCategoryId;
  label: string;
  description: string;
}

export interface PermissionDefinition {
  key: PermissionKey;
  category: PermissionCategoryId;
  label: string;
  description: string;
  sensitive: boolean;
}

export interface RoleDefinition {
  id: PrimaryOrganizationRole;
  label: string;
  description: string;
  hierarchyRank: number;
  isSystemProtected: boolean;
  defaultPermissions: PermissionKey[];
}

export const PERMISSION_CATEGORIES: PermissionCategoryMeta[] = [
  {
    id: 'workspace',
    label: 'Company Workspace',
    description: 'Organization profile, branding, settings, and workspace lifecycle.',
  },
  {
    id: 'team',
    label: 'Team & Access',
    description: 'Member directory, invitations, role assignment, and permission policies.',
  },
  {
    id: 'ai',
    label: 'AI Workspace & Orchestrator',
    description: 'Organization AI chat conversations and multi-step orchestration runs.',
  },
  {
    id: 'agents',
    label: 'Specialist Agents',
    description: 'Directory inspection, direct agent runs, and governed instructions.',
  },
  {
    id: 'knowledge',
    label: 'Knowledge Hub',
    description: 'Company collections, reference uploads, search, and indexing.',
  },
  {
    id: 'documents',
    label: 'Document Intelligence',
    description: 'Document ingestion, AI extraction, validation, export, and deletion.',
  },
  {
    id: 'workflows',
    label: 'Workflow Engine',
    description: 'Workflow authoring, version control, run execution, and deletion.',
  },
  {
    id: 'approvals',
    label: 'Human Approval Center',
    description: 'Approval queues, reviewer assignments, and risk-gated decisions.',
  },
  {
    id: 'integrations',
    label: 'Integrations',
    description: 'External service connections, OAuth scopes, and tool actions.',
  },
  {
    id: 'billing',
    label: 'Billing & Subscriptions',
    description: 'Subscription plans, payment methods, invoices, and usage limits.',
  },
  {
    id: 'sales',
    label: 'Sales & Customers',
    description: 'Customer CRM, lead capture, sales pipeline, omnichannel messaging, follow-ups, and reports.',
  },
  {
    id: 'marketing',
    label: 'Marketing Automation',
    description: 'Organization marketing settings, brand profiles, campaigns, and related resources.',
  },
  {
    id: 'audit',
    label: 'Analytics, Governance & Audit',
    description: 'Operational analytics, activity feeds, permission changes, and security audit history.',
  },
];

export const PERMISSION_CATALOG: PermissionDefinition[] = [
  {
    key: 'workspace:view',
    category: 'workspace',
    label: 'View workspace',
    description: 'Access the Company Workspace dashboard, branding, and profile.',
    sensitive: false,
  },
  {
    key: 'workspace:manage',
    category: 'workspace',
    label: 'Manage workspace settings',
    description: 'Edit organization profile, branding, slug, plan, and settings.',
    sensitive: true,
  },
  {
    key: 'workspace:delete',
    category: 'workspace',
    label: 'Delete workspace',
    description: 'Permanently delete the company workspace and tenant data.',
    sensitive: true,
  },
  {
    key: 'team:view',
    category: 'team',
    label: 'View team & permissions',
    description: 'View team members, invitations, roles, and access configuration.',
    sensitive: false,
  },
  {
    key: 'team:invite',
    category: 'team',
    label: 'Invite & manage invitations',
    description: 'Send, resend, and revoke organization member invitations.',
    sensitive: true,
  },
  {
    key: 'team:manage_roles',
    category: 'team',
    label: 'Assign member roles',
    description: 'Promote, demote, suspend, or reactivate organization members.',
    sensitive: true,
  },
  {
    key: 'team:manage_permissions',
    category: 'team',
    label: 'Edit permissions & policies',
    description: 'Customize role permission sets and per-member permission overrides.',
    sensitive: true,
  },
  {
    key: 'team:remove_member',
    category: 'team',
    label: 'Remove members',
    description: 'Revoke organization membership and remove access for members.',
    sensitive: true,
  },
  {
    key: 'ai:chat',
    category: 'ai',
    label: 'Use AI Workspace chat',
    description: 'Create and participate in organization-scoped AI conversations.',
    sensitive: false,
  },
  {
    key: 'orchestrator:run',
    category: 'ai',
    label: 'Run AI Orchestrator tasks',
    description: 'Launch orchestrated multi-step plans across specialist capabilities.',
    sensitive: false,
  },
  {
    key: 'agents:view',
    category: 'agents',
    label: 'View specialist agents',
    description: 'Inspect specialist agent registry, instructions, and own executions.',
    sensitive: false,
  },
  {
    key: 'agents:execute',
    category: 'agents',
    label: 'Execute specialist agents',
    description: 'Run governed specialist agents within organization boundaries.',
    sensitive: false,
  },
  {
    key: 'agents:configure',
    category: 'agents',
    label: 'Configure agents & versions',
    description: 'Update agent tool permissions, thresholds, and instruction versions.',
    sensitive: true,
  },
  {
    key: 'knowledge:view',
    category: 'knowledge',
    label: 'View & search knowledge',
    description: 'Browse collections, view sources, and query indexed knowledge.',
    sensitive: false,
  },
  {
    key: 'knowledge:manage',
    category: 'knowledge',
    label: 'Manage knowledge & sources',
    description: 'Create/edit collections, upload materials, reprocess, and delete sources.',
    sensitive: false,
  },
  {
    key: 'documents:view',
    category: 'documents',
    label: 'View & export documents',
    description: 'View document library, extracted findings, validations, and exports.',
    sensitive: false,
  },
  {
    key: 'documents:manage',
    category: 'documents',
    label: 'Upload & analyze documents',
    description: 'Upload files, trigger AI extraction/validation, and publish to Knowledge.',
    sensitive: false,
  },
  {
    key: 'documents:delete',
    category: 'documents',
    label: 'Delete documents',
    description: 'Permanently delete documents and stored binary artifacts.',
    sensitive: true,
  },
  {
    key: 'workflows:view',
    category: 'workflows',
    label: 'View workflows & runs',
    description: 'Inspect automated workflows, step definitions, and execution history.',
    sensitive: false,
  },
  {
    key: 'workflows:author',
    category: 'workflows',
    label: 'Author & version workflows',
    description: 'Create, edit, duplicate, pause, and restore workflow versions.',
    sensitive: true,
  },
  {
    key: 'workflows:execute',
    category: 'workflows',
    label: 'Run & control workflows',
    description: 'Trigger workflow executions and control active workflow runs.',
    sensitive: false,
  },
  {
    key: 'workflows:delete',
    category: 'workflows',
    label: 'Delete workflows',
    description: 'Permanently delete workflow definitions.',
    sensitive: true,
  },
  {
    key: 'approvals:view',
    category: 'approvals',
    label: 'View approval queue',
    description: 'Inspect approval requests, comparisons, comments, and notifications.',
    sensitive: false,
  },
  {
    key: 'approvals:create',
    category: 'approvals',
    label: 'Submit & resubmit approvals',
    description: 'Create manual approval requests and resubmit items after changes.',
    sensitive: false,
  },
  {
    key: 'approvals:review',
    category: 'approvals',
    label: 'Approve or reject standard requests',
    description: 'Decide standard/specialist approval requests and workflow gates.',
    sensitive: true,
  },
  {
    key: 'approvals:review_high_risk',
    category: 'approvals',
    label: 'Approve high-risk & override queue',
    description: 'Decide high-risk/critical approvals and reassign any assigned item.',
    sensitive: true,
  },
  {
    key: 'integrations:view',
    category: 'integrations',
    label: 'View integrations',
    description: 'View connected external apps and integration activity logs.',
    sensitive: false,
  },
  {
    key: 'integrations:execute',
    category: 'integrations',
    label: 'Run integration actions',
    description: 'Invoke approved integration actions (subject to safety gates).',
    sensitive: false,
  },
  {
    key: 'integrations:manage',
    category: 'integrations',
    label: 'Connect & disconnect integrations',
    description: 'Authorize OAuth connections and disconnect external integrations.',
    sensitive: true,
  },
  {
    key: 'analytics:view',
    category: 'audit',
    label: 'View analytics & activity',
    description: 'Inspect organization operational analytics, AI token/cost usage, and activity timelines.',
    sensitive: false,
  },
  {
    key: 'audit:view',
    category: 'audit',
    label: 'View security audit logs',
    description: 'Inspect separated security audit logs, RBAC changes, and organization-wide compliance trails.',
    sensitive: true,
  },
  {
    key: 'billing:view',
    category: 'billing',
    label: 'View billing & usage limits',
    description: 'View current subscription tier, usage limits, invoices, and billing history.',
    sensitive: false,
  },
  {
    key: 'billing:manage',
    category: 'billing',
    label: 'Manage subscription & payment methods',
    description: 'Upgrade, downgrade, cancel subscriptions, and launch payment provider checkout/portal sessions.',
    sensitive: true,
  },
  {
    key: 'marketing:view',
    category: 'marketing',
    label: 'View Marketing Automation',
    description: 'View organization marketing settings, brand profiles, and resources.',
    sensitive: false,
  },
  {
    key: 'marketing:manage',
    category: 'marketing',
    label: 'Manage Marketing Automation',
    description: 'Create and update organization marketing settings, brand profiles, and resources.',
    sensitive: true,
  },
  {
    key: 'sales:view',
    category: 'sales',
    label: 'View Sales & Customers',
    description: 'Access customer CRM records, leads, sales pipeline stages, messages, and follow-up tasks.',
    sensitive: false,
  },
  {
    key: 'sales:manage',
    category: 'sales',
    label: 'Manage customers, leads & deals',
    description: 'Create and update customers, qualify or convert leads, manage pipeline deals, messages, and follow-ups.',
    sensitive: false,
  },
  {
    key: 'sales:reports',
    category: 'sales',
    label: 'View & export sales reports',
    description: 'Inspect pipeline conversion analytics, revenue attribution, and rep performance reports.',
    sensitive: false,
  },
  {
    key: 'sales:delete',
    category: 'sales',
    label: 'Delete CRM records',
    description: 'Permanently delete customers, leads, deals, and follow-up records.',
    sensitive: true,
  },
];

export const ALL_PERMISSION_SET = new Set<PermissionKey>(PERMISSION_KEYS);

export const OWNER_LOCKED_PERMISSIONS: PermissionKey[] = [
  'workspace:view',
  'workspace:manage',
  'workspace:delete',
  'team:view',
  'team:invite',
  'team:manage_roles',
  'team:manage_permissions',
  'team:remove_member',
  'approvals:view',
  'approvals:review',
  'approvals:review_high_risk',
  'analytics:view',
  'audit:view',
  'billing:view',
  'billing:manage',
  'sales:view',
  'sales:reports',
  'sales:delete',
  'marketing:view',
  'marketing:manage',
];

export const ROLE_DEFINITIONS: RoleDefinition[] = [
  {
    id: 'owner',
    label: 'Owner',
    description:
      'Ultimate workspace authority with full operational, security, ownership transfer, and deletion control.',
    hierarchyRank: 5,
    isSystemProtected: true,
    defaultPermissions: [...PERMISSION_KEYS],
  },
  {
    id: 'admin',
    label: 'Admin',
    description:
      'Organization administrator with full access to team management, integrations, approvals, workflows, and settings.',
    hierarchyRank: 4,
    isSystemProtected: false,
    defaultPermissions: PERMISSION_KEYS.filter((k) => k !== 'workspace:delete'),
  },
  {
    id: 'manager',
    label: 'Manager',
    description:
      'Operational lead who can invite teammates, configure agents, author workflows, manage knowledge, and review standard approvals.',
    hierarchyRank: 3,
    isSystemProtected: false,
    defaultPermissions: [
      'workspace:view',
      'team:view',
      'team:invite',
      'ai:chat',
      'orchestrator:run',
      'agents:view',
      'agents:execute',
      'agents:configure',
      'knowledge:view',
      'knowledge:manage',
      'documents:view',
      'documents:manage',
      'workflows:view',
      'workflows:author',
      'workflows:execute',
      'approvals:view',
      'approvals:create',
      'approvals:review',
      'integrations:view',
      'integrations:execute',
      'analytics:view',
      'audit:view',
      'billing:view',
      'sales:view',
      'sales:manage',
      'sales:reports',
      'marketing:view',
      'marketing:manage',
    ],
  },
  {
    id: 'reviewer',
    label: 'Reviewer',
    description:
      'Governance and compliance reviewer authorized to inspect workspaces, audit trails, and decide approval requests without modifying system configs.',
    hierarchyRank: 2,
    isSystemProtected: false,
    defaultPermissions: [
      'workspace:view',
      'team:view',
      'ai:chat',
      'agents:view',
      'knowledge:view',
      'documents:view',
      'workflows:view',
      'approvals:view',
      'approvals:create',
      'approvals:review',
      'integrations:view',
      'analytics:view',
      'audit:view',
      'sales:view',
      'sales:reports',
      'marketing:view',
    ],
  },
  {
    id: 'employee',
    label: 'Employee',
    description:
      'Day-to-day operator able to chat, run AI tasks, manage knowledge & documents, trigger workflows, and submit approval requests.',
    hierarchyRank: 1,
    isSystemProtected: false,
    defaultPermissions: [
      'workspace:view',
      'team:view',
      'ai:chat',
      'orchestrator:run',
      'agents:view',
      'agents:execute',
      'knowledge:view',
      'knowledge:manage',
      'documents:view',
      'documents:manage',
      'workflows:view',
      'workflows:execute',
      'approvals:view',
      'approvals:create',
      'integrations:view',
      'integrations:execute',
      'analytics:view',
      'sales:view',
      'sales:manage',
      'marketing:view',
    ],
  },
];

export const DEFAULT_ROLE_PERMISSIONS: Record<PrimaryOrganizationRole, PermissionKey[]> =
  ROLE_DEFINITIONS.reduce(
    (acc, def) => {
      acc[def.id] = [...def.defaultPermissions];
      return acc;
    },
    {} as Record<PrimaryOrganizationRole, PermissionKey[]>
  );

export function getRoleDefinition(role: OrganizationRole): RoleDefinition {
  const canonical = normalizeCanonicalRole(role);
  return (
    ROLE_DEFINITIONS.find((def) => def.id === canonical) ||
    ROLE_DEFINITIONS[ROLE_DEFINITIONS.length - 1]!
  );
}

export function getPermissionDefinition(
  key: PermissionKey
): PermissionDefinition | undefined {
  return PERMISSION_CATALOG.find((p) => p.key === key);
}

export type TeamInvitationStatus = 'pending' | 'accepted' | 'revoked' | 'expired';

export type TeamAuditEventType =
  | 'member_invited'
  | 'invitation_resent'
  | 'invitation_revoked'
  | 'invitation_accepted'
  | 'role_assigned'
  | 'permissions_updated'
  | 'role_policy_updated'
  | 'member_suspended'
  | 'member_reactivated'
  | 'member_removed'
  | 'ownership_transferred';

export const permissionKeySchema = z.enum(PERMISSION_KEYS);

export const primaryRoleSchema = z.enum(PRIMARY_ORGANIZATION_ROLES);
export const allRoleSchema = z.enum(ALL_ORGANIZATION_ROLES);

export const createInvitationSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  email: z.string().trim().email('Enter a valid email address').max(254),
  displayName: z.string().trim().max(120).optional().default(''),
  role: primaryRoleSchema.default('employee'),
  note: z.string().trim().max(400).optional().default(''),
  expiresInDays: z.number().int().min(1).max(30).optional().default(7),
});

export const invitationOrgActionSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
});

export const acceptInvitationSchema = z.object({
  inviteToken: z.string().trim().min(6).max(256).optional(),
});

export const updateMemberRoleSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  role: allRoleSchema,
  note: z.string().trim().max(300).optional(),
});

export const updateMemberStatusSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  status: z.enum(['active', 'suspended']),
  reason: z.string().trim().max(300).optional(),
});

export const updateMemberPermissionsSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  grantedPermissions: z.array(permissionKeySchema).max(60).default([]),
  revokedPermissions: z.array(permissionKeySchema).max(60).default([]),
  note: z.string().trim().max(300).optional(),
});

export const updateRolePolicySchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  permissions: z.array(permissionKeySchema).max(60),
  resetToDefault: z.boolean().optional(),
});

export const transferOwnershipSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  targetUserId: z.string().trim().min(1).max(128),
  previousOwnerNewRole: z.enum(['admin', 'manager']).default('admin'),
});
