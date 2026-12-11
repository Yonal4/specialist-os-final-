import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import {
  DOCUMENT_ALLOWED_MIME_TYPES,
  DOCUMENT_CATEGORIES,
  DOCUMENT_MAX_FILE_BYTES,
} from '../lib/documents/types.ts';
import { ValidationError } from '../lib/errors.ts';
import { logger } from '../lib/logger.ts';
import { validateUploadedFilePayload } from '../lib/uploads/fileSecurity.ts';
import {
  requireAuth,
  requireVerifiedEmail,
  type AuthRequest,
} from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { validateBody } from '../middleware/validate.ts';
import { documentStore } from '../services/documentStore.ts';

function asyncHandler(
  fn: (req: AuthRequest, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    void fn(req, res, next).catch(next);
  };
}

export const documentsRouter = Router();

const documentMutationLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 50,
  keyPrefix: 'documents-write',
});

const uploadDocumentSchema = z
  .object({
    organizationId: z.string().trim().min(1).max(128),
    title: z.string().trim().max(180).optional(),
    category: z.enum(DOCUMENT_CATEGORIES).default('general'),
    description: z.string().trim().max(1000).default(''),
    validationFocus: z.string().trim().max(1000).default(''),
    tags: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
    fileName: z.string().trim().min(1, 'File name is required').max(200),
    mimeType: z.string().trim().min(1).max(120).default('application/octet-stream'),
    base64Data: z.string().max(11 * 1024 * 1024).optional(),
    textContent: z.string().max(4 * 1024 * 1024).optional(),
    processMode: z.enum(['async', 'sync']).default('async'),
  })
  .refine(
    (data) =>
      Boolean(data.base64Data && data.base64Data.length > 0) ||
      Boolean(data.textContent && data.textContent.trim().length > 0),
    'Provide file contents (base64Data) or textContent to upload.'
  );

const updateDocumentSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  title: z.string().trim().min(1).max(180).optional(),
  category: z.enum(DOCUMENT_CATEGORIES).optional(),
  description: z.string().trim().max(1000).optional(),
  validationFocus: z.string().trim().max(1000).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  archived: z.boolean().optional(),
});

const reprocessDocumentSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  validationFocus: z.string().trim().max(1000).optional(),
  processMode: z.enum(['async', 'sync']).default('async'),
});

const publishKnowledgeSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  collectionId: z.string().trim().min(1, 'Target collection is required').max(128),
  title: z.string().trim().max(180).optional(),
});

function getOrgIdQuery(req: AuthRequest): string {
  const raw =
    typeof req.query.organizationId === 'string'
      ? req.query.organizationId.trim()
      : '';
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

documentsRouter.use('/v1/documents', requireAuth, requireVerifiedEmail);

documentsRouter.get('/v1/documents/overview', (req: AuthRequest, res) => {
  const organizationId = getOrgIdQuery(req);
  const userId = req.authUser!.uid;

  const summary = documentStore.getDashboardSummary(organizationId, userId);
  const documents = documentStore.listDocuments({
    organizationId,
    userId,
    status: 'all',
  });

  res.status(200).json({
    organizationId,
    summary,
    documents,
  });
});

documentsRouter.get('/v1/documents', (req: AuthRequest, res) => {
  const organizationId = getOrgIdQuery(req);
  const status =
    typeof req.query.status === 'string'
      ? (req.query.status as
          | 'all'
          | 'active'
          | 'queued'
          | 'processing'
          | 'completed'
          | 'needs_review'
          | 'failed'
          | 'archived')
      : 'all';
  const category =
    typeof req.query.category === 'string'
      ? (req.query.category as 'all' | (typeof DOCUMENT_CATEGORIES)[number])
      : 'all';
  const search = typeof req.query.q === 'string' ? req.query.q : '';

  const documents = documentStore.listDocuments({
    organizationId,
    userId: req.authUser!.uid,
    status,
    category,
    search,
  });

  res.status(200).json({ organizationId, documents });
});

documentsRouter.post(
  '/v1/documents/upload',
  documentMutationLimiter,
  validateBody(uploadDocumentSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const effectiveMime = inferMimeType(req.body.mimeType, req.body.fileName);
    const { safeFileName, buffer } = validateUploadedFilePayload({
      fileName: req.body.fileName,
      mimeType: effectiveMime,
      allowedMimeTypes: DOCUMENT_ALLOWED_MIME_TYPES,
      maxBytes: DOCUMENT_MAX_FILE_BYTES,
      base64Data: req.body.base64Data,
      textContent: req.body.textContent,
    });

    const result = await documentStore.uploadDocument({
      organizationId: req.body.organizationId,
      userId: req.authUser!.uid,
      title: req.body.title,
      category: req.body.category,
      description: req.body.description,
      validationFocus: req.body.validationFocus,
      tags: req.body.tags,
      fileName: safeFileName,
      mimeType: effectiveMime,
      contentBuffer: buffer,
      processMode: req.body.processMode,
    });

    logger.info('Document uploaded for Document Intelligence', {
      organizationId: result.document.organizationId,
      documentId: result.document.id,
      status: result.document.status,
      userId: req.authUser!.uid,
    });

    res.status(201).json(result);
  })
);

