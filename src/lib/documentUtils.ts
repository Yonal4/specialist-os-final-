import type {
  DocumentCategory,
  DocumentDashboardSummary,
  DocumentRecord,
  DocumentStatus,
} from '../types';

export type DocumentFileTypeBucket = 'all' | 'pdf' | 'docs' | 'spreadsheet' | 'other';

export type DocumentStatusFilter =
  | 'active'
  | 'all'
  | 'completed'
  | 'needs_review'
  | 'processing'
  | 'failed'
  | 'issues'
  | 'archived';

export type DocumentSortBy = 'newest' | 'oldest' | 'name_asc' | 'name_desc';

export interface DocumentStatsSummary {
  totalDocuments: number;
  processedDocuments: number;
  pendingReviewDocuments: number;
  issuesFoundDocuments: number;
  thisMonthDocuments: number;
  processingDocuments: number;
  failedDocuments: number;
  archivedDocuments: number;
}

export interface FileTypeVisualMeta {
  bucket: Exclude<DocumentFileTypeBucket, 'all'>;
  extLabel: string;
  tone: 'pdf' | 'doc' | 'sheet' | 'other';
}

export function getFileExtension(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  if (idx === -1 || idx === fileName.length - 1) return '';
  return fileName.slice(idx + 1).toLowerCase();
}

export function getDocumentFileTypeMeta(
  fileName: string,
  mimeType = ''
): FileTypeVisualMeta {
  const ext = getFileExtension(fileName);
  const mime = mimeType.toLowerCase();

  if (ext === 'pdf' || mime === 'application/pdf') {
    return { bucket: 'pdf', extLabel: 'PDF', tone: 'pdf' };
  }

  if (
    ext === 'csv' ||
    ext === 'xls' ||
    ext === 'xlsx' ||
    mime.includes('csv') ||
    mime.includes('spreadsheet') ||
    mime.includes('excel')
  ) {
    return {
      bucket: 'spreadsheet',
      extLabel: ext ? ext.toUpperCase().slice(0, 4) : 'CSV',
      tone: 'sheet',
    };
  }

  if (
    ext === 'doc' ||
    ext === 'docx' ||
    ext === 'txt' ||
    ext === 'md' ||
    ext === 'markdown' ||
    ext === 'html' ||
    ext === 'htm' ||
    ext === 'log' ||
    mime.startsWith('text/plain') ||
    mime === 'text/markdown' ||
    mime === 'text/html' ||
    mime.includes('wordprocessingml') ||
    mime === 'application/msword'
  ) {
    const labelMap: Record<string, string> = {
      doc: 'DOC',
      docx: 'DOCX',
      txt: 'TXT',
      md: 'MD',
      markdown: 'MD',
      html: 'HTML',
      htm: 'HTML',
      log: 'LOG',
    };
    return {
      bucket: 'docs',
      extLabel: labelMap[ext] || 'DOC',
      tone: 'doc',
    };
  }

  const fallbackLabel = ext ? ext.toUpperCase().slice(0, 4) : 'FILE';
  return {
    bucket: 'other',
    extLabel: fallbackLabel,
    tone: 'other',
  };
}

export function documentHasIssues(doc: DocumentRecord): boolean {
  if (doc.status === 'failed' || doc.status === 'needs_review') return true;
  if (doc.missingInformation.length > 0 || doc.unreadableSections.length > 0) {
    return true;
  }
  if ((doc.validationResult?.warnings.length ?? 0) > 0) return true;
  const compliance = doc.validationResult?.complianceStatus;
  if (compliance === 'issues_detected' || compliance === 'evidence_missing') {
    return doc.status !== 'completed' || (doc.validationResult?.warnings.length ?? 0) > 0;
  }
  return false;
}

export function countDocumentIssues(doc: DocumentRecord): number {
  return (
    doc.missingInformation.length +
    doc.unreadableSections.length +
    (doc.validationResult?.warnings.length ?? 0)
  );
}

export function computeDocumentStats(
  documents: DocumentRecord[],
  summary: DocumentDashboardSummary | null,
  now: Date = new Date()
): DocumentStatsSummary {
  const targetYear = now.getFullYear();
  const targetMonth = now.getMonth();

  let thisMonthDocuments = 0;
  let issuesFoundDocuments = 0;

  for (const doc of documents) {
    if (documentHasIssues(doc)) {
      issuesFoundDocuments += 1;
    }
    const created = new Date(doc.createdAt);
    if (
      !Number.isNaN(created.getTime()) &&
      created.getFullYear() === targetYear &&
      created.getMonth() === targetMonth
    ) {
      thisMonthDocuments += 1;
    }
  }

  return {
    totalDocuments: summary?.totalDocuments ?? documents.length,
    processedDocuments:
      summary?.completedDocuments ??
      documents.filter((d) => d.status === 'completed').length,
    pendingReviewDocuments:
      summary?.needsReviewDocuments ??
      documents.filter((d) => d.status === 'needs_review').length,
    issuesFoundDocuments,
    thisMonthDocuments,
    processingDocuments:
      summary?.processingOrQueued ??
      documents.filter((d) => d.status === 'queued' || d.status === 'processing').length,
    failedDocuments:
      summary?.failedDocuments ??
      documents.filter((d) => d.status === 'failed').length,
    archivedDocuments:
      summary?.archivedDocuments ??
      documents.filter((d) => d.status === 'archived').length,
  };
}

