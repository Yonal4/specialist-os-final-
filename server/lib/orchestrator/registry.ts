import { isValidOrganizationRole, type OrganizationRole } from '../tenant.ts';
import { SPECIALIST_AGENT_DEFINITIONS } from '../agents/registry.ts';
import {
  SPECIALIST_TARGET_IDS,
  type ControlledToolDescriptor,
  type ControlledToolId,
  type SpecialistTargetDescriptor,
  type SpecialistTargetId,
  type StepPermissionStatus,
} from './types.ts';

export const ORCHESTRATOR_CONFIDENCE_ESCALATION_THRESHOLD = 65;
export const ORCHESTRATOR_MAX_TASK_RETRIES = 2;
export const ORCHESTRATOR_DEFAULT_STEP_MAX_ATTEMPTS = 2;

const ALL_TARGETS: SpecialistTargetId[] = [...SPECIALIST_TARGET_IDS];

/**
 * Hub-and-spoke Specialist Agent routing registry.
 * Central Orchestrator invokes individual governed Specialist Agents;
 * unrestricted agent-to-agent execution remains disabled (`agentToAgentExecutionAllowed: false`).
 */
export const SPECIALIST_TARGET_CATALOG: readonly SpecialistTargetDescriptor[] = [
  ...SPECIALIST_AGENT_DEFINITIONS.map((def) => ({
    id: def.id as SpecialistTargetId,
    label: def.name,
    domain: def.domain,
    description: def.description,
    implemented: true,
    mappedAgentId: def.id,
    allowedTools: [...def.maxAllowedTools],
  })),
  {
    id: 'operations-specialist',
    label: 'Business Operations Agent',
    domain: 'Internal Processes & SOPs',
    description:
      'Routed to Business Operations Agent for operational breakdowns, vendor checklists, and SOPs.',
    implemented: true,
    mappedAgentId: 'business-operations',
    allowedTools: [
      'workspace:read_context',
      'attachments:inspect_input',
      'knowledge:search',
      'integration:google-drive:list_files',
      'integration:slack:list_channels',
      'specialist:invoke_agent',
      'specialist:handoff_brief',
      'none',
    ],
  },
  {
    id: 'document-specialist',
    label: 'Document Analysis Agent',
    domain: 'Files, Contracts & Drive Knowledge',
    description:
      'Routed to Document Analysis Agent for uploaded files, contracts, PDFs, and Drive inventories.',
    implemented: true,
    mappedAgentId: 'document-analysis',
    allowedTools: [
      'workspace:read_context',
      'attachments:inspect_input',
      'knowledge:search',
      'documents:search',
      'integration:google-drive:list_files',
      'specialist:invoke_agent',
      'specialist:handoff_brief',
      'none',
    ],
  },
  {
    id: 'communications-specialist',
    label: 'Business Operations Agent (Comms)',
    domain: 'Email & Team Messaging',
    description:
      'Routed to Business Operations Agent for governed drafts for Gmail or Slack (writes always require approval).',
    implemented: true,
    mappedAgentId: 'business-operations',
    allowedTools: [
      'workspace:read_context',
      'attachments:inspect_input',
      'knowledge:search',
      'integration:gmail:list_messages',
      'integration:gmail:send_email',
      'integration:slack:list_channels',
      'integration:slack:post_message',
      'specialist:invoke_agent',
      'specialist:handoff_brief',
      'none',
    ],
  },
  {
    id: 'logistics-commerce-specialist',
    label: 'Business Operations Agent (Logistics)',
    domain: 'Shopify Orders & DHL Shipments',
    description:
      'Routed to Business Operations Agent for Shopify order lookup and DHL shipment tracking.',
    implemented: true,
    mappedAgentId: 'business-operations',
    allowedTools: [
      'workspace:read_context',
      'attachments:inspect_input',
      'knowledge:search',
      'integration:shopify:get_shop',
      'integration:shopify:list_orders',
      'integration:dhl:track_shipment',
      'specialist:invoke_agent',
      'specialist:handoff_brief',
      'none',
    ],
  },
  {
    id: 'compliance-specialist',
    label: 'Compliance Checking Agent',
    domain: 'Policy Checks & Escalations',
    description:
      'Routed to Compliance Checking Agent for risk checks, legal/financial obligations, and approval gates.',
    implemented: true,
    mappedAgentId: 'compliance-checking',
    allowedTools: [
      'workspace:read_context',
      'attachments:inspect_input',
      'knowledge:search',
      'documents:search',
      'specialist:invoke_agent',
      'specialist:handoff_brief',
      'none',
    ],
  },
  {
    id: 'general-coordinator',
    label: 'Business Research Agent',
    domain: 'Cross-Functional Research & Planning',
    description:
      'Routed to Business Research Agent for general business inquiries and cross-functional option synthesis.',
    implemented: true,
    mappedAgentId: 'business-research',
    allowedTools: [
      'workspace:read_context',
      'attachments:inspect_input',
      'knowledge:search',
      'specialist:invoke_agent',
      'specialist:handoff_brief',
      'none',
    ],
  },
];

