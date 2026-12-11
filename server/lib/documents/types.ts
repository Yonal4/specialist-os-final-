import { z } from 'zod';
import type { AiOrganizationContext, AiUsageMetrics } from '../ai/types.ts';
import type { KnowledgeCitation } from '../knowledge/types.ts';

export const DOCUMENT_MAX_FILE_BYTES = 8 * 1024 * 1024; // 8 MB raw file limit

export const DOCUMENT_CATEGORIES = [
  'contract',
  'invoice',
  'purchase_order',
  'policy',
  'report',
  'receipt',
  'compliance',
  'general',
] as const;

export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];

export type DocumentStatus =
  | 'queued'
  | 'processing'
  | 'completed'
  | 'needs_review'
  | 'failed'
  | 'archived';

export type DocumentProcessingStage =
  | 'queued'
  | 'extracting_text'
  | 'ai_extracting'
  | 'validating'
  | 'completed'
  | 'failed';

export type DocumentComplianceStatus =
  | 'verified_with_evidence'
  | 'partially_verified'
  | 'evidence_missing'
  | 'issues_detected'
  | 'not_applicable';

export type DocumentExtractionMethod =
  | 'text_parser'
  | 'multimodal_vision'
  | 'hybrid'
  | 'none';

export const DOCUMENT_ALLOWED_MIME_TYPES = new Set([
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
  'text/html',
  'application/xml',
  'text/xml',
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/octet-stream',
]);

export interface DocumentExtractedFact {
  key: string;
  value: string;
  category: string;
  pageOrSection: string;
  verbatimQuote: string;
  confidence: 'high' | 'medium' | 'low';
}

export interface DocumentExtractedTable {
  title: string;
  headers: string[];
  rows: string[][];
  pageOrSection: string;
}

export interface DocumentMissingInfoItem {
  field: string;
  reason: string;
  severity: 'high' | 'medium' | 'low';
}

export interface DocumentUnreadableSection {
  location: string;
  reason: string;
}

export interface DocumentAiInterpretation {
  claim: string;
  basis: string;
  uncertaintyLevel: 'low' | 'medium' | 'high';
}

export interface DocumentAiAnalysis {
  documentType: string;
  summary: string;
  interpretations: DocumentAiInterpretation[];
  keyRisks: string[];
  uncertaintyScore: number;
  uncertaintyNotes: string;
  overallConfidence: number;
}

export interface DocumentValidationCheck {
  rule: string;
  status: 'passed' | 'warning' | 'failed' | 'unverified';
  detail: string;
  evidenceQuote: string;
  knowledgeCitationId?: string;
  knowledgeSourceTitle?: string;
}

export interface DocumentValidationResult {
  complianceStatus: DocumentComplianceStatus;
  summary: string;
  checks: DocumentValidationCheck[];
  knowledgeCitations: KnowledgeCitation[];
  warnings: string[];
}

