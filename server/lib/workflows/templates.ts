import type { WorkflowTemplate } from './types.ts';

export const WORKFLOW_TEMPLATES: readonly WorkflowTemplate[] = [
  {
    id: 'compliance-intake-escalation',
    name: 'Document Compliance & Escalation Pipeline',
    description:
      'Searches Knowledge Hub policies, runs the Compliance Checking Agent, branches on risk or uncertainty, and pauses for Human Approval when review is needed.',
    category: 'compliance',
    triggerType: 'manual',
    failurePolicy: 'retry_then_fail',
    defaultMaxRetries: 1,
    steps: [
      {
        id: 'step_trigger',
        type: 'trigger',
        title: 'Process Trigger',
        description: 'Receives document summary, vendor name, and risk focus.',
        position: { x: 60, y: 140 },
        config: {
          triggerEventName: 'document_compliance_review',
          sampleInputJson: JSON.stringify(
            {
              documentTitle: 'Q4 Vendor MSA Renewal',
              vendorName: 'Northstar Logistics',
              topic: 'contract indemnification and SLA compliance',
              contractValueUsd: 48000,
              forceApproval: false,
            },
            null,
            2
          ),
        },
      },
      {
        id: 'step_kb_lookup',
        type: 'knowledge_search',
        title: 'Retrieve Policy Baseline',
        description: 'Queries indexed Knowledge Hub policies for authoritative compliance rules.',
        position: { x: 310, y: 140 },
        config: {
          queryTemplate: '{{input.topic}} {{input.documentTitle}}',
          resultLimit: 5,
          maxRetries: 1,
        },
      },
      {
        id: 'step_compliance_agent',
        type: 'specialist_agent',
        title: 'Compliance Checking Agent',
        description: 'Evaluates contract/request details against grounded company policy.',
        position: { x: 560, y: 140 },
        config: {
          agentId: 'compliance-checking',
          promptTemplate:
            'Evaluate compliance for "{{input.documentTitle}}" (Vendor: {{input.vendorName}}, Value: {{input.contractValueUsd}}). Grounding context from Knowledge Hub: {{steps.step_kb_lookup.outputSummary}}. Flag missing evidence, SLA risks, and recommend whether human approval is required.',
          requestedTools: ['workspace:read_context', 'knowledge:search', 'documents:search'],
          maxRetries: 1,
        },
      },
      {
        id: 'step_risk_gate',
        type: 'condition',
        title: 'Approval Risk Branch',
        description: 'Routes high-value or compliance-flagged runs to Human Approval.',
        position: { x: 810, y: 140 },
        config: {
          conditionDescription:
            'Escalate when agent requires approval, risk is high/critical, or contractValueUsd > 25000.',
        },
      },
      {
        id: 'step_human_approval',
        type: 'human_approval',
        title: 'Compliance Sign-off Gate',
        description: 'Pauses workflow until an Admin or Specialist approves or rejects.',
        position: { x: 1060, y: 60 },
        config: {
          approvalTitle: 'Compliance sign-off: {{input.documentTitle}}',
          approvalSummary:
            'Review Compliance Checking Agent findings for {{input.vendorName}} before finalizing approval status.',
          riskLevel: 'high',
          requiredReviewerRole: 'specialist_or_admin',
        },
      },
      {
        id: 'step_output_done',
        type: 'output',
        title: 'Compliance Decision Brief',
        description: 'Aggregates grounded compliance findings and sign-off decision.',
        position: { x: 1060, y: 240 },
        config: {
          outputTemplate:
            'Compliance review completed for {{input.documentTitle}} ({{input.vendorName}}).\n\nPolicy Hits: {{steps.step_kb_lookup.hitCount}}\nAgent Finding: {{steps.step_compliance_agent.outputSummary}}\nConfidence: {{steps.step_compliance_agent.confidenceScore}}%',
        },
      },
    ],
    edges: [
      {
        id: 'edge_1',
        sourceStepId: 'step_trigger',
        targetStepId: 'step_kb_lookup',
        label: 'Lookup Policies',
        isDefault: true,
        matchMode: 'all',
        rules: [],
      },
      {
        id: 'edge_2',
        sourceStepId: 'step_kb_lookup',
        targetStepId: 'step_compliance_agent',
        label: 'Assess Compliance',
        isDefault: true,
        matchMode: 'all',
        rules: [],
      },
      {
        id: 'edge_3',
        sourceStepId: 'step_compliance_agent',
        targetStepId: 'step_risk_gate',
        label: 'Evaluate Gate',
        isDefault: true,
        matchMode: 'all',
        rules: [],
      },
      {
        id: 'edge_4',
        sourceStepId: 'step_risk_gate',
        targetStepId: 'step_human_approval',
        label: 'Needs Human Sign-off',
        isDefault: false,
        matchMode: 'any',
        rules: [
          {
            field: 'steps.step_compliance_agent.requiresHumanApproval',
            operator: 'is_true',
            value: 'true',
          },
          {
            field: 'input.contractValueUsd',
            operator: 'greater_than',
            value: '25000',
          },
          {
            field: 'input.forceApproval',
            operator: 'is_true',
            value: 'true',
          },
        ],
      },
      {
        id: 'edge_5',
        sourceStepId: 'step_risk_gate',
        targetStepId: 'step_output_done',
        label: 'Standard Clear Path',
        isDefault: true,
        matchMode: 'all',
        rules: [],
      },
      {
        id: 'edge_6',
        sourceStepId: 'step_human_approval',
        targetStepId: 'step_output_done',
        label: 'Approved -> Finalize',
        isDefault: true,
        matchMode: 'all',
        rules: [],
      },
    ],
  },
  {
    id: 'operations-research-orchestrator',
    name: 'Operations Research & Executive Plan',
    description:
      'Combines Knowledge Hub search, the Business Research Agent, and AI Orchestrator synthesis to turn operational questions into a governed execution plan.',
    category: 'research',
    triggerType: 'manual',
    failurePolicy: 'retry_then_fail',
    defaultMaxRetries: 1,
    steps: [
      {
        id: 'step_trigger',
        type: 'trigger',
        title: 'Research Trigger',
        description: 'Accepts business objective and operational focus area.',
        position: { x: 60, y: 140 },
        config: {
          triggerEventName: 'operations_research_request',
          sampleInputJson: JSON.stringify(
            {
              objective: 'Reduce supplier onboarding cycle time by 25%',
              department: 'Procurement Operations',
            },
            null,
            2
          ),
        },
      },
      {
        id: 'step_kb_lookup',
        type: 'knowledge_search',
        title: 'Company Playbook Search',
        description: 'Finds relevant internal playbooks and SOPs.',
        position: { x: 320, y: 140 },
        config: {
          queryTemplate: '{{input.objective}} {{input.department}}',
          resultLimit: 5,
        },
      },
      {
        id: 'step_research_agent',
        type: 'specialist_agent',
        title: 'Business Research Agent',
        description: 'Synthesizes findings, benchmarks, and operational options.',
        position: { x: 580, y: 140 },
        config: {
          agentId: 'business-research',
          promptTemplate:
            'Research options for objective "{{input.objective}}" in {{input.department}}. Internal knowledge context: {{steps.step_kb_lookup.outputSummary}}.',
          requestedTools: ['workspace:read_context', 'knowledge:search'],
        },
      },
      {
        id: 'step_orchestrator',
        type: 'orchestrator_task',
        title: 'AI Orchestrator Action Plan',
        description: 'Decomposes research into a structured multi-step operational brief.',
        position: { x: 840, y: 140 },
        config: {
          orchestratorPromptTemplate:
            'Build an internal operational action plan for "{{input.objective}}" using research summary: {{steps.step_research_agent.outputSummary}}.',
        },
      },
      {
        id: 'step_output_done',
        type: 'output',
        title: 'Research & Plan Summary',
        description: 'Outputs consolidated findings and next steps.',
        position: { x: 1100, y: 140 },
        config: {
          outputTemplate:
            'Objective: {{input.objective}}\n\nResearch Summary:\n{{steps.step_research_agent.outputSummary}}\n\nOrchestrator Brief:\n{{steps.step_orchestrator.outputSummary}}',
        },
      },
    ],
    edges: [
      {
        id: 'edge_1',
        sourceStepId: 'step_trigger',
        targetStepId: 'step_kb_lookup',
        label: 'Search Knowledge',
        isDefault: true,
        matchMode: 'all',
        rules: [],
      },
      {
        id: 'edge_2',
        sourceStepId: 'step_kb_lookup',
        targetStepId: 'step_research_agent',
        label: 'Run Research',
        isDefault: true,
        matchMode: 'all',
        rules: [],
      },
      {
        id: 'edge_3',
        sourceStepId: 'step_research_agent',
        targetStepId: 'step_orchestrator',
        label: 'Orchestrate Plan',
        isDefault: true,
        matchMode: 'all',
        rules: [],
      },
      {
        id: 'edge_4',
        sourceStepId: 'step_orchestrator',
        targetStepId: 'step_output_done',
        label: 'Publish Brief',
        isDefault: true,
        matchMode: 'all',
        rules: [],
      },
    ],
  },
  {
    id: 'data-extraction-ops-gate',
    name: 'Structured Intake & Operations Approval',
    description:
      'Extracts structured records from input payload, runs Business Operations planning, and enforces an Admin approval checkpoint.',
    category: 'document_intake',
    triggerType: 'event',
    failurePolicy: 'fail_fast',
    defaultMaxRetries: 0,
    steps: [
      {
        id: 'step_trigger',
        type: 'trigger',
        title: 'Intake Payload Trigger',
        description: 'Starts when a structured operational request arrives.',
        position: { x: 60, y: 140 },
        config: {
          triggerEventName: 'structured_intake_received',
          sampleInputJson: JSON.stringify(
            {
              rawNotes: 'PO #8841 from Apex Supplies for $14,200 due Net 30.',
              priority: 'high',
            },
            null,
            2
          ),
        },
      },
      {
        id: 'step_extract_agent',
        type: 'specialist_agent',
        title: 'Data Extraction Agent',
        description: 'Extracts normalized fields and highlights missing data.',
        position: { x: 320, y: 140 },
        config: {
          agentId: 'data-extraction',
          promptTemplate:
            'Extract all structured entities, amounts, dates, and missing fields from this intake: {{input.rawNotes}}',
          requestedTools: ['workspace:read_context', 'documents:search'],
        },
      },
      {
        id: 'step_ops_agent',
        type: 'specialist_agent',
        title: 'Business Operations Agent',
        description: 'Drafts execution checklist based on extracted entities.',
        position: { x: 580, y: 140 },
        config: {
          agentId: 'business-operations',
          promptTemplate:
            'Prepare an internal operational checklist for priority "{{input.priority}}" using extracted data: {{steps.step_extract_agent.outputSummary}}',
          requestedTools: ['workspace:read_context', 'knowledge:search'],
        },
      },
      {
        id: 'step_approval_gate',
        type: 'human_approval',
        title: 'Operations Lead Approval',
        description: 'Requires human confirmation before closing out the operational packet.',
        position: { x: 840, y: 140 },
        config: {
          approvalTitle: 'Approve operational intake packet',
          approvalSummary:
            'Confirm extracted entities and proposed operations checklist before completing workflow.',
          riskLevel: 'medium',
          requiredReviewerRole: 'specialist_or_admin',
        },
      },
      {
        id: 'step_output_done',
        type: 'output',
        title: 'Approved Operations Packet',
        description: 'Finalizes the approved operational output.',
        position: { x: 1100, y: 140 },
        config: {
          outputTemplate:
            'Intake approved.\nExtracted Summary: {{steps.step_extract_agent.outputSummary}}\nOperations Checklist: {{steps.step_ops_agent.outputSummary}}',
        },
      },
    ],
    edges: [
      {
        id: 'edge_1',
        sourceStepId: 'step_trigger',
        targetStepId: 'step_extract_agent',
        label: 'Extract Entities',
        isDefault: true,
        matchMode: 'all',
        rules: [],
      },
      {
        id: 'edge_2',
        sourceStepId: 'step_extract_agent',
        targetStepId: 'step_ops_agent',
        label: 'Draft Operations Plan',
        isDefault: true,
        matchMode: 'all',
        rules: [],
      },
      {
        id: 'edge_3',
        sourceStepId: 'step_ops_agent',
        targetStepId: 'step_approval_gate',
        label: 'Request Sign-off',
        isDefault: true,
        matchMode: 'all',
        rules: [],
      },
      {
        id: 'edge_4',
        sourceStepId: 'step_approval_gate',
        targetStepId: 'step_output_done',
        label: 'Finalize Packet',
        isDefault: true,
        matchMode: 'all',
        rules: [],
      },
    ],
  },
];

export function getWorkflowTemplateById(
  templateId: string
): WorkflowTemplate | undefined {
  return WORKFLOW_TEMPLATES.find((t) => t.id === templateId);
}
