import type { Schema } from '@google/genai';
import type { z } from 'zod';
import type { AiAttachmentInput, AiOrganizationContext, AiUsageMetrics } from '../ai/types.ts';
import type { ControlledToolId } from '../orchestrator/types.ts';

export const SPECIALIST_AGENT_IDS = [
  'document-analysis',
  'business-research',
  'data-extraction',
  'compliance-checking',
  'business-operations',
] as const;

export type SpecialistAgentId = (typeof SPECIALIST_AGENT_IDS)[number];

export type SpecialistAgentStatus = 'active' | 'paused';
export type SpecialistAgentExecutionStatus = 'completed' | 'awaiting_approval' | 'failed';
export type SpecialistAgentTriggerSource = 'orchestrator' | 'direct_test' | 'workflow';

export interface AgentCapabilityDescriptor {
  id: string;
  title: string;
  description: string;
}

export interface AgentInputParameterDescriptor {
  key: string;
  label: string;
  required: boolean;
  description: string;
}

export interface AgentOutputFieldDescriptor {
  key: string;
  type: string;
  description: string;
}

export interface SpecialistAgentDefinition {
  id: SpecialistAgentId;
  name: string;
  shortRole: string;
  domain: string;
  description: string;
  capabilities: AgentCapabilityDescriptor[];
  inputContract: {
    summary: string;
    acceptsAttachments: boolean;
    parameters: AgentInputParameterDescriptor[];
  };
  outputContract: {
    summary: string;
    fields: AgentOutputFieldDescriptor[];
  };
  outputSchema: z.ZodType<Record<string, unknown>>;
  geminiResponseSchema: Schema;
  defaultSystemInstruction: string;
  defaultAllowedTools: ControlledToolId[];
  maxAllowedTools: ControlledToolId[];
  defaultConfidenceThreshold: number;
  sensitiveActionGate: boolean;
}

export interface SpecialistAgentConfigRecord {
  id: SpecialistAgentId;
  organizationId: string;
  agentId: SpecialistAgentId;
  status: SpecialistAgentStatus;
  activeVersionId: string;
  activeVersionNumber: number;
  confidenceThreshold: number;
  requireHumanApproval: boolean;
  allowedTools: ControlledToolId[];
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface SpecialistAgentVersionRecord {
  id: string;
  organizationId: string;
  agentId: SpecialistAgentId;
  versionNumber: number;
  systemInstruction: string;
  changeNote: string;
  createdBy: string;
  createdAt: string;
}

export interface SpecialistAgentExecutionRecord {
  id: string;
  organizationId: string;
  agentId: SpecialistAgentId;
  agentName: string;
  versionId: string;
  versionNumber: number;
  userId: string;
  orchestrationTaskId: string;
  triggerSource: SpecialistAgentTriggerSource;
  status: SpecialistAgentExecutionStatus;
  inputSummary: string;
  outputSummary: string;
  structuredOutput: Record<string, unknown> | null;
  toolsUsed: ControlledToolId[];
  confidenceScore: number;
  requiresHumanApproval: boolean;
  approvalReason: string;
  errorMessage: string;
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  latencyMs: number;
  createdAt: string;
}

export interface SpecialistAgentUsageMetrics {
  totalRuns: number;
  completedRuns: number;
  approvalRequiredRuns: number;
  failedRuns: number;
  totalTokens: number;
  averageLatencyMs: number;
  lastExecutedAt: string | null;
}

export interface SpecialistAgentDirectoryEntry {
  definition: Omit<
    SpecialistAgentDefinition,
    'outputSchema' | 'geminiResponseSchema' | 'defaultSystemInstruction'
  >;
  config: SpecialistAgentConfigRecord;
  activeVersion: SpecialistAgentVersionRecord;
  metrics: SpecialistAgentUsageMetrics;
  canManageConfig: boolean;
}

export interface AgentModelRequest {
  definition: SpecialistAgentDefinition;
  systemInstruction: string;
  prompt: string;
  parameters: Record<string, string>;
  attachments: AiAttachmentInput[];
  organizationContext: AiOrganizationContext | null;
  toolContextNotes: string[];
}

export interface AgentModelResponse {
  structuredOutput: Record<string, unknown>;
  usage: AiUsageMetrics;
  latencyMs: number;
}

export interface AgentModelClient {
  readonly id: string;
  readonly model: string;
  isConfigured(): boolean;
  executeAgent(
    request: AgentModelRequest,
    signal?: AbortSignal
  ): Promise<AgentModelResponse>;
}
