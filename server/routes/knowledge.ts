import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import { ValidationError } from '../lib/errors.ts';
import {
  KNOWLEDGE_ALLOWED_MIME_TYPES,
  KNOWLEDGE_MAX_FILE_BYTES,
} from '../lib/knowledge/types.ts';
import { logger } from '../lib/logger.ts';
import { validateUploadedFilePayload } from '../lib/uploads/fileSecurity.ts';
import {
  requireAuth,
  requireVerifiedEmail,
  type AuthRequest,
} from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { validateBody } from '../middleware/validate.ts';
import { knowledgeStore } from '../services/knowledgeStore.ts';

function asyncHandler(
  fn: (req: AuthRequest, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    void fn(req, res, next).catch(next);
  };
}

export const knowledgeRouter = Router();

const knowledgeMutationLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 60,
  keyPrefix: 'knowledge-write',
});

const createCollectionSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  name: z.string().trim().min(1, 'Collection name is required').max(120),
  description: z.string().trim().max(600).default(''),
});

const updateCollectionSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(600).optional(),
  status: z.enum(['active', 'archived']).optional(),
});

const uploadSourceSchema = z
  .object({
    organizationId: z.string().trim().min(1).max(128),
    collectionId: z.string().trim().min(1, 'Collection is required').max(128),
    title: z.string().trim().max(180).optional(),
    description: z.string().trim().max(1000).default(''),
    tags: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
    fileName: z.string().trim().min(1, 'File name is required').max(200),
    mimeType: z.string().trim().min(1).max(120).default('text/plain'),
    base64Data: z.string().max(8 * 1024 * 1024).optional(),
    textContent: z.string().max(2 * 1024 * 1024).optional(),
    processImmediately: z.boolean().default(true),
  })
  .refine(
    (data) => Boolean(data.base64Data && data.base64Data.length > 0) || Boolean(data.textContent && data.textContent.trim().length > 0),
    'Provide file contents (base64Data) or textContent to upload.'
  );

const updateSourceSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  title: z.string().trim().min(1).max(180).optional(),
  description: z.string().trim().max(1000).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  collectionId: z.string().trim().min(1).max(128).optional(),
  status: z.enum(['active', 'archived']).optional(),
});

const reprocessSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
});

const retrieveSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  query: z.string().trim().min(1, 'Search query is required').max(1000),
  collectionId: z.string().trim().max(128).optional(),
  limit: z.number().int().min(1).max(20).default(6),
});

function getOrgIdQuery(req: AuthRequest): string {
  const raw = typeof req.query.organizationId === 'string' ? req.query.organizationId.trim() : '';
  if (!raw) {
    throw new ValidationError('organizationId query parameter is required.');
  }
  return raw;
}

function inferMimeType(rawMime: string, fileName: string): string {
  const trimmed = rawMime.trim().toLowerCase();
  if (trimmed && trimmed !== 'application/octet-stream') {
    return trimmed;
  }
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'text/markdown';
  if (lower.endsWith('.txt') || lower.endsWith('.log')) return 'text/plain';
  if (lower.endsWith('.csv')) return 'text/csv';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'text/html';
  if (lower.endsWith('.xml')) return 'application/xml';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return trimmed || 'application/octet-stream';
}

knowledgeRouter.use('/v1/knowledge', requireAuth, requireVerifiedEmail);

knowledgeRouter.get('/v1/knowledge/overview', (req: AuthRequest, res) => {
  const organizationId = getOrgIdQuery(req);
  const userId = req.authUser!.uid;

  const summary = knowledgeStore.getDashboardSummary(organizationId, userId);
  const collections = knowledgeStore.listCollections(organizationId, userId, {
    includeArchived: true,
  });
  const sources = knowledgeStore.listSources({
    organizationId,
    userId,
    status: 'all',
  });

  res.status(200).json({
    organizationId,
    summary,
    collections,
    sources,
  });
});

knowledgeRouter.get('/v1/knowledge/collections', (req: AuthRequest, res) => {
  const organizationId = getOrgIdQuery(req);
  const includeArchived = req.query.includeArchived === 'true';
  const collections = knowledgeStore.listCollections(
    organizationId,
    req.authUser!.uid,
    { includeArchived }
  );
  res.status(200).json({ organizationId, collections });
});

knowledgeRouter.post(
  '/v1/knowledge/collections',
  knowledgeMutationLimiter,
  validateBody(createCollectionSchema),
  (req: AuthRequest, res) => {
    const collection = knowledgeStore.createCollection({
      organizationId: req.body.organizationId,
      userId: req.authUser!.uid,
      name: req.body.name,
      description: req.body.description,
    });
    logger.info('Knowledge collection created', {
      organizationId: collection.organizationId,
      collectionId: collection.id,
      userId: req.authUser!.uid,
    });
    res.status(201).json({ collection });
  }
);

knowledgeRouter.patch(
  '/v1/knowledge/collections/:collectionId',
  knowledgeMutationLimiter,
  validateBody(updateCollectionSchema),
  (req: AuthRequest, res) => {
    const collection = knowledgeStore.updateCollection({
      organizationId: req.body.organizationId,
      collectionId: req.params.collectionId,
      userId: req.authUser!.uid,
      name: req.body.name,
      description: req.body.description,
      status: req.body.status,
    });
    res.status(200).json({ collection });
  }
);

knowledgeRouter.delete(
  '/v1/knowledge/collections/:collectionId',
  knowledgeMutationLimiter,
  (req: AuthRequest, res) => {
    const organizationId = getOrgIdQuery(req);
    const result = knowledgeStore.deleteCollection({
      organizationId,
      collectionId: req.params.collectionId,
      userId: req.authUser!.uid,
    });
    res.status(200).json(result);
  }
);

