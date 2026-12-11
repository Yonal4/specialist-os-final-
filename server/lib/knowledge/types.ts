export type KnowledgeProcessingStatus = 'pending' | 'processing' | 'indexed' | 'failed';
export type KnowledgeItemStatus = 'active' | 'archived';
export type KnowledgeProcessingJobStatus = 'queued' | 'processing' | 'completed' | 'failed';
export type KnowledgeProcessingStage =
  | 'queued'
  | 'extracting'
  | 'chunking'
  | 'indexing'
  | 'completed'
  | 'failed';

export const KNOWLEDGE_MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB raw file limit

export const KNOWLEDGE_ALLOWED_MIME_TYPES = new Set([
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

export interface KnowledgeCollectionRecord {
  id: string;
  organizationId: string;
  name: string;
  description: string;
  status: KnowledgeItemStatus;
  sourceCount: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeSourceRecord {
  id: string;
  organizationId: string;
  collectionId: string;
  title: string;
  description: string;
  tags: string[];
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  storageKey: string;
  processingStatus: KnowledgeProcessingStatus;
  status: KnowledgeItemStatus;
  chunkCount: number;
  extractedCharCount: number;
  errorMessage: string;
  uploadedBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeProcessingRecord {
  id: string;
  organizationId: string;
  sourceId: string;
  status: KnowledgeProcessingJobStatus;
  stage: KnowledgeProcessingStage;
  errorMessage: string;
  chunkCount: number;
  triggeredBy: string;
  startedAt: string;
  completedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeChunkRecord {
  id: string;
  organizationId: string;
  sourceId: string;
  collectionId: string;
  chunkIndex: number;
  content: string;
  charCount: number;
  tokenEstimate: number;
  createdAt: string;
}

export interface KnowledgeCitation {
  chunkId: string;
  sourceId: string;
  sourceTitle: string;
  fileName: string;
  collectionId: string;
  collectionName: string;
  chunkIndex: number;
  snippet: string;
  score: number;
}

export interface KnowledgeDashboardSummary {
  totalCollections: number;
  activeCollections: number;
  totalSources: number;
  activeSources: number;
  indexedSources: number;
  processingOrPendingSources: number;
  failedSources: number;
  archivedSources: number;
  totalChunks: number;
  totalSizeBytes: number;
}
