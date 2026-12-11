import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { generateSecureToken } from '../lib/crypto.ts';
import { applyReliabilityAndValidationGuard, getDocumentAnalyzerClient } from '../lib/documents/geminiAnalyzer.ts';
import {
  DOCUMENT_MAX_FILE_BYTES,
  type DocumentCategory,
  type DocumentComplianceStatus,
  type DocumentDashboardSummary,
  type DocumentExtractionMethod,
  type DocumentProcessingJob,
  type DocumentRecord,
  type DocumentStatus,
} from '../lib/documents/types.ts';
import { ConflictError, NotFoundError, ValidationError } from '../lib/errors.ts';
import { extractKnowledgeText } from '../lib/knowledge/extractor.ts';
import { logger } from '../lib/logger.ts';
import type { PermissionKey } from '../lib/rbac.ts';
import { assertValidTenantId, type OrganizationRole } from '../lib/tenant.ts';
import { analyticsStore } from './analyticsStore.ts';
import { assertWithinUsageLimit } from './billingUsageService.ts';
import { conversationStore } from './conversationStore.ts';
import { knowledgeStore, resolveConfinedStoragePath } from './knowledgeStore.ts';
import { organizationStore } from './organizationStore.ts';
import { teamStore } from './teamStore.ts';

interface PersistedDocumentsSnapshot {
  documents: DocumentRecord[];
  jobs: DocumentProcessingJob[];
}

const BINARY_MULTIMODAL_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
]);