export function countFileTypeBuckets(
  documents: DocumentRecord[],
  includeArchived = false
): Record<DocumentFileTypeBucket, number> {
  const counts: Record<DocumentFileTypeBucket, number> = {
    all: 0,
    pdf: 0,
    docs: 0,
    spreadsheet: 0,
    other: 0,
  };

  for (const doc of documents) {
    if (!includeArchived && doc.status === 'archived') continue;
    counts.all += 1;
    const meta = getDocumentFileTypeMeta(doc.fileName, doc.mimeType);
    counts[meta.bucket] += 1;
  }

  return counts;
}

export function filterAndSortDocuments(
  documents: DocumentRecord[],
  options: {
    searchQuery: string;
    fileTypeFilter: DocumentFileTypeBucket;
    statusFilter: DocumentStatusFilter;
    categoryFilter: 'all' | DocumentCategory;
    sortBy: DocumentSortBy;
  }
): DocumentRecord[] {
  const q = options.searchQuery.trim().toLowerCase();

  const filtered = documents.filter((doc) => {
    if (options.statusFilter === 'active' && doc.status === 'archived') return false;
    if (options.statusFilter === 'archived' && doc.status !== 'archived') return false;
    if (options.statusFilter === 'completed' && doc.status !== 'completed') return false;
    if (options.statusFilter === 'needs_review' && doc.status !== 'needs_review') {
      return false;
    }
    if (
      options.statusFilter === 'processing' &&
      doc.status !== 'queued' &&
      doc.status !== 'processing'
    ) {
      return false;
    }
    if (options.statusFilter === 'failed' && doc.status !== 'failed') return false;
    if (options.statusFilter === 'issues' && !documentHasIssues(doc)) return false;

    if (options.categoryFilter !== 'all' && doc.category !== options.categoryFilter) {
      return false;
    }

    const typeMeta = getDocumentFileTypeMeta(doc.fileName, doc.mimeType);
    if (options.fileTypeFilter !== 'all' && typeMeta.bucket !== options.fileTypeFilter) {
      return false;
    }

    if (!q) return true;

    const ext = getFileExtension(doc.fileName);
    const haystack = [
      doc.title,
      doc.fileName,
      doc.mimeType,
      ext,
      typeMeta.extLabel,
      doc.category,
      doc.description,
      doc.tags.join(' '),
      doc.aiAnalysis?.documentType || '',
      doc.aiAnalysis?.summary || '',
    ]
      .join(' ')
      .toLowerCase();

    return haystack.includes(q);
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    if (options.sortBy === 'name_asc') {
      return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
    }
    if (options.sortBy === 'name_desc') {
      return b.title.localeCompare(a.title, undefined, { sensitivity: 'base' });
    }
    const timeA = new Date(a.createdAt).getTime() || 0;
    const timeB = new Date(b.createdAt).getTime() || 0;
    if (options.sortBy === 'oldest') {
      return timeA - timeB;
    }
    return timeB - timeA;
  });

  return sorted;
}

export interface PaginationResult<T> {
  pageItems: T[];
  totalItems: number;
  totalPages: number;
  currentPage: number;
  startIndex: number;
  endIndex: number;
}

export function paginateDocuments<T>(
  items: T[],
  page: number,
  pageSize: number
): PaginationResult<T> {
  const totalItems = items.length;
  const safeSize = Math.max(1, pageSize);
  const totalPages = Math.max(1, Math.ceil(totalItems / safeSize));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const startOffset = (currentPage - 1) * safeSize;
  const pageItems = items.slice(startOffset, startOffset + safeSize);

  return {
    pageItems,
    totalItems,
    totalPages,
    currentPage,
    startIndex: totalItems === 0 ? 0 : startOffset + 1,
    endIndex: Math.min(startOffset + safeSize, totalItems),
  };
}

export function getDocumentStatusVisual(status: DocumentStatus): {
  label: string;
  variant: 'processed' | 'review' | 'processing' | 'failed' | 'archived';
} {
  switch (status) {
    case 'completed':
      return { label: 'Processed', variant: 'processed' };
    case 'needs_review':
      return { label: 'Needs Review', variant: 'review' };
    case 'queued':
      return { label: 'Queued', variant: 'processing' };
    case 'processing':
      return { label: 'Processing', variant: 'processing' };
    case 'archived':
      return { label: 'Archived', variant: 'archived' };
    case 'failed':
    default:
      return { label: 'Failed', variant: 'failed' };
  }
}
