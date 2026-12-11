import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { generateSecureToken } from '../lib/crypto.ts';
import { ConflictError, NotFoundError, ValidationError } from '../lib/errors.ts';
import {
  buildHighlightedSnippet,
  chunkExtractedText,
  extractKnowledgeText,
  scoreKnowledgeChunk,
  tokenizeQueryTerms,
} from '../lib/knowledge/extractor.ts';
import {
  KNOWLEDGE_MAX_FILE_BYTES,
  type KnowledgeChunkRecord,
  type KnowledgeCitation,
  type KnowledgeCollectionRecord,
  type KnowledgeDashboardSummary,
  type KnowledgeItemStatus,
  type KnowledgeProcessingRecord,
  type KnowledgeSourceRecord,
} from '../lib/knowledge/types.ts';
import type { PermissionKey } from '../lib/rbac.ts';
import { assertValidTenantId } from '../lib/tenant.ts';
import { teamStore } from './teamStore.ts';

interface PersistedKnowledgeSnapshot {
  collections: KnowledgeCollectionRecord[];
  sources: KnowledgeSourceRecord[];
  processingJobs: KnowledgeProcessingRecord[];
  chunks: KnowledgeChunkRecord[];
}

export function resolveConfinedStoragePath(
  storageRoot: string,
  storageKey: string
): string {
  const cleanRoot = path.resolve(storageRoot);
  if (
    !storageKey ||
    storageKey.includes('\0') ||
    storageKey.includes('..') ||
    path.isAbsolute(storageKey)
  ) {
    throw new ValidationError('Invalid storage key');
  }
  const candidate = path.resolve(cleanRoot, storageKey);
  const rootPrefix = cleanRoot.endsWith(path.sep) ? cleanRoot : `${cleanRoot}${path.sep}`;
  if (!candidate.startsWith(rootPrefix)) {
    throw new ValidationError('Storage path escapes allowed tenant directory');
  }
  return candidate;
}

