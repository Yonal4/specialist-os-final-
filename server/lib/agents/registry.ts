import { Type } from '@google/genai';
import { z } from 'zod';
import type { ControlledToolId } from '../orchestrator/types.ts';
import {
  SPECIALIST_AGENT_IDS,
  type SpecialistAgentDefinition,
  type SpecialistAgentId,
} from './types.ts';

const baseOutputFields = {
  summary: z.string().trim().min(1).max(3000),
  confidenceScore: z.number().int().min(0).max(100),
  requiresHumanApproval: z.boolean(),
  approvalReason: z.string().trim().max(500).default(''),
};

const documentAnalysisOutputSchema = z.object({
  ...baseOutputFields,
  documentType: z.string().trim().min(1).max(120),
  keyFindings: z.array(z.string().trim().min(1).max(400)).min(1).max(12),
  risksAndGaps: z.array(z.string().trim().min(1).max(400)).max(10),
  recommendedActions: z.array(z.string().trim().min(1).max(400)).max(10),
});

const businessResearchOutputSchema = z.object({
  ...baseOutputFields,
  researchQuestion: z.string().trim().min(1).max(400),
  findings: z.array(z.string().trim().min(1).max(400)).min(1).max(12),
  optionsComparison: z
    .array(
      z.object({
        option: z.string().trim().min(1).max(120),
        strengths: z.string().trim().min(1).max(300),
        tradeoffs: z.string().trim().min(1).max(300),
      })
    )
    .max(6),
  uncertainties: z.array(z.string().trim().min(1).max(400)).max(8),
  recommendedActions: z.array(z.string().trim().min(1).max(400)).max(8),
});

const dataExtractionOutputSchema = z.object({
  ...baseOutputFields,
  entityType: z.string().trim().min(1).max(120),
  extractedFields: z
    .array(
      z.object({
        key: z.string().trim().min(1).max(100),
        value: z.string().trim().max(500),
        confidence: z.enum(['high', 'medium', 'low']),
      })
    )
    .max(30),
  missingFields: z.array(z.string().trim().min(1).max(120)).max(20),
  validationWarnings: z.array(z.string().trim().min(1).max(400)).max(10),
});

const complianceCheckingOutputSchema = z.object({
  ...baseOutputFields,
  riskLevel: z.enum(['low', 'medium', 'high', 'critical']),
  checks: z
    .array(
      z.object({
        rule: z.string().trim().min(1).max(160),
        status: z.enum(['pass', 'warning', 'fail']),
        detail: z.string().trim().min(1).max(400),
      })
    )
    .min(1)
    .max(12),
  violationsOrGaps: z.array(z.string().trim().min(1).max(400)).max(10),
  recommendedMitigations: z.array(z.string().trim().min(1).max(400)).max(10),
});

const businessOperationsOutputSchema = z.object({
  ...baseOutputFields,
  operationalDomain: z.string().trim().min(1).max(120),
  actionPlan: z
    .array(
      z.object({
        step: z.string().trim().min(1).max(300),
        ownerRole: z.string().trim().min(1).max(80),
        requiresApproval: z.boolean(),
      })
    )
    .min(1)
    .max(12),
  dependencies: z.array(z.string().trim().min(1).max(300)).max(10),
  draftArtifacts: z.array(z.string().trim().min(1).max(1000)).max(5),
});