export const CONTROLLED_TOOL_CATALOG: readonly ControlledToolDescriptor[] = [
  {
    id: 'workspace:read_context',
    label: 'Read Workspace Context',
    description: 'Reads the isolated company profile, active plan, and connected service metadata.',
    riskLevel: 'read',
    requiresApproval: false,
    allowedAgents: ALL_TARGETS,
  },
  {
    id: 'attachments:inspect_input',
    label: 'Inspect Uploaded Attachments',
    description: 'Inspects files attached by the employee in the current request.',
    riskLevel: 'analysis',
    requiresApproval: false,
    allowedAgents: ALL_TARGETS,
  },
  {
    id: 'knowledge:search',
    label: 'Knowledge Hub · Search Company Knowledge',
    description:
      'Searches indexed, active reference materials inside the active organization’s private Knowledge Hub and returns source citations.',
    riskLevel: 'read',
    requiresApproval: false,
    allowedAgents: ALL_TARGETS,
  },
  {
    id: 'documents:search',
    label: 'Document Intelligence · Search Analyzed Documents',
    description:
      'Searches processed Document Intelligence records, extracted facts, validation warnings, and compliance statuses inside the active organization (read-only).',
    riskLevel: 'read',
    requiresApproval: false,
    allowedAgents: [
      'document-analysis',
      'data-extraction',
      'compliance-checking',
      'business-research',
      'business-operations',
      'document-specialist',
      'compliance-specialist',
    ],
  },
  {
    id: 'integration:google-drive:list_files',
    label: 'Google Drive · List Files',
    description: 'Lists recent files from the organization Google Drive (read-only).',
    riskLevel: 'read',
    requiresApproval: false,
    allowedAgents: [
      'document-analysis',
      'business-research',
      'business-operations',
      'operations-specialist',
      'document-specialist',
    ],
    integrationProviderId: 'google-drive',
    integrationActionId: 'list_files',
  },
  {
    id: 'integration:gmail:list_messages',
    label: 'Gmail · List Messages',
    description: 'Reads recent message summaries from the connected Gmail inbox (read-only).',
    riskLevel: 'read',
    requiresApproval: false,
    allowedAgents: [
      'data-extraction',
      'compliance-checking',
      'business-operations',
      'communications-specialist',
    ],
    integrationProviderId: 'gmail',
    integrationActionId: 'list_messages',
  },
  {
    id: 'integration:gmail:send_email',
    label: 'Gmail · Send Email',
    description: 'Sends an outbound email via Gmail (irreversible action, requires human approval).',
    riskLevel: 'sensitive_write',
    requiresApproval: true,
    allowedAgents: ['business-operations', 'communications-specialist'],
    integrationProviderId: 'gmail',
    integrationActionId: 'send_email',
  },
  {
    id: 'integration:slack:list_channels',
    label: 'Slack · List Channels',
    description: 'Lists accessible Slack channels for the connected workspace (read-only).',
    riskLevel: 'read',
    requiresApproval: false,
    allowedAgents: [
      'business-research',
      'compliance-checking',
      'business-operations',
      'operations-specialist',
      'communications-specialist',
    ],
    integrationProviderId: 'slack',
    integrationActionId: 'list_channels',
  },
  {
    id: 'integration:slack:post_message',
    label: 'Slack · Post Message',
    description: 'Posts a message into a Slack channel (irreversible action, requires human approval).',
    riskLevel: 'sensitive_write',
    requiresApproval: true,
    allowedAgents: ['business-operations', 'communications-specialist'],
    integrationProviderId: 'slack',
    integrationActionId: 'post_message',
  },
  {
    id: 'integration:shopify:get_shop',
    label: 'Shopify · Read Store Profile',
    description: 'Reads connected Shopify store profile metadata (read-only).',
    riskLevel: 'read',
    requiresApproval: false,
    allowedAgents: ['business-research', 'business-operations', 'logistics-commerce-specialist'],
    integrationProviderId: 'shopify',
    integrationActionId: 'get_shop',
  },
  {
    id: 'integration:shopify:list_orders',
    label: 'Shopify · List Recent Orders',
    description: 'Reads recent order statuses and totals from Shopify (read-only).',
    riskLevel: 'read',
    requiresApproval: false,
    allowedAgents: ['data-extraction', 'business-operations', 'logistics-commerce-specialist'],
    integrationProviderId: 'shopify',
    integrationActionId: 'list_orders',
  },
  {
    id: 'integration:dhl:track_shipment',
    label: 'DHL · Track Shipment',
    description: 'Looks up live tracking milestones for a DHL tracking number (read-only).',
    riskLevel: 'read',
    requiresApproval: false,
    allowedAgents: ['data-extraction', 'business-operations', 'logistics-commerce-specialist'],
    integrationProviderId: 'dhl',
    integrationActionId: 'track_shipment',
  },
  {
    id: 'specialist:invoke_agent',
    label: 'Invoke Specialist Agent',
    description:
      'Executes the routed Specialist Agent under organization configuration, instruction versioning, and output validation.',
    riskLevel: 'analysis',
    requiresApproval: false,
    allowedAgents: ALL_TARGETS,
  },
  {
    id: 'specialist:handoff_brief',
    label: 'Execute Specialist Routing Step',
    description:
      'Invokes the mapped governed Specialist Agent with the structured step context.',
    riskLevel: 'analysis',
    requiresApproval: false,
    allowedAgents: ALL_TARGETS,
  },
  {
    id: 'none',
    label: 'No Tool (Reasoning Only)',
    description: 'Pure reasoning and synthesis without calling an external tool.',
    riskLevel: 'analysis',
    requiresApproval: false,
    allowedAgents: ALL_TARGETS,
  },
];