export interface DocumentRecord {
  id: string;
  organizationId: string;
  title: string;
  category: DocumentCategory;
  description: string;
  validationFocus: string;
  tags: string[];
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  storageKey: string;
  status: DocumentStatus;
  lastActiveStatus: Exclude<DocumentStatus, 'archived'>;
  processingStage: DocumentProcessingStage;
  extractionMethod: DocumentExtractionMethod;
  extractedCharCount: number;
  rawExtractedTextPreview: string;
  fullExtractedText: string;
  extractedFacts: DocumentExtractedFact[];
  tables: DocumentExtractedTable[];
  missingInformation: DocumentMissingInfoItem[];
  unreadableSections: DocumentUnreadableSection[];
  aiAnalysis: DocumentAiAnalysis | null;
  validationResult: DocumentValidationResult | null;
  linkedKnowledgeSourceId: string;
  errorMessage: string;
  uploadedBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentProcessingJob {
  id: string;
  organizationId: string;
  documentId: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  stage: DocumentProcessingStage;
  errorMessage: string;
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  latencyMs: number;
  triggeredBy: string;
  startedAt: string;
  completedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentDashboardSummary {
  totalDocuments: number;
  activeDocuments: number;
  processingOrQueued: number;
  completedDocuments: number;
  needsReviewDocuments: number;
  failedDocuments: number;
  archivedDocuments: number;
  totalSizeBytes: number;
}

export const documentModelOutputSchema = z.object({
  ocrTranscript: z.string().max(40000).default(''),
  documentType: z.string().trim().min(1).max(120),
  summary: z.string().trim().min(1).max(4000),
  overallConfidence: z.number().int().min(0).max(100),
  uncertaintyScore: z.number().int().min(0).max(100),
  uncertaintyNotes: z.string().trim().max(1000).default(''),
  extractedFacts: z
    .array(
      z.object({
        key: z.string().trim().min(1).max(120),
        value: z.string().trim().min(1).max(600),
        category: z.string().trim().min(1).max(80).default('General'),
        pageOrSection: z.string().trim().max(120).default('Document'),
        verbatimQuote: z.string().trim().max(400).default(''),
        confidence: z.enum(['high', 'medium', 'low']).default('medium'),
      })
    )
    .max(60)
    .default([]),
  tables: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(160),
        headers: z.array(z.string().trim().max(120)).max(20),
        rows: z.array(z.array(z.string().trim().max(240)).max(20)).max(60),
        pageOrSection: z.string().trim().max(120).default('Document'),
      })
    )
    .max(10)
    .default([]),
  missingInformation: z
    .array(
      z.object({
        field: z.string().trim().min(1).max(140),
        reason: z.string().trim().min(1).max(400),
        severity: z.enum(['high', 'medium', 'low']).default('medium'),
      })
    )
    .max(30)
    .default([]),
  unreadableSections: z
    .array(
      z.object({
        location: z.string().trim().min(1).max(160),
        reason: z.string().trim().min(1).max(400),
      })
    )
    .max(20)
    .default([]),
  interpretations: z
    .array(
      z.object({
        claim: z.string().trim().min(1).max(500),
        basis: z.string().trim().min(1).max(400),
        uncertaintyLevel: z.enum(['low', 'medium', 'high']).default('medium'),
      })
    )
    .max(20)
    .default([]),
  keyRisks: z.array(z.string().trim().min(1).max(400)).max(15).default([]),
  validationChecks: z
    .array(
      z.object({
        rule: z.string().trim().min(1).max(180),
        status: z.enum(['passed', 'warning', 'failed', 'unverified']),
        detail: z.string().trim().min(1).max(500),
        evidenceQuote: z.string().trim().max(400).default(''),
        knowledgeCitationId: z.string().trim().max(128).optional(),
      })
    )
    .max(25)
    .default([]),
  validationSummary: z.string().trim().max(1500).default(''),
  proposedComplianceStatus: z
    .enum([
      'verified_with_evidence',
      'partially_verified',
      'evidence_missing',
      'issues_detected',
      'not_applicable',
    ])
    .default('evidence_missing'),
  warnings: z.array(z.string().trim().min(1).max(400)).max(20).default([]),
});

export type DocumentModelOutput = z.infer<typeof documentModelOutputSchema>;

export interface DocumentAnalyzerRequest {
  title: string;
  category: DocumentCategory;
  description: string;
  validationFocus: string;
  fileName: string;
  mimeType: string;
  extractedText: string;
  rawBuffer: Buffer;
  includeBinaryInline: boolean;
  organizationContext: AiOrganizationContext | null;
  knowledgeCitations: KnowledgeCitation[];
}

export interface DocumentAnalyzerResponse {
  output: DocumentModelOutput;
  usage: AiUsageMetrics;
  latencyMs: number;
  provider: string;
  model: string;
}

export interface DocumentAnalyzerClient {
  readonly id: string;
  readonly model: string;
  isConfigured(): boolean;
  analyzeDocument(
    request: DocumentAnalyzerRequest,
    signal?: AbortSignal
  ): Promise<DocumentAnalyzerResponse>;
}