function sanitizeFileName(rawName: string): string {
  const base = path.basename(rawName || 'reference.txt').replace(/[\0<>:"/\\|?*]+/g, '_').trim();
  return (base || 'reference.txt').slice(0, 200);
}

function normalizeTags(rawTags?: string[]): string[] {
  if (!Array.isArray(rawTags)) return [];
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const tag of rawTags) {
    const trimmed = String(tag).trim().slice(0, 40);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(trimmed);
    if (clean.length >= 12) break;
  }
  return clean;
}

class KnowledgeStore {
  private readonly collections = new Map<string, KnowledgeCollectionRecord>();
  private readonly sources = new Map<string, KnowledgeSourceRecord>();
  private readonly processingJobs = new Map<string, KnowledgeProcessingRecord[]>();
  private readonly chunksBySource = new Map<string, KnowledgeChunkRecord[]>();
  private readonly memoryFiles = new Map<string, Buffer>();

  private readonly persistencePath: string;
  private readonly filesRootDir: string;
  private persistenceEnabled: boolean;

  constructor() {
    this.persistenceEnabled = process.env.NODE_ENV !== 'test';
    this.persistencePath = path.resolve(process.cwd(), '.data', 'knowledge.json');
    this.filesRootDir = path.resolve(process.cwd(), '.data', 'knowledge_files');
    if (this.persistenceEnabled) {
      this.loadFromDisk();
    }
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.persistencePath)) return;
      const raw = fs.readFileSync(this.persistencePath, 'utf8');
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw) as PersistedKnowledgeSnapshot;

      for (const col of parsed.collections || []) {
        this.collections.set(col.id, col);
      }
      for (const src of parsed.sources || []) {
        this.sources.set(src.id, src);
      }
      for (const job of parsed.processingJobs || []) {
        const list = this.processingJobs.get(job.sourceId) || [];
        list.push(job);
        this.processingJobs.set(job.sourceId, list);
      }
      for (const list of this.processingJobs.values()) {
        list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      }
      for (const chunk of parsed.chunks || []) {
        const list = this.chunksBySource.get(chunk.sourceId) || [];
        list.push(chunk);
        this.chunksBySource.set(chunk.sourceId, list);
      }
      for (const list of this.chunksBySource.values()) {
        list.sort((a, b) => a.chunkIndex - b.chunkIndex);
      }
    } catch {
      // Ignore corrupt file on startup
    }
  }

  private saveToDisk(): void {
    if (!this.persistenceEnabled) return;
    try {
      const dir = path.dirname(this.persistencePath);
      fs.mkdirSync(dir, { recursive: true });
      const allJobs: KnowledgeProcessingRecord[] = [];
      for (const list of this.processingJobs.values()) {
        allJobs.push(...list);
      }
      const allChunks: KnowledgeChunkRecord[] = [];
      for (const list of this.chunksBySource.values()) {
        allChunks.push(...list);
      }
      const snapshot: PersistedKnowledgeSnapshot = {
        collections: Array.from(this.collections.values()),
        sources: Array.from(this.sources.values()),
        processingJobs: allJobs,
        chunks: allChunks,
      };
      const tmp = `${this.persistencePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2), 'utf8');
      fs.renameSync(tmp, this.persistencePath);
    } catch {
      // Non-fatal in read-only edge cases
    }
  }

  private writeRawFile(storageKey: string, buffer: Buffer): void {
    const resolved = resolveConfinedStoragePath(this.filesRootDir, storageKey);
    if (!this.persistenceEnabled) {
      this.memoryFiles.set(storageKey, buffer);
      return;
    }
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, buffer);
  }

  private readRawFile(storageKey: string): Buffer | null {
    const resolved = resolveConfinedStoragePath(this.filesRootDir, storageKey);
    if (!this.persistenceEnabled) {
      return this.memoryFiles.get(storageKey) ?? null;
    }
    if (!fs.existsSync(resolved)) {
      return this.memoryFiles.get(storageKey) ?? null;
    }
    return fs.readFileSync(resolved);
  }

  private deleteRawFile(storageKey: string): void {
    this.memoryFiles.delete(storageKey);
    if (!this.persistenceEnabled) return;
    try {
      const resolved = resolveConfinedStoragePath(this.filesRootDir, storageKey);
      if (fs.existsSync(resolved)) {
        fs.unlinkSync(resolved);
      }
    } catch {
      // Best-effort cleanup
    }
  }

  private requireOrgMember(
    organizationId: string,
    userId: string,
    permission: PermissionKey = 'knowledge:view'
  ) {
    assertValidTenantId(organizationId, 'organizationId');
    assertValidTenantId(userId, 'userId');
    if (organizationId === 'personal') {
      throw new ValidationError(
        'Knowledge Hub requires an active Company Workspace. Select or create an organization first.'
      );
    }
    return teamStore.assertPermission(
      organizationId,
      userId,
      permission,
      `You do not have "${permission}" permission in Knowledge Hub.`
    );
  }

  private recomputeCollectionSourceCounts(organizationId: string): void {
    const counts = new Map<string, number>();
    for (const src of this.sources.values()) {
      if (src.organizationId !== organizationId) continue;
      counts.set(src.collectionId, (counts.get(src.collectionId) || 0) + 1);
    }
    for (const [id, col] of this.collections.entries()) {
      if (col.organizationId !== organizationId) continue;
      const nextCount = counts.get(id) || 0;
      if (col.sourceCount !== nextCount) {
        this.collections.set(id, { ...col, sourceCount: nextCount });
      }
    }
  }

  getDashboardSummary(organizationId: string, userId: string): KnowledgeDashboardSummary {
    this.requireOrgMember(organizationId, userId);
    const cols = Array.from(this.collections.values()).filter(
      (c) => c.organizationId === organizationId
    );
    const srcs = Array.from(this.sources.values()).filter(
      (s) => s.organizationId === organizationId
    );

    let activeSources = 0;
    let indexedSources = 0;
    let processingOrPendingSources = 0;
    let failedSources = 0;
    let archivedSources = 0;
    let totalChunks = 0;
    let totalSizeBytes = 0;

    for (const s of srcs) {
      totalSizeBytes += s.sizeBytes;
      totalChunks += s.chunkCount;
      if (s.status === 'archived') {
        archivedSources += 1;
      } else {
        activeSources += 1;
        if (s.processingStatus === 'indexed') indexedSources += 1;
        else if (s.processingStatus === 'failed') failedSources += 1;
        else processingOrPendingSources += 1;
      }
    }

    return {
      totalCollections: cols.length,
      activeCollections: cols.filter((c) => c.status === 'active').length,
      totalSources: srcs.length,
      activeSources,
      indexedSources,
      processingOrPendingSources,
      failedSources,
      archivedSources,
      totalChunks,
      totalSizeBytes,
    };
  }

  listCollections(
    organizationId: string,
    userId: string,
    options: { includeArchived?: boolean } = {}
  ): KnowledgeCollectionRecord[] {
    this.requireOrgMember(organizationId, userId);
    this.recomputeCollectionSourceCounts(organizationId);
    const items = Array.from(this.collections.values()).filter((c) => {
      if (c.organizationId !== organizationId) return false;
      if (!options.includeArchived && c.status === 'archived') return false;
      return true;
    });
    return items.sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  }

  createCollection(params: {
    organizationId: string;
    userId: string;
    name: string;
    description?: string;
  }): KnowledgeCollectionRecord {
    this.requireOrgMember(params.organizationId, params.userId, 'knowledge:manage');
    const cleanName = params.name.trim().slice(0, 120);
    if (!cleanName) {
      throw new ValidationError('Collection name is required.');
    }

    const duplicate = Array.from(this.collections.values()).some(
      (c) =>
        c.organizationId === params.organizationId &&
        c.status === 'active' &&
        c.name.toLowerCase() === cleanName.toLowerCase()
    );
    if (duplicate) {
      throw new ConflictError(`An active collection named "${cleanName}" already exists.`);
    }

    const now = new Date().toISOString();
    const record: KnowledgeCollectionRecord = {
      id: `kcol_${generateSecureToken(8)}`,
      organizationId: params.organizationId,
      name: cleanName,
      description: (params.description || '').trim().slice(0, 600),
      status: 'active',
      sourceCount: 0,
      createdBy: params.userId,
      updatedBy: params.userId,
      createdAt: now,
      updatedAt: now,
    };
    this.collections.set(record.id, record);
    this.saveToDisk();
    return record;
  }

  updateCollection(params: {
    organizationId: string;
    collectionId: string;
    userId: string;
    name?: string;
    description?: string;
    status?: KnowledgeItemStatus;
  }): KnowledgeCollectionRecord {
    this.requireOrgMember(params.organizationId, params.userId, 'knowledge:manage');
    assertValidTenantId(params.collectionId, 'collectionId');

    const existing = this.collections.get(params.collectionId);
    if (!existing || existing.organizationId !== params.organizationId) {
      throw new NotFoundError('Knowledge collection not found.');
    }

    const nextName =
      params.name !== undefined ? params.name.trim().slice(0, 120) : existing.name;
    if (!nextName) {
      throw new ValidationError('Collection name cannot be empty.');
    }

    const nextStatus = params.status ?? existing.status;
    if (nextName.toLowerCase() !== existing.name.toLowerCase() && nextStatus === 'active') {
      const dup = Array.from(this.collections.values()).some(
        (c) =>
          c.id !== existing.id &&
          c.organizationId === params.organizationId &&
          c.status === 'active' &&
          c.name.toLowerCase() === nextName.toLowerCase()
      );
      if (dup) {
        throw new ConflictError(`An active collection named "${nextName}" already exists.`);
      }
    }

    const updated: KnowledgeCollectionRecord = {
      ...existing,
      name: nextName,
      description:
        params.description !== undefined
          ? params.description.trim().slice(0, 600)
          : existing.description,
      status: nextStatus,
      updatedBy: params.userId,
      updatedAt: new Date().toISOString(),
    };
    this.collections.set(updated.id, updated);
    this.recomputeCollectionSourceCounts(params.organizationId);
    this.saveToDisk();
    return this.collections.get(updated.id)!;
  }

  deleteCollection(params: {
    organizationId: string;
    collectionId: string;
    userId: string;
  }): { deleted: true; id: string } {
    const perms = this.requireOrgMember(
      params.organizationId,
      params.userId,
      'knowledge:manage'
    );
    assertValidTenantId(params.collectionId, 'collectionId');

    const existing = this.collections.get(params.collectionId);
    if (!existing || existing.organizationId !== params.organizationId) {
      throw new NotFoundError('Knowledge collection not found.');
    }

    if (
      existing.createdBy !== params.userId &&
      !perms.effectivePermissions.includes('team:manage_roles') &&
      !perms.effectivePermissions.includes('audit:view')
    ) {
      throw new ConflictError(
        'Only the collection creator or an authorized workspace Reviewer/Admin can delete a collection.'
      );
    }

    const attachedSources = Array.from(this.sources.values()).filter(
      (s) => s.organizationId === params.organizationId && s.collectionId === existing.id
    );
    if (attachedSources.length > 0) {
      throw new ConflictError(
        'Move or delete sources inside this collection before deleting the collection, or archive it instead.'
      );
    }

    this.collections.delete(existing.id);
    this.saveToDisk();
    return { deleted: true, id: existing.id };
  }

  listSources(params: {
    organizationId: string;
    userId: string;
    collectionId?: string;
    status?: KnowledgeItemStatus | 'all';
    processingStatus?: KnowledgeSourceRecord['processingStatus'] | 'all';
  }): KnowledgeSourceRecord[] {
    this.requireOrgMember(params.organizationId, params.userId, 'knowledge:manage');
    const items = Array.from(this.sources.values()).filter((src) => {
      if (src.organizationId !== params.organizationId) return false;
      if (params.collectionId && src.collectionId !== params.collectionId) return false;
      if (params.status && params.status !== 'all' && src.status !== params.status) {
        return false;
      }
      if (
        params.processingStatus &&
        params.processingStatus !== 'all' &&
        src.processingStatus !== params.processingStatus
      ) {
        return false;
      }
      return true;
    });

    return items.sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  }

  getSourceDetail(params: {
    organizationId: string;
    sourceId: string;
    userId: string;
  }): {
    source: KnowledgeSourceRecord;
    collection: KnowledgeCollectionRecord | null;
    processingJobs: KnowledgeProcessingRecord[];
    chunks: KnowledgeChunkRecord[];
  } {
    this.requireOrgMember(params.organizationId, params.userId, 'knowledge:manage');
    assertValidTenantId(params.sourceId, 'sourceId');

    const source = this.sources.get(params.sourceId);
    if (!source || source.organizationId !== params.organizationId) {
      throw new NotFoundError('Knowledge source not found.');
    }

    const collection = this.collections.get(source.collectionId) || null;
    const processingJobs = [...(this.processingJobs.get(source.id) || [])];
    const chunks = [...(this.chunksBySource.get(source.id) || [])];
    return { source, collection, processingJobs, chunks };
  }

  async uploadSource(params: {
    organizationId: string;
    userId: string;
    collectionId: string;
    title?: string;
    description?: string;
    tags?: string[];
    fileName: string;
    mimeType: string;
    contentBuffer: Buffer;
    processImmediately?: boolean;
  }): Promise<{
    source: KnowledgeSourceRecord;
    collection: KnowledgeCollectionRecord;
    processingJob: KnowledgeProcessingRecord;
    chunks: KnowledgeChunkRecord[];
  }> {
    this.requireOrgMember(params.organizationId, params.userId, 'knowledge:manage');
    assertValidTenantId(params.collectionId, 'collectionId');

    const collection = this.collections.get(params.collectionId);
    if (!collection || collection.organizationId !== params.organizationId) {
      throw new NotFoundError('Target knowledge collection not found.');
    }
    if (collection.status === 'archived') {
      throw new ConflictError('Cannot upload new materials into an archived collection.');
    }

    if (params.contentBuffer.length === 0) {
      throw new ValidationError('Uploaded file is empty.');
    }
    if (params.contentBuffer.length > KNOWLEDGE_MAX_FILE_BYTES) {
      throw new ValidationError(
        `File exceeds maximum Knowledge Hub limit of ${Math.round(KNOWLEDGE_MAX_FILE_BYTES / (1024 * 1024))} MB.`
      );
    }

    const safeFileName = sanitizeFileName(params.fileName);
    const sourceId = `ksrc_${generateSecureToken(10)}`;
    const storageKey = `${params.organizationId}/${sourceId}_${safeFileName}`;
    const sha256 = crypto.createHash('sha256').update(params.contentBuffer).digest('hex');

    // Write raw file safely inside confined tenant path before metadata commit
    this.writeRawFile(storageKey, params.contentBuffer);

    const derivedTitle =
      params.title?.trim() ||
      safeFileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() ||
      safeFileName;

    const now = new Date().toISOString();
    const source: KnowledgeSourceRecord = {
      id: sourceId,
      organizationId: params.organizationId,
      collectionId: collection.id,
      title: derivedTitle.slice(0, 180),
      description: (params.description || '').trim().slice(0, 1000),
      tags: normalizeTags(params.tags),
      fileName: safeFileName,
      mimeType: params.mimeType.trim().slice(0, 120) || 'application/octet-stream',
      sizeBytes: params.contentBuffer.length,
      sha256,
      storageKey,
      processingStatus: 'pending',
      status: 'active',
      chunkCount: 0,
      extractedCharCount: 0,
      errorMessage: '',
      uploadedBy: params.userId,
      updatedBy: params.userId,
      createdAt: now,
      updatedAt: now,
    };

    const job: KnowledgeProcessingRecord = {
      id: `kjob_${generateSecureToken(8)}`,
      organizationId: params.organizationId,
      sourceId: source.id,
      status: 'queued',
      stage: 'queued',
      errorMessage: '',
      chunkCount: 0,
      triggeredBy: params.userId,
      startedAt: '',
      completedAt: '',
      createdAt: now,
      updatedAt: now,
    };

    this.sources.set(source.id, source);
    this.processingJobs.set(source.id, [job]);
    this.chunksBySource.set(source.id, []);
    this.recomputeCollectionSourceCounts(params.organizationId);
    this.saveToDisk();

    if (params.processImmediately === false) {
      return {
        source,
        collection: this.collections.get(collection.id)!,
        processingJob: job,
        chunks: [],
      };
    }

    return await this.processSource({
      organizationId: params.organizationId,
      sourceId: source.id,
      userId: params.userId,
      existingJobId: job.id,
    });
  }

  async processSource(params: {
    organizationId: string;
    sourceId: string;
    userId: string;
    existingJobId?: string;
  }): Promise<{
    source: KnowledgeSourceRecord;
    collection: KnowledgeCollectionRecord;
    processingJob: KnowledgeProcessingRecord;
    chunks: KnowledgeChunkRecord[];
  }> {
    this.requireOrgMember(params.organizationId, params.userId, 'knowledge:manage');
    assertValidTenantId(params.sourceId, 'sourceId');

    const source = this.sources.get(params.sourceId);
    if (!source || source.organizationId !== params.organizationId) {
      throw new NotFoundError('Knowledge source not found.');
    }

    const collection = this.collections.get(source.collectionId);
    if (!collection || collection.organizationId !== params.organizationId) {
      throw new NotFoundError('Parent knowledge collection not found.');
    }

    const startedAt = new Date().toISOString();
    const existingJobs = [...(this.processingJobs.get(source.id) || [])];
    let job: KnowledgeProcessingRecord;

    if (params.existingJobId) {
      const idx = existingJobs.findIndex((j) => j.id === params.existingJobId);
      if (idx >= 0) {
        job = {
          ...existingJobs[idx]!,
          status: 'processing',
          stage: 'extracting',
          startedAt,
          updatedAt: startedAt,
        };
        existingJobs[idx] = job;
      } else {
        job = {
          id: params.existingJobId,
          organizationId: source.organizationId,
          sourceId: source.id,
          status: 'processing',
          stage: 'extracting',
          errorMessage: '',
          chunkCount: 0,
          triggeredBy: params.userId,
          startedAt,
          completedAt: '',
          createdAt: startedAt,
          updatedAt: startedAt,
        };
        existingJobs.unshift(job);
      }
    } else {
      job = {
        id: `kjob_${generateSecureToken(8)}`,
        organizationId: source.organizationId,
        sourceId: source.id,
        status: 'processing',
        stage: 'extracting',
        errorMessage: '',
        chunkCount: 0,
        triggeredBy: params.userId,
        startedAt,
        completedAt: '',
        createdAt: startedAt,
        updatedAt: startedAt,
      };
      existingJobs.unshift(job);
    }

    this.sources.set(source.id, {
      ...source,
      processingStatus: 'processing',
      errorMessage: '',
      updatedAt: startedAt,
    });
    this.processingJobs.set(source.id, existingJobs);

    const rawBuffer = this.readRawFile(source.storageKey);
    if (!rawBuffer) {
      const finishedAt = new Date().toISOString();
      const errMsg = 'Stored raw file could not be read for extraction.';
      const failedJob: KnowledgeProcessingRecord = {
        ...job,
        status: 'failed',
        stage: 'failed',
        errorMessage: errMsg,
        chunkCount: 0,
        completedAt: finishedAt,
        updatedAt: finishedAt,
      };
      existingJobs[0] = failedJob;
      this.processingJobs.set(source.id, existingJobs);

      const failedSource: KnowledgeSourceRecord = {
        ...source,
        processingStatus: 'failed',
        chunkCount: 0,
        extractedCharCount: 0,
        errorMessage: errMsg,
        updatedBy: params.userId,
        updatedAt: finishedAt,
      };
      this.sources.set(source.id, failedSource);
      this.chunksBySource.set(source.id, []);
      this.saveToDisk();
      return { source: failedSource, collection, processingJob: failedJob, chunks: [] };
    }

    const extraction = await extractKnowledgeText({
      buffer: rawBuffer,
      mimeType: source.mimeType,
      fileName: source.fileName,
    });

    if (!extraction.ok || !extraction.text.trim()) {
      const finishedAt = new Date().toISOString();
      const errMsg =
        extraction.errorMessage || 'Text extraction failed to produce indexable content.';
      const failedJob: KnowledgeProcessingRecord = {
        ...job,
        status: 'failed',
        stage: 'failed',
        errorMessage: errMsg.slice(0, 500),
        chunkCount: 0,
        completedAt: finishedAt,
        updatedAt: finishedAt,
      };
      existingJobs[0] = failedJob;
      this.processingJobs.set(source.id, existingJobs);

      const failedSource: KnowledgeSourceRecord = {
        ...source,
        processingStatus: 'failed',
        chunkCount: 0,
        extractedCharCount: 0,
        errorMessage: errMsg.slice(0, 500),
        updatedBy: params.userId,
        updatedAt: finishedAt,
      };
      this.sources.set(source.id, failedSource);
      this.chunksBySource.set(source.id, []);
      this.saveToDisk();
      return { source: failedSource, collection, processingJob: failedJob, chunks: [] };
    }

    const chunkOutputs = chunkExtractedText(extraction.text);
    if (chunkOutputs.length === 0) {
      const finishedAt = new Date().toISOString();
      const errMsg = 'Document produced zero searchable chunks after normalization.';
      const failedJob: KnowledgeProcessingRecord = {
        ...job,
        status: 'failed',
        stage: 'failed',
        errorMessage: errMsg,
        chunkCount: 0,
        completedAt: finishedAt,
        updatedAt: finishedAt,
      };
      existingJobs[0] = failedJob;
      this.processingJobs.set(source.id, existingJobs);

      const failedSource: KnowledgeSourceRecord = {
        ...source,
        processingStatus: 'failed',
        chunkCount: 0,
        extractedCharCount: 0,
        errorMessage: errMsg,
        updatedBy: params.userId,
        updatedAt: finishedAt,
      };
      this.sources.set(source.id, failedSource);
      this.chunksBySource.set(source.id, []);
      this.saveToDisk();
      return { source: failedSource, collection, processingJob: failedJob, chunks: [] };
    }

    const finishedAt = new Date().toISOString();
    const chunks: KnowledgeChunkRecord[] = chunkOutputs.map((c) => ({
      id: `kchk_${generateSecureToken(8)}`,
      organizationId: source.organizationId,
      sourceId: source.id,
      collectionId: source.collectionId,
      chunkIndex: c.chunkIndex,
      content: c.content.slice(0, 4000),
      charCount: Math.min(4000, c.charCount),
      tokenEstimate: Math.min(2000, c.tokenEstimate),
      createdAt: finishedAt,
    }));

    const completedJob: KnowledgeProcessingRecord = {
      ...job,
      status: 'completed',
      stage: 'completed',
      errorMessage: '',
      chunkCount: chunks.length,
      completedAt: finishedAt,
      updatedAt: finishedAt,
    };
    existingJobs[0] = completedJob;
    this.processingJobs.set(source.id, existingJobs);

    const indexedSource: KnowledgeSourceRecord = {
      ...source,
      processingStatus: 'indexed',
      chunkCount: chunks.length,
      extractedCharCount: extraction.text.length,
      errorMessage: '',
      updatedBy: params.userId,
      updatedAt: finishedAt,
    };
    this.sources.set(source.id, indexedSource);
    this.chunksBySource.set(source.id, chunks);
    this.saveToDisk();

    return {
      source: indexedSource,
      collection,
      processingJob: completedJob,
      chunks,
    };
  }

  updateSourceMetadata(params: {
    organizationId: string;
    sourceId: string;
    userId: string;
    title?: string;
    description?: string;
    tags?: string[];
    collectionId?: string;
    status?: KnowledgeItemStatus;
  }): KnowledgeSourceRecord {
    this.requireOrgMember(params.organizationId, params.userId);
    assertValidTenantId(params.sourceId, 'sourceId');

    const existing = this.sources.get(params.sourceId);
    if (!existing || existing.organizationId !== params.organizationId) {
      throw new NotFoundError('Knowledge source not found.');
    }

    let targetCollectionId = existing.collectionId;
    if (params.collectionId && params.collectionId !== existing.collectionId) {
      assertValidTenantId(params.collectionId, 'collectionId');
      const targetCol = this.collections.get(params.collectionId);
      if (!targetCol || targetCol.organizationId !== params.organizationId) {
        throw new NotFoundError('Target collection not found in this organization.');
      }
      targetCollectionId = targetCol.id;
    }

    const nextTitle =
      params.title !== undefined ? params.title.trim().slice(0, 180) : existing.title;
    if (!nextTitle) {
      throw new ValidationError('Source title cannot be empty.');
    }

    const updated: KnowledgeSourceRecord = {
      ...existing,
      collectionId: targetCollectionId,
      title: nextTitle,
      description:
        params.description !== undefined
          ? params.description.trim().slice(0, 1000)
          : existing.description,
      tags: params.tags !== undefined ? normalizeTags(params.tags) : existing.tags,
      status: params.status ?? existing.status,
      updatedBy: params.userId,
      updatedAt: new Date().toISOString(),
    };

    this.sources.set(updated.id, updated);

    if (targetCollectionId !== existing.collectionId) {
      const existingChunks = this.chunksBySource.get(updated.id) || [];
      this.chunksBySource.set(
        updated.id,
        existingChunks.map((c) => ({ ...c, collectionId: targetCollectionId }))
      );
    }

    this.recomputeCollectionSourceCounts(params.organizationId);
    this.saveToDisk();
    return updated;
  }

  deleteSource(params: {
    organizationId: string;
    sourceId: string;
    userId: string;
  }): { deleted: true; id: string; storageKey: string } {
    this.requireOrgMember(params.organizationId, params.userId);
    assertValidTenantId(params.sourceId, 'sourceId');

    const existing = this.sources.get(params.sourceId);
    if (!existing || existing.organizationId !== params.organizationId) {
      throw new NotFoundError('Knowledge source not found.');
    }

    this.deleteRawFile(existing.storageKey);
    this.sources.delete(existing.id);
    this.chunksBySource.delete(existing.id);
    this.processingJobs.delete(existing.id);
    this.recomputeCollectionSourceCounts(params.organizationId);
    this.saveToDisk();

    return {
      deleted: true,
      id: existing.id,
      storageKey: existing.storageKey,
    };
  }

  searchKnowledge(params: {
    organizationId: string;
    userId: string;
    query: string;
    collectionId?: string;
    limit?: number;
  }): {
    hits: KnowledgeCitation[];
    indexedSourceCount: number;
    pendingOrFailedExcludedCount: number;
  } {
    this.requireOrgMember(params.organizationId, params.userId);
    const trimmedQuery = params.query.trim();
    const limit = Math.min(20, Math.max(1, params.limit ?? 8));

    let indexedSourceCount = 0;
    let pendingOrFailedExcludedCount = 0;

    const queryTerms = tokenizeQueryTerms(trimmedQuery);
    const scoredHits: KnowledgeCitation[] = [];

    for (const src of this.sources.values()) {
      if (src.organizationId !== params.organizationId) continue;
      if (params.collectionId && src.collectionId !== params.collectionId) continue;
      if (src.status !== 'active') continue;

      const collection = this.collections.get(src.collectionId);
      if (!collection || collection.status !== 'active') continue;

      if (src.processingStatus !== 'indexed') {
        pendingOrFailedExcludedCount += 1;
        continue;
      }

      const chunks = this.chunksBySource.get(src.id) || [];
      if (chunks.length === 0) {
        pendingOrFailedExcludedCount += 1;
        continue;
      }

      indexedSourceCount += 1;

      if (!trimmedQuery) {
        continue;
      }

      let bestForSource: KnowledgeCitation | null = null;
      for (const chunk of chunks) {
        const score = scoreKnowledgeChunk({
          query: trimmedQuery,
          queryTerms,
          chunkContent: chunk.content,
          sourceTitle: src.title,
          sourceDescription: src.description,
          sourceTags: src.tags,
          collectionName: collection.name,
        });
        if (score <= 0) continue;

        const hit: KnowledgeCitation = {
          chunkId: chunk.id,
          sourceId: src.id,
          sourceTitle: src.title,
          fileName: src.fileName,
          collectionId: collection.id,
          collectionName: collection.name,
          chunkIndex: chunk.chunkIndex,
          snippet: buildHighlightedSnippet(chunk.content, queryTerms),
          score,
        };

        if (!bestForSource || hit.score > bestForSource.score) {
          bestForSource = hit;
        }
        // Keep top matching chunk per source plus secondary hits if very relevant
        if (chunks.length > 1 && hit !== bestForSource && hit.score >= 6) {
          scoredHits.push(hit);
        }
      }

      if (bestForSource) {
        scoredHits.push(bestForSource);
      }
    }

    scoredHits.sort((a, b) => b.score - a.score);
    const deduped: KnowledgeCitation[] = [];
    const seenChunkIds = new Set<string>();
    for (const hit of scoredHits) {
      if (seenChunkIds.has(hit.chunkId)) continue;
      seenChunkIds.add(hit.chunkId);
      deduped.push(hit);
      if (deduped.length >= limit) break;
    }

    return {
      hits: deduped,
      indexedSourceCount,
      pendingOrFailedExcludedCount,
    };
  }

  /**
   * Safe helper for AI Workspace, Orchestrator, and Specialist Agents.
   * Returns only authorized, active, fully indexed knowledge chunks for the given org.
   * Never leaks across tenants and returns empty list for personal scope.
   */
  retrieveForAiContext(params: {
    organizationId: string;
    userId: string;
    query: string;
    limit?: number;
  }): KnowledgeCitation[] {
    if (!params.organizationId || params.organizationId === 'personal') {
      return [];
    }
    const result = this.searchKnowledge({
      organizationId: params.organizationId,
      userId: params.userId,
      query: params.query,
      limit: params.limit ?? 5,
    });
    return result.hits;
  }

  listSourcesForAnalytics(organizationId: string): KnowledgeSourceRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    return Array.from(this.sources.values())
      .filter((s) => s.organizationId === organizationId)
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
  }

  clearAllForTesting(): void {
    this.persistenceEnabled = false;
    this.collections.clear();
    this.sources.clear();
    this.processingJobs.clear();
    this.chunksBySource.clear();
    this.memoryFiles.clear();
  }
}

export const knowledgeStore = new KnowledgeStore();