knowledgeRouter.get('/v1/knowledge/sources', (req: AuthRequest, res) => {
  const organizationId = getOrgIdQuery(req);
  const collectionId =
    typeof req.query.collectionId === 'string' && req.query.collectionId.trim()
      ? req.query.collectionId.trim()
      : undefined;
  const rawStatus =
    typeof req.query.status === 'string' ? req.query.status.trim() : 'all';
  const status =
    rawStatus === 'active' || rawStatus === 'archived' || rawStatus === 'all'
      ? rawStatus
      : 'all';
  const rawProc =
    typeof req.query.processingStatus === 'string'
      ? req.query.processingStatus.trim()
      : 'all';
  const processingStatus =
    rawProc === 'pending' ||
    rawProc === 'processing' ||
    rawProc === 'indexed' ||
    rawProc === 'failed' ||
    rawProc === 'all'
      ? rawProc
      : 'all';

  const sources = knowledgeStore.listSources({
    organizationId,
    userId: req.authUser!.uid,
    collectionId,
    status,
    processingStatus,
  });

  res.status(200).json({ organizationId, sources });
});

knowledgeRouter.post(
  '/v1/knowledge/sources/upload',
  knowledgeMutationLimiter,
  validateBody(uploadSourceSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const effectiveMime = inferMimeType(req.body.mimeType, req.body.fileName);
    const { safeFileName, buffer } = validateUploadedFilePayload({
      fileName: req.body.fileName,
      mimeType: effectiveMime,
      allowedMimeTypes: KNOWLEDGE_ALLOWED_MIME_TYPES,
      maxBytes: KNOWLEDGE_MAX_FILE_BYTES,
      base64Data: req.body.base64Data,
      textContent: req.body.textContent,
    });

    const result = await knowledgeStore.uploadSource({
      organizationId: req.body.organizationId,
      userId: req.authUser!.uid,
      collectionId: req.body.collectionId,
      title: req.body.title,
      description: req.body.description,
      tags: req.body.tags,
      fileName: safeFileName,
      mimeType: effectiveMime,
      contentBuffer: buffer,
      processImmediately: req.body.processImmediately,
    });

    logger.info('Knowledge source uploaded', {
      organizationId: result.source.organizationId,
      sourceId: result.source.id,
      processingStatus: result.source.processingStatus,
      chunkCount: result.source.chunkCount,
      userId: req.authUser!.uid,
    });

    res.status(201).json(result);
  })
);

knowledgeRouter.get('/v1/knowledge/sources/:sourceId', (req: AuthRequest, res) => {
  const organizationId = getOrgIdQuery(req);
  const detail = knowledgeStore.getSourceDetail({
    organizationId,
    sourceId: req.params.sourceId,
    userId: req.authUser!.uid,
  });
  res.status(200).json(detail);
});

knowledgeRouter.patch(
  '/v1/knowledge/sources/:sourceId',
  knowledgeMutationLimiter,
  validateBody(updateSourceSchema),
  (req: AuthRequest, res) => {
    const source = knowledgeStore.updateSourceMetadata({
      organizationId: req.body.organizationId,
      sourceId: req.params.sourceId,
      userId: req.authUser!.uid,
      title: req.body.title,
      description: req.body.description,
      tags: req.body.tags,
      collectionId: req.body.collectionId,
      status: req.body.status,
    });
    res.status(200).json({ source });
  }
);

knowledgeRouter.post(
  '/v1/knowledge/sources/:sourceId/reprocess',
  knowledgeMutationLimiter,
  validateBody(reprocessSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const result = await knowledgeStore.processSource({
      organizationId: req.body.organizationId,
      sourceId: req.params.sourceId,
      userId: req.authUser!.uid,
    });
    res.status(200).json(result);
  })
);

knowledgeRouter.delete(
  '/v1/knowledge/sources/:sourceId',
  knowledgeMutationLimiter,
  (req: AuthRequest, res) => {
    const organizationId = getOrgIdQuery(req);
    const result = knowledgeStore.deleteSource({
      organizationId,
      sourceId: req.params.sourceId,
      userId: req.authUser!.uid,
    });
    res.status(200).json({ deleted: result.deleted, id: result.id });
  }
);

knowledgeRouter.get('/v1/knowledge/search', (req: AuthRequest, res) => {
  const organizationId = getOrgIdQuery(req);
  const query = typeof req.query.q === 'string' ? req.query.q : '';
  const collectionId =
    typeof req.query.collectionId === 'string' && req.query.collectionId.trim()
      ? req.query.collectionId.trim()
      : undefined;
  const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 8;
  const limit = Number.isFinite(rawLimit) ? Math.min(20, Math.max(1, rawLimit)) : 8;

  const result = knowledgeStore.searchKnowledge({
    organizationId,
    userId: req.authUser!.uid,
    query,
    collectionId,
    limit,
  });

  res.status(200).json({
    organizationId,
    query,
    ...result,
  });
});

knowledgeRouter.post(
  '/v1/knowledge/retrieve',
  validateBody(retrieveSchema),
  (req: AuthRequest, res) => {
    const result = knowledgeStore.searchKnowledge({
      organizationId: req.body.organizationId,
      userId: req.authUser!.uid,
      query: req.body.query,
      collectionId: req.body.collectionId,
      limit: req.body.limit,
    });

    res.status(200).json({
      organizationId: req.body.organizationId,
      query: req.body.query,
      citations: result.hits,
      indexedSourceCount: result.indexedSourceCount,
      pendingOrFailedExcludedCount: result.pendingOrFailedExcludedCount,
    });
  }
);