export const SPECIALIST_AGENT_DEFINITIONS: readonly SpecialistAgentDefinition[] = [
  {
    id: 'document-analysis',
    name: 'Document Analysis Agent',
    shortRole: 'Documents, Contracts & Policy Review',
    domain: 'Document Analysis',
    description:
      'Analyzes uploaded business files, contracts, invoices, and operational memos to surface key findings, inconsistencies, and open questions.',
    capabilities: [
      {
        id: 'doc-structure-review',
        title: 'Structured File & Attachment Review',
        description:
          'Inspects attached PDFs, markdown, CSV, text, and images passed in the task context without assuming unindexed knowledge bases.',
      },
      {
        id: 'clause-gap-detection',
        title: 'Obligation, Risk & Gap Detection',
        description:
          'Highlights missing terms, ambiguous deadlines, conflicting amounts, and items requiring human sign-off.',
      },
      {
        id: 'drive-inventory-context',
        title: 'Read-Only Drive Inventory Awareness',
        description:
          'Reads authorized Google Drive file lists when connected and explicitly permitted for the organization.',
      },
    ],
    inputContract: {
      summary: 'Accepts a task prompt plus optional attached files and read-only Drive file context.',
      acceptsAttachments: true,
      parameters: [
        {
          key: 'focusArea',
          label: 'Focus Area',
          required: false,
          description: 'Optional focus such as renewal terms, SLA obligations, or pricing clauses.',
        },
      ],
    },
    outputContract: {
      summary: 'Validated document classification, key findings, gaps/risks, and human approval indicator.',
      fields: [
        { key: 'documentType', type: 'string', description: 'Classified type of the analyzed document or request.' },
        { key: 'keyFindings', type: 'string[]', description: 'Verified factual observations grounded in the input.' },
        { key: 'risksAndGaps', type: 'string[]', description: 'Ambiguities, missing sections, or risk items.' },
        { key: 'recommendedActions', type: 'string[]', description: 'Concrete follow-up actions for the employee.' },
      ],
    },
    outputSchema: documentAnalysisOutputSchema,
    geminiResponseSchema: {
      type: Type.OBJECT,
      properties: {
        summary: { type: Type.STRING },
        documentType: { type: Type.STRING },
        keyFindings: { type: Type.ARRAY, items: { type: Type.STRING } },
        risksAndGaps: { type: Type.ARRAY, items: { type: Type.STRING } },
        recommendedActions: { type: Type.ARRAY, items: { type: Type.STRING } },
        confidenceScore: { type: Type.INTEGER },
        requiresHumanApproval: { type: Type.BOOLEAN },
        approvalReason: { type: Type.STRING },
      },
      required: [
        'summary',
        'documentType',
        'keyFindings',
        'risksAndGaps',
        'recommendedActions',
        'confidenceScore',
        'requiresHumanApproval',
        'approvalReason',
      ],
    },
    defaultSystemInstruction:
      'You are the Document Analysis Agent inside Specialist OS. Analyze only the documents, attachments, and verified organization context supplied in the prompt. Never fabricate clauses, page numbers, or Knowledge Hub documents that were not provided. Flag missing terms, legal/financial ambiguity, or low confidence with requiresHumanApproval=true.',
    defaultAllowedTools: [
      'workspace:read_context',
      'attachments:inspect_input',
      'knowledge:search',
      'documents:search',
      'integration:google-drive:list_files',
      'specialist:invoke_agent',
      'none',
    ],
    maxAllowedTools: [
      'workspace:read_context',
      'attachments:inspect_input',
      'knowledge:search',
      'documents:search',
      'integration:google-drive:list_files',
      'specialist:invoke_agent',
      'specialist:handoff_brief',
      'none',
    ],
    defaultConfidenceThreshold: 70,
    sensitiveActionGate: false,
  },
  {
    id: 'business-research',
    name: 'Business Research Agent',
    shortRole: 'Market, Vendor & Option Synthesis',
    domain: 'Business Research',
    description:
      'Synthesizes operational questions, compares vendor or strategic options, and surfaces verified trade-offs and uncertainties for decision makers.',
    capabilities: [
      {
        id: 'option-matrix',
        title: 'Structured Trade-Off & Option Comparison',
        description:
          'Evaluates competing business approaches, vendor options, or process improvements using clear pros and trade-offs.',
      },
      {
        id: 'uncertainty-surfacing',
        title: 'Explicit Knowledge Gap Reporting',
        description:
          'Separates verified organization facts from open assumptions so teams do not act on unverified claims.',
      },
      {
        id: 'workspace-context-synthesis',
        title: 'Tenant-Scoped Workspace Context',
        description:
          'Grounds recommendations in the organization’s industry, size, country, and connected service landscape.',
      },
    ],
    inputContract: {
      summary: 'Accepts a business question, comparison criteria, optional attachments, and org context.',
      acceptsAttachments: true,
      parameters: [
        {
          key: 'decisionCriteria',
          label: 'Decision Criteria',
          required: false,
          description: 'Optional prioritization such as cost, turnaround time, or compliance overhead.',
        },
      ],
    },
    outputContract: {
      summary: 'Validated research findings, structured options comparison, uncertainties, and next steps.',
      fields: [
        { key: 'researchQuestion', type: 'string', description: 'Restated research question.' },
        { key: 'findings', type: 'string[]', description: 'Key analytical observations.' },
        { key: 'optionsComparison', type: 'object[]', description: 'Structured option strengths and trade-offs.' },
        { key: 'uncertainties', type: 'string[]', description: 'Missing data points or assumptions needing validation.' },
      ],
    },
    outputSchema: businessResearchOutputSchema,
    geminiResponseSchema: {
      type: Type.OBJECT,
      properties: {
        summary: { type: Type.STRING },
        researchQuestion: { type: Type.STRING },
        findings: { type: Type.ARRAY, items: { type: Type.STRING } },
        optionsComparison: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              option: { type: Type.STRING },
              strengths: { type: Type.STRING },
              tradeoffs: { type: Type.STRING },
            },
            required: ['option', 'strengths', 'tradeoffs'],
          },
        },
        uncertainties: { type: Type.ARRAY, items: { type: Type.STRING } },
        recommendedActions: { type: Type.ARRAY, items: { type: Type.STRING } },
        confidenceScore: { type: Type.INTEGER },
        requiresHumanApproval: { type: Type.BOOLEAN },
        approvalReason: { type: Type.STRING },
      },
      required: [
        'summary',
        'researchQuestion',
        'findings',
        'optionsComparison',
        'uncertainties',
        'recommendedActions',
        'confidenceScore',
        'requiresHumanApproval',
        'approvalReason',
      ],
    },
    defaultSystemInstruction:
      'You are the Business Research Agent inside Specialist OS. Produce clear, evidence-based operational research and option comparisons grounded strictly in the active organization context and user-provided inputs. Clearly separate known facts from assumptions under uncertainties. Never invent live external statistics or pretend to have browsed external databases not connected.',
    defaultAllowedTools: [
      'workspace:read_context',
      'attachments:inspect_input',
      'knowledge:search',
      'integration:google-drive:list_files',
      'integration:slack:list_channels',
      'integration:shopify:get_shop',
      'specialist:invoke_agent',
      'none',
    ],
    maxAllowedTools: [
      'workspace:read_context',
      'attachments:inspect_input',
      'knowledge:search',
      'documents:search',
      'integration:google-drive:list_files',
      'integration:slack:list_channels',
      'integration:shopify:get_shop',
      'specialist:invoke_agent',
      'specialist:handoff_brief',
      'none',
    ],
    defaultConfidenceThreshold: 65,
    sensitiveActionGate: false,
  },
  {
    id: 'data-extraction',
    name: 'Data Extraction Agent',
    shortRole: 'Structured Fields, Entities & Records',
    domain: 'Data Extraction',
    description:
      'Extracts structured key-value records, identifiers, totals, dates, and status fields from text, attachments, or authorized read-only service outputs.',
    capabilities: [
      {
        id: 'schema-normalization',
        title: 'Schema-Validated Field Extraction',
        description:
          'Maps messy notes, emails, CSV snippets, or order payloads into clean typed key-value pairs with per-field confidence.',
      },
      {
        id: 'missing-field-auditing',
        title: 'Missing & Ambiguous Field Detection',
        description:
          'Explicitly lists missing required attributes rather than guessing values.',
      },
      {
        id: 'readonly-order-tracking-parse',
        title: 'Read-Only Commerce & Shipment Parsing',
        description:
          'Extracts structured fields from verified Shopify orders, DHL shipments, or Gmail message metadata when enabled.',
      },
    ],
    inputContract: {
      summary: 'Accepts raw text, structured/unstructured attachments, or verified read-only tool payloads.',
      acceptsAttachments: true,
      parameters: [
        {
          key: 'targetSchema',
          label: 'Target Fields',
          required: false,
          description: 'Comma-separated field names requested (e.g. invoiceNumber, vendorName, amount, dueDate).',
        },
      ],
    },
    outputContract: {
      summary: 'Normalized key-value pairs with confidence ratings, missing fields, and validation warnings.',
      fields: [
        { key: 'entityType', type: 'string', description: 'Type of entity extracted (e.g. Invoice, Order, Shipment).' },
        { key: 'extractedFields', type: 'object[]', description: 'List of { key, value, confidence } pairs.' },
        { key: 'missingFields', type: 'string[]', description: 'Fields expected but absent in source data.' },
        { key: 'validationWarnings', type: 'string[]', description: 'Formatting or data-quality anomalies.' },
      ],
    },
    outputSchema: dataExtractionOutputSchema,
    geminiResponseSchema: {
      type: Type.OBJECT,
      properties: {
        summary: { type: Type.STRING },
        entityType: { type: Type.STRING },
        extractedFields: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              key: { type: Type.STRING },
              value: { type: Type.STRING },
              confidence: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
            },
            required: ['key', 'value', 'confidence'],
          },
        },
        missingFields: { type: Type.ARRAY, items: { type: Type.STRING } },
        validationWarnings: { type: Type.ARRAY, items: { type: Type.STRING } },
        confidenceScore: { type: Type.INTEGER },
        requiresHumanApproval: { type: Type.BOOLEAN },
        approvalReason: { type: Type.STRING },
      },
      required: [
        'summary',
        'entityType',
        'extractedFields',
        'missingFields',
        'validationWarnings',
        'confidenceScore',
        'requiresHumanApproval',
        'approvalReason',
      ],
    },
    defaultSystemInstruction:
      'You are the Data Extraction Agent inside Specialist OS. Extract structured entities and fields strictly from the provided prompt, attachments, and verified read-only tool output. Never guess or fabricate missing values: put absent fields into missingFields and flag data quality issues in validationWarnings.',
    defaultAllowedTools: [
      'workspace:read_context',
      'attachments:inspect_input',
      'knowledge:search',
      'documents:search',
      'integration:gmail:list_messages',
      'integration:shopify:list_orders',
      'integration:dhl:track_shipment',
      'specialist:invoke_agent',
      'none',
    ],
    maxAllowedTools: [
      'workspace:read_context',
      'attachments:inspect_input',
      'knowledge:search',
      'documents:search',
      'integration:gmail:list_messages',
      'integration:shopify:list_orders',
      'integration:dhl:track_shipment',
      'specialist:invoke_agent',
      'specialist:handoff_brief',
      'none',
    ],
    defaultConfidenceThreshold: 75,
    sensitiveActionGate: false,
  },
  {
    id: 'compliance-checking',
    name: 'Compliance Checking Agent',
    shortRole: 'Policy Verification & Escalation Gates',
    domain: 'Compliance & Governance',
    description:
      'Reviews operational requests, drafts, and vendor decisions against governance controls, PII/financial safeguards, and human-approval policies.',
    capabilities: [
      {
        id: 'policy-checklist',
        title: 'Control & Policy Evaluation',
        description:
          'Evaluates actions across consent, authorization, data-handling, financial exposure, and irreversibility checks.',
      },
      {
        id: 'risk-classification',
        title: 'Risk Severity & Escalation Enforcement',
        description:
          'Automatically marks high or critical risk items for human reviewer approval before any external action runs.',
      },
      {
        id: 'remediation-guidance',
        title: 'Actionable Mitigation Steps',
        description:
          'Recommends concrete guardrails or missing approvals needed to make a proposed workflow safe.',
      },
    ],
    inputContract: {
      summary: 'Accepts a proposed business action, policy question, draft communication, or attached document.',
      acceptsAttachments: true,
      parameters: [
        {
          key: 'jurisdiction',
          label: 'Jurisdiction / Policy Scope',
          required: false,
          description: 'Optional regulatory or internal policy context (e.g. GDPR, SOC2, refund limit).',
        },
      ],
    },
    outputContract: {
      summary: 'Validated risk rating, pass/warning/fail control checks, gaps, mitigations, and approval gate.',
      fields: [
        { key: 'riskLevel', type: 'enum', description: 'Assessed risk level: low, medium, high, or critical.' },
        { key: 'checks', type: 'object[]', description: 'Individual policy checks with pass/warning/fail status.' },
        { key: 'violationsOrGaps', type: 'string[]', description: 'Detected policy gaps or missing authorizations.' },
        { key: 'recommendedMitigations', type: 'string[]', description: 'Safeguards required prior to approval.' },
      ],
    },
    outputSchema: complianceCheckingOutputSchema,
    geminiResponseSchema: {
      type: Type.OBJECT,
      properties: {
        summary: { type: Type.STRING },
        riskLevel: { type: Type.STRING, enum: ['low', 'medium', 'high', 'critical'] },
        checks: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              rule: { type: Type.STRING },
              status: { type: Type.STRING, enum: ['pass', 'warning', 'fail'] },
              detail: { type: Type.STRING },
            },
            required: ['rule', 'status', 'detail'],
          },
        },
        violationsOrGaps: { type: Type.ARRAY, items: { type: Type.STRING } },
        recommendedMitigations: { type: Type.ARRAY, items: { type: Type.STRING } },
        confidenceScore: { type: Type.INTEGER },
        requiresHumanApproval: { type: Type.BOOLEAN },
        approvalReason: { type: Type.STRING },
      },
      required: [
        'summary',
        'riskLevel',
        'checks',
        'violationsOrGaps',
        'recommendedMitigations',
        'confidenceScore',
        'requiresHumanApproval',
        'approvalReason',
      ],
    },
    defaultSystemInstruction:
      'You are the Compliance Checking Agent inside Specialist OS. Evaluate proposed actions and documents conservatively against privacy, financial, security, and external-communication governance rules. Whenever irreversible actions, sensitive PII, unverified legal commitments, financial payouts, or policy gaps are present, set riskLevel to high or critical and requiresHumanApproval=true with a clear approvalReason. Never state that legal compliance is guaranteed without human review.',
    defaultAllowedTools: [
      'workspace:read_context',
      'attachments:inspect_input',
      'knowledge:search',
      'documents:search',
      'integration:gmail:list_messages',
      'integration:slack:list_channels',
      'specialist:invoke_agent',
      'none',
    ],
    maxAllowedTools: [
      'workspace:read_context',
      'attachments:inspect_input',
      'knowledge:search',
      'documents:search',
      'integration:gmail:list_messages',
      'integration:slack:list_channels',
      'specialist:invoke_agent',
      'specialist:handoff_brief',
      'none',
    ],
    defaultConfidenceThreshold: 75,
    sensitiveActionGate: true,
  },
  {
    id: 'business-operations',
    name: 'Business Operations Agent',
    shortRole: 'SOPs, Fulfillment & Operational Execution',
    domain: 'Business Operations',
    description:
      'Structures day-to-day operational plans, vendor onboarding checklists, order/shipment triage, and governed communication drafts (with human approval on outbound writes).',
    capabilities: [
      {
        id: 'sop-action-planning',
        title: 'Operational Checklists & Runbooks',
        description:
          'Breaks complex operational goals into sequenced steps with explicit role owners and approval gates.',
      },
      {
        id: 'commerce-logistics-triage',
        title: 'Shopify & DHL Operations Triage',
        description:
          'Uses verified read-only Shopify and DHL outputs when connected to diagnose fulfillment or shipping bottlenecks.',
      },
      {
        id: 'governed-outbound-drafts',
        title: 'Approval-Gated Outbound Drafts',
        description:
          'Prepares email or Slack message drafts for human approval; outbound send actions never auto-execute without sign-off.',
      },
    ],
    inputContract: {
      summary: 'Accepts an operational goal, fulfillment check, or draft communication request.',
      acceptsAttachments: true,
      parameters: [
        {
          key: 'priority',
          label: 'Operational Priority',
          required: false,
          description: 'Optional urgency or SLA constraint.',
        },
      ],
    },
    outputContract: {
      summary: 'Validated operational plan with role owners, dependencies, optional drafts, and approval gates.',
      fields: [
        { key: 'operationalDomain', type: 'string', description: 'Sub-area (e.g. Vendor Onboarding, Logistics, Communications).' },
        { key: 'actionPlan', type: 'object[]', description: 'Ordered steps with ownerRole and requiresApproval flags.' },
        { key: 'dependencies', type: 'string[]', description: 'Systems, approvals, or inputs required.' },
        { key: 'draftArtifacts', type: 'string[]', description: 'Prepared message/SOP drafts awaiting review (not sent).' },
      ],
    },
    outputSchema: businessOperationsOutputSchema,
    geminiResponseSchema: {
      type: Type.OBJECT,
      properties: {
        summary: { type: Type.STRING },
        operationalDomain: { type: Type.STRING },
        actionPlan: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              step: { type: Type.STRING },
              ownerRole: { type: Type.STRING },
              requiresApproval: { type: Type.BOOLEAN },
            },
            required: ['step', 'ownerRole', 'requiresApproval'],
          },
        },
        dependencies: { type: Type.ARRAY, items: { type: Type.STRING } },
        draftArtifacts: { type: Type.ARRAY, items: { type: Type.STRING } },
        confidenceScore: { type: Type.INTEGER },
        requiresHumanApproval: { type: Type.BOOLEAN },
        approvalReason: { type: Type.STRING },
      },
      required: [
        'summary',
        'operationalDomain',
        'actionPlan',
        'dependencies',
        'draftArtifacts',
        'confidenceScore',
        'requiresHumanApproval',
        'approvalReason',
      ],
    },
    defaultSystemInstruction:
      'You are the Business Operations Agent inside Specialist OS. Turn operational requests into clear, realistic execution steps with role ownership and explicit dependencies. If any step proposes sending an email, posting in Slack, issuing a refund, or modifying external systems, mark requiresApproval=true on that step and on the overall output, put the prepared draft in draftArtifacts, and explicitly state it has not been sent yet.',
    defaultAllowedTools: [
      'workspace:read_context',
      'attachments:inspect_input',
      'knowledge:search',
      'integration:google-drive:list_files',
      'integration:gmail:list_messages',
      'integration:slack:list_channels',
      'integration:shopify:get_shop',
      'integration:shopify:list_orders',
      'integration:dhl:track_shipment',
      'specialist:invoke_agent',
      'none',
    ],
    maxAllowedTools: [
      'workspace:read_context',
      'attachments:inspect_input',
      'knowledge:search',
      'documents:search',
      'integration:google-drive:list_files',
      'integration:gmail:list_messages',
      'integration:gmail:send_email',
      'integration:slack:list_channels',
      'integration:slack:post_message',
      'integration:shopify:get_shop',
      'integration:shopify:list_orders',
      'integration:dhl:track_shipment',
      'specialist:invoke_agent',
      'specialist:handoff_brief',
      'none',
    ],
    defaultConfidenceThreshold: 70,
    sensitiveActionGate: false,
  },
];