export function getSpecialistTarget(id: SpecialistTargetId): SpecialistTargetDescriptor {
  return (
    SPECIALIST_TARGET_CATALOG.find((item) => item.id === id) ||
    SPECIALIST_TARGET_CATALOG[0]!
  );
}

export function getControlledTool(id: ControlledToolId): ControlledToolDescriptor {
  return (
    CONTROLLED_TOOL_CATALOG.find((item) => item.id === id) ||
    CONTROLLED_TOOL_CATALOG[CONTROLLED_TOOL_CATALOG.length - 1]!
  );
}

export function evaluateToolPermission(params: {
  toolId: ControlledToolId;
  targetAgentId: SpecialistTargetId;
  userRole: OrganizationRole;
  scope: 'organization' | 'personal';
}): {
  permissionStatus: StepPermissionStatus;
  reason: string;
} {
  const agent = getSpecialistTarget(params.targetAgentId);
  const tool = getControlledTool(params.toolId);

  if (!agent.allowedTools.includes(tool.id) || !tool.allowedAgents.includes(agent.id)) {
    return {
      permissionStatus: 'denied',
      reason: `Tool "${tool.label}" is not permitted for routing target "${agent.label}".`,
    };
  }

  if (tool.integrationProviderId && params.scope === 'personal') {
    return {
      permissionStatus: 'denied',
      reason: `Integration tool "${tool.label}" requires an active Company Workspace scope.`,
    };
  }

  if (tool.requiresApproval || tool.riskLevel === 'sensitive_write') {
    return {
      permissionStatus: 'approval_required',
      reason: `Sensitive external action "${tool.label}" requires explicit human approval before execution.`,
    };
  }

  if (
    tool.integrationProviderId &&
    !isValidOrganizationRole(params.userRole)
  ) {
    return {
      permissionStatus: 'denied',
      reason: 'Workspace membership is required to run organization tools.',
    };
  }

  return {
    permissionStatus: 'allowed',
    reason: `Permitted (${tool.riskLevel}) for ${agent.label}.`,
  };
}

export function getOrchestratorCapabilities() {
  return {
    architecture: 'hub-and-spoke',
    agentToAgentExecutionAllowed: false,
    specialistAgentsImplemented: true,
    escalationPolicy: {
      confidenceThreshold: ORCHESTRATOR_CONFIDENCE_ESCALATION_THRESHOLD,
      highUncertaintyEscalates: true,
      sensitiveWriteRequiresHumanApproval: true,
      maxTaskRetries: ORCHESTRATOR_MAX_TASK_RETRIES,
    },
    specialistTargets: SPECIALIST_TARGET_CATALOG.filter((s) =>
      ['document-analysis', 'business-research', 'data-extraction', 'compliance-checking', 'business-operations'].includes(
        s.id
      )
    ),
    controlledTools: CONTROLLED_TOOL_CATALOG,
  };
}