function sanitizeFileName(rawName: string): string {
  const base = path
    .basename(rawName || 'document.txt')
    .replace(/[\0<>:"/\\|?*]+/g, '_')
    .trim();
  return (base || 'document.txt').slice(0, 200);
}

function normalizeTags(rawTags?: string[]): string[] {
  if (!Array.isArray(rawTags)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of rawTags) {
    const clean = String(t).trim().slice(0, 40);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 12) break;
  }
  return out;
}

class DocumentStore {
  private readonly documents = new Map<string, DocumentRecord>();
  private readonly jobsByDoc = new Map<string, DocumentProcessingJob[]>();
  private readonly memoryFiles = new Map<string, Buffer>();
  private readonly activeRunPromises = new Map<string, Promise<DocumentRecord>>();

  private readonly persistencePath: string;
  private readonly filesRootDir: string;
  private persistenceEnabled: boolean;

  constructor() {
    this.persistenceEnabled = process.env.NODE_ENV !== 'test';
    this.persistencePath = path.resolve(process.cwd(), '.data', 'documents.json');
    this.filesRootDir = path.resolve(process.cwd(), '.data', 'document_files');
    if (this.persistenceEnabled) {
      this.loadFromDisk();
    }
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.persistencePath)) return;
      const raw = fs.readFileSync(this.persistencePath, 'utf8');
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw) as PersistedDocumentsSnapshot;
      for (const doc of parsed.documents || []) {
        // Recover interrupted processing states across restarts cleanly
        if (doc.status === 'processing' || doc.status === 'queued') {
          this.documents.set(doc.id, {
            ...doc,
            status: 'failed',
            lastActiveStatus: 'failed',
            processingStage: 'failed',
            errorMessage:
              doc.errorMessage ||
              'Server restarted while document was processing. Click Retry to reprocess.',
          });
        } else {
          this.documents.set(doc.id, doc);
        }
      }
      for (const job of parsed.jobs || []) {
        const normalizedJob: DocumentProcessingJob =
          job.status === 'processing' || job.status === 'queued'
            ? {
                ...job,
                status: 'failed',
                stage: 'failed',
                errorMessage: job.errorMessage || 'Interrupted by server restart.',
              }
            : job;
        const list = this.jobsByDoc.get(job.documentId) || [];
        list.push(normalizedJob);
        this.jobsByDoc.set(job.documentId, list);
      }
      for (const list of this.jobsByDoc.values()) {
        list.sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
      }
    } catch {
      // Ignore corrupt persistence snapshot
    }
  }

  private saveToDisk(): void {
    if (!this.persistenceEnabled) return;
    try {
      const dir = path.dirname(this.persistencePath);
      fs.mkdirSync(dir, { recursive: true });
      const allJobs: DocumentProcessingJob[] = [];
      for (const list of this.jobsByDoc.values()) {
        allJobs.push(...list);
      }
      const snapshot: PersistedDocumentsSnapshot = {
        documents: Array.from(this.documents.values()),
        jobs: allJobs,
      };
      fs.writeFileSync(this.persistencePath, JSON.stringify(snapshot), 'utf8');
    } catch {
      // Non-fatal
    }
  }

  private requireOrgMember(
    organizationId: string,
    userId: string,
    permission: PermissionKey = 'documents:view'
  ): { organizationId: string; userId: string; role: OrganizationRole } {
    if (!organizationId || organizationId === 'personal') {
      throw new ValidationError(
        'Document Intelligence is isolated per company workspace. Create or select a Company Workspace first.'
      );
    }
    assertValidTenantId(organizationId, 'organizationId');
    const perms = teamStore.assertPermission(
      organizationId,
      userId,
      permission,
      `You do not have "${permission}" permission in Document Intelligence.`
    );
    return { organizationId, userId, role: perms.effectiveRole };
  }

  private writeRawFile(storageKey: string, content: Buffer): void {
    resolveConfinedStoragePath(this.filesRootDir, storageKey);
    this.memoryFiles.set(storageKey, Buffer.from(content));
    if (!this.persistenceEnabled) return;
    const diskPath = resolveConfinedStoragePath(this.filesRootDir, storageKey);
    fs.mkdirSync(path.dirname(diskPath), { recursive: true });
    fs.writeFileSync(diskPath, content);
  }

  private readRawFile(storageKey: string): Buffer | null {
    const cached = this.memoryFiles.get(storageKey);
    if (cached) return Buffer.from(cached);
    if (!this.persistenceEnabled) return null;
    try {
      const diskPath = resolveConfinedStoragePath(this.filesRootDir, storageKey);
      if (!fs.existsSync(diskPath)) return null;
      const loaded = fs.readFileSync(diskPath);
      this.memoryFiles.set(storageKey, loaded);
      return Buffer.from(loaded);
    } catch {
      return null;
    }
  }

  private deleteRawFile(storageKey: string): void {
    this.memoryFiles.delete(storageKey);
    if (!this.persistenceEnabled) return;
    try {
      const diskPath = resolveConfinedStoragePath(this.filesRootDir, storageKey);
      if (fs.existsSync(diskPath)) {
        fs.unlinkSync(diskPath);
      }
    } catch {
      // Non-fatal
    }
  }

  getDashboardSummary(
    organizationId: string,
    userId: string
  ): DocumentDashboardSummary {
    this.requireOrgMember(organizationId, userId);
    let totalDocuments = 0;
    let activeDocuments = 0;
    let processingOrQueued = 0;
    let completedDocuments = 0;
    let needsReviewDocuments = 0;
    let failedDocuments = 0;
    let archivedDocuments = 0;
    let totalSizeBytes = 0;

    for (const doc of this.documents.values()) {
      if (doc.organizationId !== organizationId) continue;
      totalDocuments += 1;
      totalSizeBytes += doc.sizeBytes;
      if (doc.status === 'archived') {
        archivedDocuments += 1;
      } else {
        activeDocuments += 1;
        if (doc.status === 'queued' || doc.status === 'processing') {
          processingOrQueued += 1;
        } else if (doc.status === 'completed') {
          completedDocuments += 1;
        } else if (doc.status === 'needs_review') {
          needsReviewDocuments += 1;
        } else if (doc.status === 'failed') {
          failedDocuments += 1;
        }
      }
    }

    return {
      totalDocuments,
      activeDocuments,
      processingOrQueued,
      completedDocuments,
      needsReviewDocuments,
      failedDocuments,
      archivedDocuments,
      totalSizeBytes,
    };
  }

  listDocuments(params: {
    organizationId: string;
    userId: string;
    status?: DocumentStatus | 'all' | 'active';
    category?: DocumentCategory | 'all';
    search?: string;
  }): DocumentRecord[] {
    this.requireOrgMember(params.organizationId, params.userId, 'documents:manage');
    const q = (params.search || '').trim().toLowerCase();

    return Array.from(this.documents.values())
      .filter((doc) => {
        if (doc.organizationId !== params.organizationId) return false;
        if (params.status === 'active') {
          if (doc.status === 'archived') return false;
        } else if (params.status && params.status !== 'all') {
          if (doc.status !== params.status) return false;
        }
        if (params.category && params.category !== 'all') {
          if (doc.category !== params.category) return false;
        }
        if (q) {
          const hay = [
            doc.title,
            doc.fileName,
            doc.description,
            doc.category,
            doc.aiAnalysis?.documentType || '',
            doc.aiAnalysis?.summary || '',
            ...doc.tags,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      );
  }

  getDocumentDetail(params: {
    organizationId: string;
    documentId: string;
    userId: string;
  }): {
    document: DocumentRecord;
    processingJobs: DocumentProcessingJob[];
  } {
    this.requireOrgMember(params.organizationId, params.userId, 'documents:manage');
    assertValidTenantId(params.documentId, 'documentId');

    const doc = this.documents.get(params.documentId);
    if (!doc || doc.organizationId !== params.organizationId) {
      throw new NotFoundError('Document not found.');
    }

    const jobs = [...(this.jobsByDoc.get(doc.id) || [])].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    return {
      document: doc,
      processingJobs: jobs,
    };
  }

  async uploadDocument(params: {
    organizationId: string;
    userId: string;
    title?: string;
    category?: DocumentCategory;
    description?: string;
    validationFocus?: string;
    tags?: string[];
    fileName: string;
    mimeType: string;
    contentBuffer: Buffer;
    processMode?: 'async' | 'sync';
  }): Promise<{
    document: DocumentRecord;
    processingJob: DocumentProcessingJob;
  }> {
    this.requireOrgMember(params.organizationId, params.userId, 'documents:manage');

    if (params.contentBuffer.length === 0) {
      throw new ValidationError('Uploaded document cannot be empty.');
    }
    if (params.contentBuffer.length > DOCUMENT_MAX_FILE_BYTES) {
      throw new ValidationError(
        `Document exceeds maximum limit of ${Math.round(
          DOCUMENT_MAX_FILE_BYTES / (1024 * 1024)
        )} MB.`
      );
    }

    assertWithinUsageLimit(params.organizationId, 'documents', {
      actorUserId: params.userId,
    });

    const safeFileName = sanitizeFileName(params.fileName);
    const documentId = `doc_${generateSecureToken(10)}`;
    const storageKey = `${params.organizationId}/${documentId}_${safeFileName}`;
    const sha256 = crypto
      .createHash('sha256')
      .update(params.contentBuffer)
      .digest('hex');

    this.writeRawFile(storageKey, params.contentBuffer);

    const now = new Date().toISOString();
    const docTitle = (
      params.title?.trim() || safeFileName.replace(/\.[^/.]+$/, '') || safeFileName
    ).slice(0, 180);

    const record: DocumentRecord = {
      id: documentId,
      organizationId: params.organizationId,
      title: docTitle,
      category: params.category || 'general',
      description: (params.description || '').trim().slice(0, 1000),
      validationFocus: (params.validationFocus || '').trim().slice(0, 1000),
      tags: normalizeTags(params.tags),
      fileName: safeFileName,
      mimeType: params.mimeType.slice(0, 120),
      sizeBytes: params.contentBuffer.length,
      sha256,
      storageKey,
      status: 'queued',
      lastActiveStatus: 'queued',
      processingStage: 'queued',
      extractionMethod: 'none',
      extractedCharCount: 0,
      rawExtractedTextPreview: '',
      fullExtractedText: '',
      extractedFacts: [],
      tables: [],
      missingInformation: [],
      unreadableSections: [],
      aiAnalysis: null,
      validationResult: null,
      linkedKnowledgeSourceId: '',
      errorMessage: '',
      uploadedBy: params.userId,
      updatedBy: params.userId,
      createdAt: now,
      updatedAt: now,
    };

    const job: DocumentProcessingJob = {
      id: `djob_${generateSecureToken(8)}`,
      organizationId: params.organizationId,
      documentId,
      status: 'queued',
      stage: 'queued',
      errorMessage: '',
      provider: '',
      model: '',
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      latencyMs: 0,
      triggeredBy: params.userId,
      startedAt: '',
      completedAt: '',
      createdAt: now,
      updatedAt: now,
    };

    this.documents.set(record.id, record);
    this.jobsByDoc.set(record.id, [job]);
    this.saveToDisk();

    if (params.processMode === 'sync') {
      const processedDoc = await this.executeProcessingJob({
        organizationId: params.organizationId,
        documentId: record.id,
        jobId: job.id,
        userId: params.userId,
      });
      const updatedJobs = this.jobsByDoc.get(record.id) || [job];
      return {
        document: processedDoc,
        processingJob: updatedJobs[0]!,
      };
    }

    // Queue asynchronous execution so the upload returns promptly with live stage tracking
    const runPromise = new Promise<DocumentRecord>((resolve) => {
      setTimeout(() => {
        this.executeProcessingJob({
          organizationId: params.organizationId,
          documentId: record.id,
          jobId: job.id,
          userId: params.userId,
        })
          .then(resolve)
          .catch(() => {
            resolve(this.documents.get(record.id) || record);
          })
          .finally(() => {
            this.activeRunPromises.delete(record.id);
          });
      }, 25);
    });
    this.activeRunPromises.set(record.id, runPromise);

    return {
      document: record,
      processingJob: job,
    };
  }

  async reprocessDocument(params: {
    organizationId: string;
    documentId: string;
    userId: string;
    processMode?: 'async' | 'sync';
    validationFocus?: string;
  }): Promise<{
    document: DocumentRecord;
    processingJob: DocumentProcessingJob;
  }> {
    this.requireOrgMember(params.organizationId, params.userId, 'documents:delete');
    assertValidTenantId(params.documentId, 'documentId');

    const existing = this.documents.get(params.documentId);
    if (!existing || existing.organizationId !== params.organizationId) {
      throw new NotFoundError('Document not found.');
    }

    if (existing.status === 'processing' || existing.status === 'queued') {
      throw new ConflictError('Document is already queued or actively processing.');
    }

    assertWithinUsageLimit(params.organizationId, 'documents', {
      actorUserId: params.userId,
    });

    const now = new Date().toISOString();
    const job: DocumentProcessingJob = {
      id: `djob_${generateSecureToken(8)}`,
      organizationId: params.organizationId,
      documentId: existing.id,
      status: 'queued',
      stage: 'queued',
      errorMessage: '',
      provider: '',
      model: '',
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      latencyMs: 0,
      triggeredBy: params.userId,
      startedAt: '',
      completedAt: '',
      createdAt: now,
      updatedAt: now,
    };

    const existingJobs = [...(this.jobsByDoc.get(existing.id) || [])];
    existingJobs.unshift(job);
    this.jobsByDoc.set(existing.id, existingJobs.slice(0, 25));

    const updatedDoc: DocumentRecord = {
      ...existing,
      validationFocus:
        params.validationFocus !== undefined
          ? params.validationFocus.trim().slice(0, 1000)
          : existing.validationFocus,
      status: 'queued',
      lastActiveStatus: 'queued',
      processingStage: 'queued',
      errorMessage: '',
      updatedBy: params.userId,
      updatedAt: now,
    };
    this.documents.set(updatedDoc.id, updatedDoc);
    this.saveToDisk();

    if (params.processMode === 'sync') {
      const processed = await this.executeProcessingJob({
        organizationId: params.organizationId,
        documentId: updatedDoc.id,
        jobId: job.id,
        userId: params.userId,
      });
      const updatedJobs = this.jobsByDoc.get(updatedDoc.id) || [job];
      return {
        document: processed,
        processingJob: updatedJobs[0]!,
      };
    }

    const runPromise = new Promise<DocumentRecord>((resolve) => {
      setTimeout(() => {
        this.executeProcessingJob({
          organizationId: params.organizationId,
          documentId: updatedDoc.id,
          jobId: job.id,
          userId: params.userId,
        })
          .then(resolve)
          .catch(() => {
            resolve(this.documents.get(updatedDoc.id) || updatedDoc);
          })
          .finally(() => {
            this.activeRunPromises.delete(updatedDoc.id);
          });
      }, 25);
    });
    this.activeRunPromises.set(updatedDoc.id, runPromise);

    return {
      document: updatedDoc,
      processingJob: job,
    };
  }

  async waitForProcessing(documentId: string): Promise<DocumentRecord | null> {
    const active = this.activeRunPromises.get(documentId);
    if (active) {
      return active;
    }
    return this.documents.get(documentId) || null;
  }

  private updateStage(
    documentId: string,
    jobId: string,
    patch: {
      docStatus?: DocumentStatus;
      stage: DocumentRecord['processingStage'];
      errorMessage?: string;
    }
  ): void {
    const doc = this.documents.get(documentId);
    const now = new Date().toISOString();
    if (doc) {
      const nextStatus = patch.docStatus || doc.status;
      this.documents.set(documentId, {
        ...doc,
        status: nextStatus,
        lastActiveStatus:
          nextStatus === 'archived' ? doc.lastActiveStatus : nextStatus,
        processingStage: patch.stage,
        errorMessage:
          patch.errorMessage !== undefined ? patch.errorMessage : doc.errorMessage,
        updatedAt: now,
      });
    }

    const jobs = [...(this.jobsByDoc.get(documentId) || [])];
    const idx = jobs.findIndex((j) => j.id === jobId);
    if (idx >= 0) {
      jobs[idx] = {
        ...jobs[idx]!,
        status:
          patch.stage === 'failed'
            ? 'failed'
            : patch.stage === 'completed'
              ? 'completed'
              : 'processing',
        stage: patch.stage,
        startedAt: jobs[idx]!.startedAt || now,
        errorMessage:
          patch.errorMessage !== undefined
            ? patch.errorMessage
            : jobs[idx]!.errorMessage,
        updatedAt: now,
      };
      this.jobsByDoc.set(documentId, jobs);
    }
    this.saveToDisk();
  }

  private async executeProcessingJob(params: {
    organizationId: string;
    documentId: string;
    jobId: string;
    userId: string;
  }): Promise<DocumentRecord> {
    const doc = this.documents.get(params.documentId);
    if (!doc || doc.organizationId !== params.organizationId) {
      throw new NotFoundError('Document not found.');
    }

    const failJob = (message: string): DocumentRecord => {
      const finishedAt = new Date().toISOString();
      const safeErr = message.slice(0, 500);
      const currentDoc = this.documents.get(params.documentId) || doc;
      const failedDoc: DocumentRecord = {
        ...currentDoc,
        status: 'failed',
        lastActiveStatus: 'failed',
        processingStage: 'failed',
        errorMessage: safeErr,
        updatedBy: params.userId,
        updatedAt: finishedAt,
      };
      this.documents.set(failedDoc.id, failedDoc);

      const jobs = [...(this.jobsByDoc.get(failedDoc.id) || [])];
      const idx = jobs.findIndex((j) => j.id === params.jobId);
      if (idx >= 0) {
        jobs[idx] = {
          ...jobs[idx]!,
          status: 'failed',
          stage: 'failed',
          errorMessage: safeErr,
          completedAt: finishedAt,
          updatedAt: finishedAt,
        };
        this.jobsByDoc.set(failedDoc.id, jobs);
      }
      this.saveToDisk();

      const actorIdent = teamStore.resolveUserIdentity(params.userId);
      analyticsStore.recordActivityEvent({
        organizationId: params.organizationId,
        dedupeKey: `doc_fail:${params.jobId}`,
        category: 'documents',
        eventType: 'document_processing_failed',
        status: 'error',
        actorUserId: params.userId,
        actorEmail: actorIdent.email,
        title: `Document processing failed: ${failedDoc.title}`,
        summary: safeErr,
        resourceType: 'document',
        resourceId: failedDoc.id,
        createdAt: finishedAt,
      });

      logger.info('Document Intelligence processing failed', {
        organizationId: params.organizationId,
        documentId: params.documentId,
        error: safeErr,
      });
      return failedDoc;
    };

    try {
      this.updateStage(doc.id, params.jobId, {
        docStatus: 'processing',
        stage: 'extracting_text',
        errorMessage: '',
      });

      const rawBuffer = this.readRawFile(doc.storageKey);
      if (!rawBuffer) {
        return failJob('Stored document binary could not be read from private storage.');
      }

      const isImage = doc.mimeType.startsWith('image/');
      let localText = '';
      let extractionMethod: DocumentExtractionMethod = 'none';

      if (!isImage) {
        const textRes = await extractKnowledgeText({
          buffer: rawBuffer,
          mimeType: doc.mimeType,
          fileName: doc.fileName,
        });
        if (textRes.ok && textRes.text.trim()) {
          localText = textRes.text.trim();
          extractionMethod = 'text_parser';
        }
      }

      const canUseBinaryMultimodal =
        BINARY_MULTIMODAL_MIME_TYPES.has(doc.mimeType) &&
        rawBuffer.length <= DOCUMENT_MAX_FILE_BYTES &&
        (isImage || localText.length < 150);

      if (!localText && !canUseBinaryMultimodal) {
        return failJob(
          'Unable to extract readable text from this file format. Upload a selectable PDF, image, CSV, Markdown, JSON, or plain text document.'
        );
      }

      if (localText && canUseBinaryMultimodal) {
        extractionMethod = 'hybrid';
      } else if (!localText && canUseBinaryMultimodal) {
        extractionMethod = 'multimodal_vision';
      }

      this.updateStage(doc.id, params.jobId, {
        docStatus: 'processing',
        stage: 'ai_extracting',
      });

      const bundle = organizationStore.getOrganizationBundle(
        params.organizationId,
        params.userId
      );
      const orgContext = {
        organizationId: bundle.organization.id,
        name: bundle.organization.name,
        industry: bundle.organization.industry,
        companySize: bundle.organization.companySize,
        tagline: bundle.profile.tagline,
        country: bundle.profile.country,
        currency: bundle.profile.currency,
        timezone: bundle.profile.timezone,
      };

      const knowledgeQuery = [
        doc.title,
        doc.category.replace(/_/g, ' '),
        doc.validationFocus,
        localText.slice(0, 300),
      ]
        .filter(Boolean)
        .join(' ')
        .slice(0, 500);

      const knowledgeCitations = knowledgeStore.retrieveForAiContext({
        organizationId: params.organizationId,
        userId: params.userId,
        query: knowledgeQuery,
        limit: 5,
      });

      const client = getDocumentAnalyzerClient();
      const analysisRes = await client.analyzeDocument({
        title: doc.title,
        category: doc.category,
        description: doc.description,
        validationFocus: doc.validationFocus,
        fileName: doc.fileName,
        mimeType: doc.mimeType,
        extractedText: localText,
        rawBuffer,
        includeBinaryInline: canUseBinaryMultimodal,
        organizationContext: orgContext,
        knowledgeCitations,
      });

      this.updateStage(doc.id, params.jobId, {
        docStatus: 'processing',
        stage: 'validating',
      });

      const combinedText = (
        localText ||
        analysisRes.output.ocrTranscript.trim() ||
        ''
      ).slice(0, 60000);

      const guarded = applyReliabilityAndValidationGuard({
        rawOutput: analysisRes.output,
        knowledgeCitations,
      });

      const finishedAt = new Date().toISOString();
      const currentDoc = this.documents.get(doc.id) || doc;
      const finalDoc: DocumentRecord = {
        ...currentDoc,
        status: guarded.recommendedStatus,
        lastActiveStatus: guarded.recommendedStatus,
        processingStage: 'completed',
        extractionMethod,
        extractedCharCount: combinedText.length,
        rawExtractedTextPreview: combinedText.slice(0, 2400),
        fullExtractedText: combinedText,
        extractedFacts: analysisRes.output.extractedFacts,
        tables: analysisRes.output.tables,
        missingInformation: analysisRes.output.missingInformation,
        unreadableSections: analysisRes.output.unreadableSections,
        aiAnalysis: guarded.aiAnalysis,
        validationResult: guarded.validationResult,
        errorMessage: '',
        updatedBy: params.userId,
        updatedAt: finishedAt,
      };
      this.documents.set(finalDoc.id, finalDoc);

      const jobs = [...(this.jobsByDoc.get(finalDoc.id) || [])];
      const idx = jobs.findIndex((j) => j.id === params.jobId);
      if (idx >= 0) {
        jobs[idx] = {
          ...jobs[idx]!,
          status: 'completed',
          stage: 'completed',
          errorMessage: '',
          provider: analysisRes.provider,
          model: analysisRes.model,
          promptTokens: analysisRes.usage.promptTokens,
          completionTokens: analysisRes.usage.completionTokens,
          totalTokens: analysisRes.usage.totalTokens,
          latencyMs: analysisRes.latencyMs,
          completedAt: finishedAt,
          updatedAt: finishedAt,
        };
        this.jobsByDoc.set(finalDoc.id, jobs);
      }

      conversationStore.recordUsage({
        organizationId: params.organizationId,
        userId: params.userId,
        conversationId: 'document_intelligence',
        messageId: finalDoc.id,
        provider: analysisRes.provider,
        model: analysisRes.model,
        status: 'success',
        promptTokens: analysisRes.usage.promptTokens,
        completionTokens: analysisRes.usage.completionTokens,
        totalTokens: analysisRes.usage.totalTokens,
        latencyMs: analysisRes.latencyMs,
        module: 'document_intelligence',
      });

      this.saveToDisk();

      const actorIdent = teamStore.resolveUserIdentity(params.userId);
      analyticsStore.recordActivityEvent({
        organizationId: params.organizationId,
        dedupeKey: `doc_done:${params.jobId}`,
        category: 'documents',
        eventType:
          finalDoc.status === 'needs_review'
            ? 'document_needs_review'
            : 'document_processed',
        status: finalDoc.status === 'needs_review' ? 'warning' : 'success',
        actorUserId: params.userId,
        actorEmail: actorIdent.email,
        title: `Analyzed document: ${finalDoc.title}`,
        summary: `${finalDoc.extractedFacts.length} facts extracted · Compliance: ${guarded.validationResult.complianceStatus.replace(/_/g, ' ')}`,
        resourceType: 'document',
        resourceId: finalDoc.id,
        metadata: {
          factCount: finalDoc.extractedFacts.length,
          warningCount: guarded.validationResult.warnings.length,
          totalTokens: analysisRes.usage.totalTokens,
        },
        createdAt: finishedAt,
      });

      logger.info('Document Intelligence processing completed', {
        organizationId: params.organizationId,
        documentId: finalDoc.id,
        status: finalDoc.status,
        complianceStatus: guarded.validationResult.complianceStatus,
        factCount: finalDoc.extractedFacts.length,
        warningCount: guarded.validationResult.warnings.length,
      });

      return finalDoc;
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Document Intelligence processing failed unexpectedly.';
      return failJob(msg);
    }
  }

  updateDocumentMetadata(params: {
    organizationId: string;
    documentId: string;
    userId: string;
    title?: string;
    category?: DocumentCategory;
    description?: string;
    validationFocus?: string;
    tags?: string[];
    archived?: boolean;
  }): DocumentRecord {
    this.requireOrgMember(params.organizationId, params.userId, 'documents:manage');
    assertValidTenantId(params.documentId, 'documentId');

    const existing = this.documents.get(params.documentId);
    if (!existing || existing.organizationId !== params.organizationId) {
      throw new NotFoundError('Document not found.');
    }

    const nextTitle =
      params.title !== undefined
        ? params.title.trim().slice(0, 180)
        : existing.title;
    if (!nextTitle) {
      throw new ValidationError('Document title cannot be empty.');
    }

    let nextStatus = existing.status;
    if (params.archived === true) {
      nextStatus = 'archived';
    } else if (params.archived === false && existing.status === 'archived') {
      nextStatus = existing.lastActiveStatus || 'completed';
    }

    const updated: DocumentRecord = {
      ...existing,
      title: nextTitle,
      category: params.category ?? existing.category,
      description:
        params.description !== undefined
          ? params.description.trim().slice(0, 1000)
          : existing.description,
      validationFocus:
        params.validationFocus !== undefined
          ? params.validationFocus.trim().slice(0, 1000)
          : existing.validationFocus,
      tags: params.tags !== undefined ? normalizeTags(params.tags) : existing.tags,
      status: nextStatus,
      updatedBy: params.userId,
      updatedAt: new Date().toISOString(),
    };

    this.documents.set(updated.id, updated);
    this.saveToDisk();
    return updated;
  }

  deleteDocument(params: {
    organizationId: string;
    documentId: string;
    userId: string;
  }): { deleted: true; id: string } {
    const membershipPerms = this.requireOrgMember(
      params.organizationId,
      params.userId,
      'documents:delete'
    );
    assertValidTenantId(params.documentId, 'documentId');

    const existing = this.documents.get(params.documentId);
    if (!existing || existing.organizationId !== params.organizationId) {
      throw new NotFoundError('Document not found.');
    }

    this.deleteRawFile(existing.storageKey);
    this.documents.delete(existing.id);
    this.jobsByDoc.delete(existing.id);
    this.saveToDisk();

    const actorIdent = teamStore.resolveUserIdentity(params.userId);
    analyticsStore.recordSecurityAudit({
      organizationId: params.organizationId,
      dedupeKey: `doc_deleted:${existing.id}`,
      category: 'data_lifecycle',
      eventType: 'document_deleted',
      severity: 'medium',
      actorUserId: params.userId,
      actorEmail: actorIdent.email,
      actorRole: membershipPerms.role,
      targetId: existing.id,
      summary: `Permanently deleted document "${existing.title}" (${existing.fileName}).`,
    });

    return {
      deleted: true,
      id: existing.id,
    };
  }

  getRawFileForDownload(params: {
    organizationId: string;
    documentId: string;
    userId: string;
  }): {
    buffer: Buffer;
    fileName: string;
    mimeType: string;
  } {
    this.requireOrgMember(params.organizationId, params.userId);
    assertValidTenantId(params.documentId, 'documentId');

    const existing = this.documents.get(params.documentId);
    if (!existing || existing.organizationId !== params.organizationId) {
      throw new NotFoundError('Document not found.');
    }

    const buffer = this.readRawFile(existing.storageKey);
    if (!buffer) {
      throw new NotFoundError('Original document file is unavailable in storage.');
    }

    return {
      buffer,
      fileName: sanitizeFileName(existing.fileName),
      mimeType: existing.mimeType || 'application/octet-stream',
    };
  }

  buildExportPayload(params: {
    organizationId: string;
    documentId: string;
    userId: string;
    format: 'json' | 'markdown';
  }): {
    content: string;
    contentType: string;
    fileName: string;
  } {
    const { document: doc, processingJobs } = this.getDocumentDetail(params);
    const baseName = sanitizeFileName(doc.fileName.replace(/\.[^/.]+$/, '') || doc.id);

    if (params.format === 'json') {
      return {
        content: JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            document: {
              id: doc.id,
              organizationId: doc.organizationId,
              title: doc.title,
              category: doc.category,
              fileName: doc.fileName,
              mimeType: doc.mimeType,
              sizeBytes: doc.sizeBytes,
              sha256: doc.sha256,
              status: doc.status,
              extractionMethod: doc.extractionMethod,
            },
            extractedFacts: doc.extractedFacts,
            tables: doc.tables,
            missingInformation: doc.missingInformation,
            unreadableSections: doc.unreadableSections,
            aiAnalysis: doc.aiAnalysis,
            validationResult: doc.validationResult,
            processingJobs,
          },
          null,
          2
        ),
        contentType: 'application/json; charset=utf-8',
        fileName: `${baseName}_intelligence_report.json`,
      };
    }

    const lines: string[] = [
      `# Document Intelligence Report: ${doc.title}`,
      '',
      `- **Document ID:** ${doc.id}`,
      `- **Category:** ${doc.category}`,
      `- **Original File:** ${doc.fileName} (${doc.mimeType}, ${doc.sizeBytes} bytes)`,
      `- **SHA-256:** \`${doc.sha256}\``,
      `- **Status:** ${doc.status}`,
      `- **Compliance Status:** ${doc.validationResult?.complianceStatus || 'not_applicable'}`,
      `- **Overall Confidence:** ${doc.aiAnalysis?.overallConfidence ?? 0}%`,
      '',
      '## AI Summary & Analysis',
      doc.aiAnalysis?.summary || doc.errorMessage || 'No AI analysis available.',
      '',
    ];

    if (doc.extractedFacts.length > 0) {
      lines.push('## Extracted Facts (Grounded Verbatim)');
      for (const f of doc.extractedFacts) {
        lines.push(
          `- **${f.key}:** ${f.value} _(${f.confidence} · ${f.pageOrSection})_${
            f.verbatimQuote ? ` — Quote: "${f.verbatimQuote}"` : ''
          }`
        );
      }
      lines.push('');
    }

    if (doc.aiAnalysis && doc.aiAnalysis.interpretations.length > 0) {
      lines.push('## AI Interpretations (Distinct From Facts)');
      for (const interp of doc.aiAnalysis.interpretations) {
        lines.push(
          `- **${interp.claim}** _(Uncertainty: ${interp.uncertaintyLevel})_ — Basis: ${interp.basis}`
        );
      }
      lines.push('');
    }

    if (doc.validationResult) {
      lines.push('## Validation & Policy Checks');
      lines.push(doc.validationResult.summary);
      for (const chk of doc.validationResult.checks) {
        lines.push(
          `- **[${chk.status.toUpperCase()}] ${chk.rule}:** ${chk.detail}${
            chk.evidenceQuote ? ` | Doc Quote: "${chk.evidenceQuote}"` : ''
          }${chk.knowledgeSourceTitle ? ` | Policy: ${chk.knowledgeSourceTitle}` : ''}`
        );
      }
      lines.push('');
    }

    if (doc.missingInformation.length > 0 || doc.unreadableSections.length > 0) {
      lines.push('## Missing Information & Unreadable Sections');
      for (const m of doc.missingInformation) {
        lines.push(`- [Missing · ${m.severity}] **${m.field}:** ${m.reason}`);
      }
      for (const u of doc.unreadableSections) {
        lines.push(`- [Unreadable] **${u.location}:** ${u.reason}`);
      }
      lines.push('');
    }

    return {
      content: lines.join('\n'),
      contentType: 'text/markdown; charset=utf-8',
      fileName: `${baseName}_intelligence_report.md`,
    };
  }

  async publishToKnowledgeHub(params: {
    organizationId: string;
    documentId: string;
    collectionId: string;
    userId: string;
    title?: string;
  }) {
    this.requireOrgMember(params.organizationId, params.userId);
    assertValidTenantId(params.documentId, 'documentId');

    const doc = this.documents.get(params.documentId);
    if (!doc || doc.organizationId !== params.organizationId) {
      throw new NotFoundError('Document not found.');
    }

    if (!doc.fullExtractedText.trim() && doc.extractedFacts.length === 0) {
      throw new ConflictError(
        'Cannot publish an unextracted or empty document to Knowledge Hub. Run or retry extraction first.'
      );
    }

    const reportTextParts = [
      `# ${doc.title}`,
      doc.aiAnalysis?.summary ? `\nSummary: ${doc.aiAnalysis.summary}` : '',
      doc.extractedFacts.length > 0
        ? `\nExtracted Facts:\n${doc.extractedFacts
            .map((f) => `- ${f.key}: ${f.value} (${f.pageOrSection})`)
            .join('\n')}`
        : '',
      doc.fullExtractedText ? `\nDocument Content:\n${doc.fullExtractedText}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const safeTitle = (params.title?.trim() || doc.title).slice(0, 180);
    const kbResult = await knowledgeStore.uploadSource({
      organizationId: params.organizationId,
      userId: params.userId,
      collectionId: params.collectionId,
      title: safeTitle,
      description:
        doc.description ||
        `Published from Document Intelligence (${doc.category} · ${doc.fileName}).`,
      tags: Array.from(new Set([...doc.tags, doc.category, 'document-intelligence'])).slice(
        0,
        12
      ),
      fileName: `${sanitizeFileName(doc.fileName.replace(/\.[^/.]+$/, '') || doc.id)}.md`,
      mimeType: 'text/markdown',
      contentBuffer: Buffer.from(reportTextParts, 'utf8'),
      processImmediately: true,
    });

    const updatedDoc: DocumentRecord = {
      ...doc,
      linkedKnowledgeSourceId: kbResult.source.id,
      updatedBy: params.userId,
      updatedAt: new Date().toISOString(),
    };
    this.documents.set(updatedDoc.id, updatedDoc);
    this.saveToDisk();

    return {
      document: updatedDoc,
      knowledgeResult: kbResult,
    };
  }

  /**
   * Read-only organization-scoped retrieval for Specialist Agents and Central AI Orchestrator.
   */
  searchForAgents(params: {
    organizationId: string;
    userId: string;
    query: string;
    limit?: number;
  }): {
    matches: Array<{
      documentId: string;
      title: string;
      category: DocumentCategory;
      fileName: string;
      status: DocumentStatus;
      complianceStatus: DocumentComplianceStatus;
      summary: string;
      keyFacts: Array<{ key: string; value: string; verbatimQuote: string }>;
      warnings: string[];
      missingCount: number;
    }>;
    totalOrgDocuments: number;
  } {
    if (!params.organizationId || params.organizationId === 'personal') {
      return { matches: [], totalOrgDocuments: 0 };
    }
    this.requireOrgMember(params.organizationId, params.userId);
    const limit = Math.min(10, Math.max(1, params.limit ?? 5));
    const terms = params.query
      .toLowerCase()
      .split(/[^a-z0-9_-]+/)
      .filter((t) => t.length >= 2);

    const activeDocs = Array.from(this.documents.values()).filter(
      (d) =>
        d.organizationId === params.organizationId &&
        d.status !== 'archived' &&
        (d.status === 'completed' || d.status === 'needs_review')
    );

    const scored = activeDocs
      .map((doc) => {
        const hay = [
          doc.title,
          doc.category,
          doc.fileName,
          doc.description,
          doc.aiAnalysis?.summary || '',
          doc.extractedFacts.map((f) => `${f.key} ${f.value}`).join(' '),
          doc.fullExtractedText.slice(0, 6000),
        ]
          .join(' ')
          .toLowerCase();

        let score = terms.length === 0 ? 1 : 0;
        for (const term of terms) {
          if (hay.includes(term)) score += 1;
        }
        return { doc, score };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    return {
      matches: scored.map(({ doc }) => ({
        documentId: doc.id,
        title: doc.title,
        category: doc.category,
        fileName: doc.fileName,
        status: doc.status,
        complianceStatus:
          doc.validationResult?.complianceStatus || 'not_applicable',
        summary: doc.aiAnalysis?.summary || '',
        keyFacts: doc.extractedFacts.slice(0, 8).map((f) => ({
          key: f.key,
          value: f.value,
          verbatimQuote: f.verbatimQuote,
        })),
        warnings: doc.validationResult?.warnings.slice(0, 5) || [],
        missingCount: doc.missingInformation.length,
      })),
      totalOrgDocuments: activeDocs.length,
    };
  }

  listDocumentsForAnalytics(organizationId: string): DocumentRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    return Array.from(this.documents.values())
      .filter((d) => d.organizationId === organizationId)
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
  }

  countProcessingJobsForPeriod(
    organizationId: string,
    startMs: number,
    endMs: number
  ): number {
    assertValidTenantId(organizationId, 'organizationId');
    let count = 0;
    for (const jobs of this.jobsByDoc.values()) {
      for (const job of jobs) {
        if (job.organizationId !== organizationId) continue;
        const ts = Date.parse(job.createdAt);
        if (Number.isFinite(ts) && ts >= startMs && ts < endMs) {
          count += 1;
        }
      }
    }
    return count;
  }

  clearAllForTesting(): void {
    this.persistenceEnabled = false;
    this.documents.clear();
    this.jobsByDoc.clear();
    this.memoryFiles.clear();
    this.activeRunPromises.clear();
  }
}

export const documentStore = new DocumentStore();