documentsRouter.get('/v1/documents/:documentId', (req: AuthRequest, res) => {
  const organizationId = getOrgIdQuery(req);
  const detail = documentStore.getDocumentDetail({
    organizationId,
    documentId: req.params.documentId,
    userId: req.authUser!.uid,
  });
  res.status(200).json(detail);
});

documentsRouter.patch(
  '/v1/documents/:documentId',
  documentMutationLimiter,
  validateBody(updateDocumentSchema),
  (req: AuthRequest, res) => {
    const document = documentStore.updateDocumentMetadata({
      organizationId: req.body.organizationId,
      documentId: req.params.documentId,
      userId: req.authUser!.uid,
      title: req.body.title,
      category: req.body.category,
      description: req.body.description,
      validationFocus: req.body.validationFocus,
      tags: req.body.tags,
      archived: req.body.archived,
    });
    res.status(200).json({ document });
  }
);

documentsRouter.post(
  '/v1/documents/:documentId/reprocess',
  documentMutationLimiter,
  validateBody(reprocessDocumentSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const result = await documentStore.reprocessDocument({
      organizationId: req.body.organizationId,
      documentId: req.params.documentId,
      userId: req.authUser!.uid,
      validationFocus: req.body.validationFocus,
      processMode: req.body.processMode,
    });
    res.status(200).json(result);
  })
);

documentsRouter.delete(
  '/v1/documents/:documentId',
  documentMutationLimiter,
  (req: AuthRequest, res) => {
    const organizationId = getOrgIdQuery(req);
    const result = documentStore.deleteDocument({
      organizationId,
      documentId: req.params.documentId,
      userId: req.authUser!.uid,
    });
    res.status(200).json(result);
  }
);

documentsRouter.get('/v1/documents/:documentId/download', (req: AuthRequest, res) => {
  const organizationId = getOrgIdQuery(req);
  const file = documentStore.getRawFileForDownload({
    organizationId,
    documentId: req.params.documentId,
    userId: req.authUser!.uid,
  });
  const encodedName = encodeURIComponent(file.fileName);
  const safeDownloadMime =
    file.mimeType === 'text/html' || file.mimeType === 'application/xml'
      ? 'text/plain; charset=utf-8'
      : file.mimeType;
  res.setHeader('Content-Type', safeDownloadMime);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${file.fileName.replace(/"/g, '_')}"; filename*=UTF-8''${encodedName}`
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Cache-Control', 'private, no-store');
  res.status(200).send(file.buffer);
});

documentsRouter.get('/v1/documents/:documentId/export', (req: AuthRequest, res) => {
  const organizationId = getOrgIdQuery(req);
  const format = req.query.format === 'markdown' ? 'markdown' : 'json';
  const payload = documentStore.buildExportPayload({
    organizationId,
    documentId: req.params.documentId,
    userId: req.authUser!.uid,
    format,
  });
  const encodedName = encodeURIComponent(payload.fileName);
  res.setHeader('Content-Type', payload.contentType);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${payload.fileName.replace(/"/g, '_')}"; filename*=UTF-8''${encodedName}`
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Cache-Control', 'private, no-store');
  res.status(200).send(payload.content);
});

documentsRouter.post(
  '/v1/documents/:documentId/publish-to-knowledge',
  documentMutationLimiter,
  validateBody(publishKnowledgeSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const result = await documentStore.publishToKnowledgeHub({
      organizationId: req.body.organizationId,
      documentId: req.params.documentId,
      collectionId: req.body.collectionId,
      userId: req.authUser!.uid,
      title: req.body.title,
    });
    res.status(201).json(result);
  })
);