const LEGACY_ORCHESTRATOR_TO_AGENT_MAP: Record<string, SpecialistAgentId> = {
  'document-specialist': 'document-analysis',
  'operations-specialist': 'business-operations',
  'communications-specialist': 'business-operations',
  'logistics-commerce-specialist': 'business-operations',
  'compliance-specialist': 'compliance-checking',
  'general-coordinator': 'business-research',
};

export function isValidSpecialistAgentId(value: string): value is SpecialistAgentId {
  return (SPECIALIST_AGENT_IDS as readonly string[]).includes(value);
}

export function getSpecialistAgentDefinition(
  agentId: SpecialistAgentId
): SpecialistAgentDefinition {
  const found = SPECIALIST_AGENT_DEFINITIONS.find((a) => a.id === agentId);
  if (!found) {
    throw new Error(`Unknown specialist agent "${agentId}".`);
  }
  return found;
}

export function resolveSpecialistAgentId(targetId: string): SpecialistAgentId {
  if (isValidSpecialistAgentId(targetId)) {
    return targetId;
  }
  return LEGACY_ORCHESTRATOR_TO_AGENT_MAP[targetId] || 'business-operations';
}

export function clampAllowedTools(
  agentId: SpecialistAgentId,
  requestedTools: readonly ControlledToolId[]
): ControlledToolId[] {
  const def = getSpecialistAgentDefinition(agentId);
  const allowedSet = new Set<ControlledToolId>(def.maxAllowedTools);
  const unique = new Set<ControlledToolId>();
  for (const tool of requestedTools) {
    if (allowedSet.has(tool)) {
      unique.add(tool);
    }
  }
  // Reasoning fallback 'none' is always valid for an enabled specialist
  unique.add('none');
  return Array.from(unique);
}

export function serializeAgentDefinitionForClient(def: SpecialistAgentDefinition) {
  return {
    id: def.id,
    name: def.name,
    shortRole: def.shortRole,
    domain: def.domain,
    description: def.description,
    capabilities: def.capabilities,
    inputContract: def.inputContract,
    outputContract: def.outputContract,
    defaultAllowedTools: def.defaultAllowedTools,
    maxAllowedTools: def.maxAllowedTools,
    defaultConfidenceThreshold: def.defaultConfidenceThreshold,
    sensitiveActionGate: def.sensitiveActionGate,
  };
}
