import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  FileUp,
  Info,
  Link2,
  MoreHorizontal,
  MoreVertical,
  Pencil,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Table2,
  Trash2,
  Upload,
  UploadCloud,
  X,
  Zap,
} from 'lucide-react';
import {
  Button,
  EmptyState,
  GlassCard,
  Input,
  Modal,
  PageHeader,
  ProgressBar,
  SkeletonCard,
  StatusTag,
} from '../components/ui';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { ApiClientError, apiClient } from '../lib/api';
import {
  computeDocumentStats,
  countDocumentIssues,
  countFileTypeBuckets,
  filterAndSortDocuments,
  getDocumentFileTypeMeta,
  getDocumentStatusVisual,
  paginateDocuments,
  type DocumentFileTypeBucket,
  type DocumentSortBy,
  type DocumentStatusFilter,
} from '../lib/documentUtils';
import { formatFileSize, readFileAsBase64 } from '../lib/files';
import {
  deleteDocumentRecordInFirestore,
  syncApprovalRequestToFirestore,
  syncDocumentRecordPackageToFirestore,
  syncKnowledgeSourcePackageToFirestore,
} from '../lib/firebase';
import type {
  DocumentCategory,
  DocumentComplianceStatus,
  DocumentDashboardSummary,
  DocumentDetailResponse,
  DocumentProcessingJob,
  DocumentProcessingStage,
  DocumentRecord,
  DocumentValidationCheck,
  KnowledgeCollectionRecord,
  RouteId,
  TagStatus,
} from '../types';

type DetailTab = 'overview' | 'analysis' | 'extracted' | 'related';

const PAGE_SIZE = 6;
const ACCEPTED_EXTENSIONS =
  '.pdf,.png,.jpg,.jpeg,.webp,.txt,.md,.markdown,.csv,.json,.html,.htm,.xml,.log';
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

const CATEGORY_OPTIONS: Array<{ value: DocumentCategory; label: string }> = [
  { value: 'contract', label: 'Contract' },
  { value: 'invoice', label: 'Invoice' },
  { value: 'purchase_order', label: 'Purchase Order' },
  { value: 'policy', label: 'Policy' },
  { value: 'report', label: 'Report' },
  { value: 'receipt', label: 'Receipt' },
  { value: 'compliance', label: 'Compliance' },
  { value: 'general', label: 'General' },
];

const PIPELINE_STAGES: Array<{ id: DocumentProcessingStage; label: string }> = [
  { id: 'queued', label: 'Queued' },
  { id: 'extracting_text', label: 'Extracting Text' },
  { id: 'ai_extracting', label: 'AI Extraction' },
  { id: 'validating', label: 'Policy Validation' },
  { id: 'completed', label: 'Completed' },
];

function formatCategoryLabel(category: DocumentCategory): string {
  const found = CATEGORY_OPTIONS.find((c) => c.value === category);
  return found ? found.label : category;
}

function getValidationCheckBadge(
  status: DocumentValidationCheck['status']
): { tag: TagStatus; label: string } {
  if (status === 'passed') return { tag: 'ok', label: 'Passed' };
  if (status === 'warning') return { tag: 'wa', label: 'Warning' };
  if (status === 'unverified') return { tag: 'wa', label: 'Unverified' };
  return { tag: 'off', label: 'Failed' };
}

function getComplianceLabel(status: DocumentComplianceStatus): string {
  switch (status) {
    case 'verified_with_evidence':
      return 'Verified with Evidence';
    case 'partially_verified':
      return 'Partially Verified';
    case 'evidence_missing':
      return 'Evidence Missing';
    case 'issues_detected':
      return 'Issues Detected';
    default:
      return 'Not Applicable';
  }
}

function getComplianceTagStatus(status: DocumentComplianceStatus): TagStatus {
  if (status === 'verified_with_evidence') return 'ok';
  if (status === 'partially_verified' || status === 'evidence_missing') return 'wa';
  return 'off';
}

function getStagePercent(stage: DocumentProcessingStage): number {
  switch (stage) {
    case 'queued':
      return 12;
    case 'extracting_text':
      return 34;
    case 'ai_extracting':
      return 64;
    case 'validating':
      return 86;
    case 'completed':
      return 100;
    default:
      return 100;
  }
}

function formatDateTime(iso: string): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatShortDate(iso: string): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function inferClientMimeType(file: File): string {
  if (file.type && file.type !== 'application/octet-stream') {
    return file.type;
  }
  const lower = file.name.toLowerCase();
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
  return 'application/octet-stream';
}

function DocumentTypeBadge({
  fileName,
  mimeType,
  size = 'md',
}: {
  fileName: string;
  mimeType: string;
  size?: 'md' | 'lg';
}) {
  const meta = getDocumentFileTypeMeta(fileName, mimeType);
  return (
    <span
      className={`sos-doc-file-badge ${meta.tone} ${size === 'lg' ? 'lg' : ''}`}
      aria-hidden="true"
    >
      {meta.extLabel}
    </span>
  );
}

function DocumentStatusPill({ status }: { status: DocumentRecord['status'] }) {
  const visual = getDocumentStatusVisual(status);
  return (
    <span className={`sos-doc-status-pill ${visual.variant}`}>
      {visual.variant === 'processed' && <CheckCircle2 size={12} />}
      {visual.variant === 'review' && <Clock size={12} />}
      {visual.variant === 'processing' && <RefreshCw size={11} />}
      {visual.variant === 'failed' && <AlertCircle size={12} />}
      {visual.variant === 'archived' && <Archive size={11} />}
      <span>{visual.label}</span>
    </span>
  );
}

export function DocumentsPage({
  onNavigate,
}: {
  onNavigate?: (route: RouteId) => void;
}) {
  const { activeBundle, activeOrganizationId, setCreateModalOpen } = useWorkspace();

  const [loadingOverview, setLoadingOverview] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pageNotice, setPageNotice] = useState<string | null>(null);

  const [summary, setSummary] = useState<DocumentDashboardSummary | null>(null);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);

  // Discovery, filters, sort & pagination
  const [searchQuery, setSearchQuery] = useState('');
  const [fileTypeFilter, setFileTypeFilter] = useState<DocumentFileTypeBucket>('all');
  const [statusFilter, setStatusFilter] = useState<DocumentStatusFilter>('active');
  const [categoryFilter, setCategoryFilter] = useState<'all' | DocumentCategory>('all');
  const [sortBy, setSortBy] = useState<DocumentSortBy>('newest');
  const [currentPage, setCurrentPage] = useState(1);

  // Selection & detail state
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [detailData, setDetailData] = useState<DocumentDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DetailTab>('overview');
  const [showRawTranscript, setShowRawTranscript] = useState(false);

  // Popover menus (row 3-dot + detail header actions)
  const [openRowMenuId, setOpenRowMenuId] = useState<string | null>(null);
  const [detailMenuOpen, setDetailMenuOpen] = useState(false);
  const detailMenuRef = useRef<HTMLDivElement | null>(null);
  const rowListRef = useRef<HTMLDivElement | null>(null);

  // Action busy flags
  const [actionBusy, setActionBusy] = useState(false);
  const [requestingSignOff, setRequestingSignOff] = useState(false);
  const [signOffCreated, setSignOffCreated] = useState(false);
  const [customValidationFocus, setCustomValidationFocus] = useState('');

  // Upload modal
  const [uploadOpen, setUploadOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadCategory, setUploadCategory] = useState<DocumentCategory>('contract');
  const [uploadDescription, setUploadDescription] = useState('');
  const [uploadValidationFocus, setUploadValidationFocus] = useState('');
  const [uploadTagsInput, setUploadTagsInput] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Edit metadata modal
  const [editOpen, setEditOpen] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editCategory, setEditCategory] = useState<DocumentCategory>('general');
  const [editDescription, setEditDescription] = useState('');
  const [editValidationFocus, setEditValidationFocus] = useState('');
  const [editTagsInput, setEditTagsInput] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Publish to Knowledge Hub modal
  const [publishOpen, setPublishOpen] = useState(false);
  const [collections, setCollections] = useState<KnowledgeCollectionRecord[]>([]);
  const [loadingCollections, setLoadingCollections] = useState(false);
  const [publishCollectionId, setPublishCollectionId] = useState('');
  const [publishTitle, setPublishTitle] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);

  // Delete confirmation modal
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleteTargetDoc, setDeleteTargetDoc] = useState<DocumentRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const syncedStageSignaturesRef = useRef<Map<string, string>>(new Map());

  const syncDocPackageSilently = useCallback(
    (docRecord: DocumentRecord, job?: DocumentProcessingJob | null) => {
      const signature = `${docRecord.status}:${docRecord.processingStage}:${docRecord.updatedAt}`;
      if (syncedStageSignaturesRef.current.get(docRecord.id) === signature) {
        return;
      }
      syncedStageSignaturesRef.current.set(docRecord.id, signature);
      void syncDocumentRecordPackageToFirestore({
        document: docRecord,
        processingJob: job ?? null,
      }).catch((err) => {
        console.warn('Firestore document sync deferred:', err);
      });
    },
    []
  );

  // Close menus on outside click or Escape
  useEffect(() => {
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        detailMenuOpen &&
        detailMenuRef.current &&
        !detailMenuRef.current.contains(target)
      ) {
        setDetailMenuOpen(false);
      }
      if (openRowMenuId && rowListRef.current && !rowListRef.current.contains(target)) {
        setOpenRowMenuId(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDetailMenuOpen(false);
        setOpenRowMenuId(null);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [detailMenuOpen, openRowMenuId]);

  const loadOverview = useCallback(
    async (silent = false) => {
      if (!activeOrganizationId) {
        setSummary(null);
        setDocuments([]);
        setSelectedDocId(null);
        setDetailData(null);
        setLoadingOverview(false);
        return;
      }
      if (!silent) {
        setLoadingOverview(true);
      }
      setPageError(null);
      try {
        const res = await apiClient.documents.overview(activeOrganizationId);
        setSummary(res.summary);
        setDocuments(res.documents);
        setSelectedDocId((prev) => {
          if (prev && res.documents.some((d) => d.id === prev)) return prev;
          return res.documents[0]?.id ?? null;
        });
      } catch (err) {
        const msg =
          err instanceof ApiClientError
            ? err.message
            : 'Unable to load Document Intelligence library.';
        setPageError(msg);
      } finally {
        if (!silent) {
          setLoadingOverview(false);
        }
      }
    },
    [activeOrganizationId]
  );

  const loadDetail = useCallback(
    async (documentId: string, silent = false) => {
      if (!activeOrganizationId) return;
      if (!silent) {
        setLoadingDetail(true);
      }
      setDetailError(null);
      try {
        const res = await apiClient.documents.getDetail(activeOrganizationId, documentId);
        setDetailData(res);
        setCustomValidationFocus(res.document.validationFocus || '');
        if (
          res.document.status === 'completed' ||
          res.document.status === 'needs_review' ||
          res.document.status === 'failed'
        ) {
          syncDocPackageSilently(res.document, res.processingJobs[0] ?? null);
        }
      } catch (err) {
        const msg =
          err instanceof ApiClientError
            ? err.message
            : 'Unable to load document analysis details.';
        setDetailError(msg);
      } finally {
        if (!silent) {
          setLoadingDetail(false);
        }
      }
    },
    [activeOrganizationId, syncDocPackageSilently]
  );

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (!selectedDocId) {
      setDetailData(null);
      return;
    }
    setShowRawTranscript(false);
    setDetailMenuOpen(false);
    void loadDetail(selectedDocId);
  }, [selectedDocId, loadDetail]);

  const hasActiveQueue = useMemo(
    () =>
      documents.some(
        (d) => d.status === 'queued' || d.status === 'processing'
      ) ||
      detailData?.document.status === 'queued' ||
      detailData?.document.status === 'processing',
    [documents, detailData]
  );

  useEffect(() => {
    if (!activeOrganizationId || !hasActiveQueue) return;
    const timer = window.setInterval(() => {
      void loadOverview(true);
      if (selectedDocId) {
        void loadDetail(selectedDocId, true);
      }
    }, 1200);
    return () => window.clearInterval(timer);
  }, [activeOrganizationId, hasActiveQueue, selectedDocId, loadOverview, loadDetail]);

  // Reset pagination to page 1 when filters/search/sort change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, fileTypeFilter, statusFilter, categoryFilter, sortBy]);

  const stats = useMemo(
    () => computeDocumentStats(documents, summary),
    [documents, summary]
  );

  const fileTypeCounts = useMemo(
    () => countFileTypeBuckets(documents, statusFilter === 'all' || statusFilter === 'archived'),
    [documents, statusFilter]
  );

  const filteredDocuments = useMemo(
    () =>
      filterAndSortDocuments(documents, {
        searchQuery,
        fileTypeFilter,
        statusFilter,
        categoryFilter,
        sortBy,
      }),
    [documents, searchQuery, fileTypeFilter, statusFilter, categoryFilter, sortBy]
  );

  const pagination = useMemo(
    () => paginateDocuments(filteredDocuments, currentPage, PAGE_SIZE),
    [filteredDocuments, currentPage]
  );

  const handlePickFile = (file: File | null) => {
    setUploadError(null);
    if (!file) {
      setUploadFile(null);
      return;
    }
    if (file.size <= 0) {
      setUploadError('The selected file is empty.');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setUploadError('File exceeds the 8 MB upload limit for Document Intelligence.');
      return;
    }
    setUploadFile(file);
    if (!uploadTitle.trim()) {
      const stripped = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ');
      setUploadTitle(stripped || file.name);
    }
  };

  const resetUploadModal = () => {
    setUploadFile(null);
    setUploadTitle('');
    setUploadCategory('contract');
    setUploadDescription('');
    setUploadValidationFocus('');
    setUploadTagsInput('');
    setUploadError(null);
    setDragOver(false);
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrganizationId) return;
    if (!uploadFile) {
      setUploadError('Select a business document to analyze.');
      return;
    }

    setUploading(true);
    setUploadError(null);
    try {
      const base64Data = await readFileAsBase64(uploadFile);
      const mimeType = inferClientMimeType(uploadFile);
      const tags = uploadTagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 12);

      const res = await apiClient.documents.upload({
        organizationId: activeOrganizationId,
        title: uploadTitle.trim() || undefined,
        category: uploadCategory,
        description: uploadDescription.trim(),
        validationFocus: uploadValidationFocus.trim(),
        tags,
        fileName: uploadFile.name,
        mimeType,
        base64Data,
        processMode: 'async',
      });

      syncDocPackageSilently(res.document, res.processingJob);
      setUploadOpen(false);
      resetUploadModal();
      setPageNotice(`Uploaded "${res.document.title}" — extraction & validation queued.`);
      await loadOverview(true);
      setSelectedDocId(res.document.id);
      setActiveTab('overview');
    } catch (err) {
      setUploadError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to upload document for processing.'
      );
    } finally {
      setUploading(false);
    }
  };

  const handleRetryProcessing = async (
    targetDoc?: DocumentRecord,
    focusOverride?: string
  ) => {
    const doc = targetDoc ?? detailData?.document;
    if (!activeOrganizationId || !doc) return;
    setActionBusy(true);
    setDetailError(null);
    setOpenRowMenuId(null);
    setDetailMenuOpen(false);
    try {
      const res = await apiClient.documents.reprocess(doc.id, {
        organizationId: activeOrganizationId,
        validationFocus:
          focusOverride !== undefined ? focusOverride.trim() : undefined,
        processMode: 'async',
      });
      syncDocPackageSilently(res.document, res.processingJob);
      setPageNotice(`Reprocessing "${res.document.title}"…`);
      await loadOverview(true);
      if (selectedDocId === doc.id) {
        await loadDetail(res.document.id, true);
      }
    } catch (err) {
      setDetailError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to restart document processing.'
      );
    } finally {
      setActionBusy(false);
    }
  };

  const openEditModal = (targetDoc?: DocumentRecord) => {
    const doc = targetDoc ?? detailData?.document;
    if (!doc) return;
    setSelectedDocId(doc.id);
    setEditTitle(doc.title);
    setEditCategory(doc.category);
    setEditDescription(doc.description);
    setEditValidationFocus(doc.validationFocus);
    setEditTagsInput(doc.tags.join(', '));
    setEditError(null);
    setDetailMenuOpen(false);
    setOpenRowMenuId(null);
    setEditOpen(true);
  };

  const handleSaveMetadata = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrganizationId || !detailData) return;
    if (!editTitle.trim()) {
      setEditError('Document title is required.');
      return;
    }
    setSavingEdit(true);
    setEditError(null);
    try {
      const tags = editTagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 12);

      const res = await apiClient.documents.update(detailData.document.id, {
        organizationId: activeOrganizationId,
        title: editTitle.trim(),
        category: editCategory,
        description: editDescription.trim(),
        validationFocus: editValidationFocus.trim(),
        tags,
      });
      syncDocPackageSilently(res.document);
      setEditOpen(false);
      setPageNotice('Document metadata updated.');
      await loadOverview(true);
      await loadDetail(res.document.id, true);
    } catch (err) {
      setEditError(
        err instanceof ApiClientError ? err.message : 'Unable to save metadata.'
      );
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggleArchive = async (targetDoc?: DocumentRecord) => {
    const doc = targetDoc ?? detailData?.document;
    if (!activeOrganizationId || !doc) return;
    const isArchived = doc.status === 'archived';
    setActionBusy(true);
    setDetailError(null);
    setDetailMenuOpen(false);
    setOpenRowMenuId(null);
    try {
      const res = await apiClient.documents.update(doc.id, {
        organizationId: activeOrganizationId,
        archived: !isArchived,
      });
      syncDocPackageSilently(res.document);
      setPageNotice(
        isArchived
          ? `Restored "${res.document.title}" to active library.`
          : `Archived "${res.document.title}".`
      );
      await loadOverview(true);
      if (selectedDocId === doc.id) {
        await loadDetail(res.document.id, true);
      }
    } catch (err) {
      setDetailError(
        err instanceof ApiClientError ? err.message : 'Unable to update archive status.'
      );
    } finally {
      setActionBusy(false);
    }
  };

  const openDeleteConfirmation = (targetDoc?: DocumentRecord) => {
    const doc = targetDoc ?? detailData?.document ?? null;
    if (!doc) return;
    setDeleteTargetDoc(doc);
    setDetailMenuOpen(false);
    setOpenRowMenuId(null);
    setConfirmDeleteOpen(true);
  };

  const handleDeleteDocument = async () => {
    const docToDelete = deleteTargetDoc ?? detailData?.document;
    if (!activeOrganizationId || !docToDelete) return;
    setDeleting(true);
    setDetailError(null);
    try {
      await apiClient.documents.delete(activeOrganizationId, docToDelete.id);
      void deleteDocumentRecordInFirestore(activeOrganizationId, docToDelete.id).catch(
        (err) => console.warn('Firestore document delete deferred:', err)
      );
      setConfirmDeleteOpen(false);
      setDeleteTargetDoc(null);
      setPageNotice(`Deleted "${docToDelete.title}" permanently.`);
      if (selectedDocId === docToDelete.id) {
        setSelectedDocId(null);
        setDetailData(null);
      }
      await loadOverview(true);
    } catch (err) {
      setDetailError(
        err instanceof ApiClientError ? err.message : 'Failed to delete document.'
      );
    } finally {
      setDeleting(false);
    }
  };

  const handleDownloadOriginal = async (targetDoc?: DocumentRecord) => {
    const doc = targetDoc ?? detailData?.document;
    if (!activeOrganizationId || !doc) return;
    setActionBusy(true);
    setDetailError(null);
    setOpenRowMenuId(null);
    try {
      await apiClient.documents.downloadOriginal(
        activeOrganizationId,
        doc.id,
        doc.fileName
      );
    } catch (err) {
      setDetailError(
        err instanceof ApiClientError ? err.message : 'Failed to download original file.'
      );
    } finally {
      setActionBusy(false);
    }
  };

  const handleExportReport = async (format: 'json' | 'markdown') => {
    if (!activeOrganizationId || !detailData) return;
    setActionBusy(true);
    setDetailError(null);
    setDetailMenuOpen(false);
    const ext = format === 'markdown' ? 'md' : 'json';
    const baseName =
      detailData.document.fileName.replace(/\.[^/.]+$/, '') || detailData.document.id;
    try {
      await apiClient.documents.exportReport(
        activeOrganizationId,
        detailData.document.id,
        format,
        `${baseName}-intelligence.${ext}`
      );
    } catch (err) {
      setDetailError(
        err instanceof ApiClientError ? err.message : 'Failed to export intelligence report.'
      );
    } finally {
      setActionBusy(false);
    }
  };

  const openPublishModal = async () => {
    if (!activeOrganizationId || !detailData) return;
    setDetailMenuOpen(false);
    setPublishTitle(detailData.document.title);
    setPublishError(null);
    setPublishOpen(true);
    setLoadingCollections(true);
    try {
      const res = await apiClient.knowledge.listCollections(activeOrganizationId, false);
      setCollections(res.collections);
      setPublishCollectionId((prev) => prev || res.collections[0]?.id || '');
    } catch (err) {
      setPublishError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to load Knowledge Hub collections.'
      );
    } finally {
      setLoadingCollections(false);
    }
  };

  const handlePublishToKnowledge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrganizationId || !detailData || !publishCollectionId) {
      setPublishError('Select a Knowledge Hub collection first.');
      return;
    }
    setPublishing(true);
    setPublishError(null);
    try {
      const res = await apiClient.documents.publishToKnowledge(
        detailData.document.id,
        {
          organizationId: activeOrganizationId,
          collectionId: publishCollectionId,
          title: publishTitle.trim() || undefined,
        }
      );
      syncDocPackageSilently(res.document);
      void syncKnowledgeSourcePackageToFirestore({
        source: res.knowledgeResult.source,
        collection: res.knowledgeResult.collection,
        processingJob: res.knowledgeResult.processingJob,
        chunks: res.knowledgeResult.chunks,
        replaceChunks: true,
      }).catch((err) => console.warn('Firestore Knowledge publish sync deferred:', err));

      setPublishOpen(false);
      setPageNotice(
        `Published "${res.knowledgeResult.source.title}" into Knowledge Hub (${res.knowledgeResult.chunks.length} indexed chunks).`
      );
      await loadOverview(true);
      await loadDetail(res.document.id, true);
    } catch (err) {
      setPublishError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to publish document into Knowledge Hub.'
      );
    } finally {
      setPublishing(false);
    }
  };

  const handleRequestSignOff = async () => {
    if (!activeOrganizationId || !detailData) return;
    const doc = detailData.document;
    setRequestingSignOff(true);
    setDetailError(null);
    setDetailMenuOpen(false);
    setSignOffCreated(false);
    try {
      const warningCount = doc.validationResult?.warnings.length ?? 0;
      const complianceStatus = doc.validationResult?.complianceStatus || 'evidence_missing';
      const uncertaintyScore = doc.aiAnalysis?.uncertaintyScore ?? 45;
      const res = await apiClient.approvals.create({
        organizationId: activeOrganizationId,
        sourceType: 'document_intelligence',
        sourceDocumentId: doc.id,
        title: `Document Sign-off: ${doc.title}`,
        actionSummary: `Review ${doc.extractedFacts.length} extracted fact(s), ${warningCount} validation warning(s), and compliance status (${getComplianceLabel(complianceStatus)}) before downstream use.`,
        riskLevel:
          doc.status === 'needs_review' || complianceStatus === 'issues_detected'
            ? 'high'
            : 'medium',
        aiConfidenceScore: doc.aiAnalysis?.overallConfidence ?? 75,
        uncertaintyLevel:
          uncertaintyScore >= 50
            ? 'high'
            : doc.status === 'needs_review'
              ? 'medium'
              : 'low',
        aiExplanation:
          doc.aiAnalysis?.summary ||
          `Escalated ${doc.fileName} from Document Intelligence for human verification.`,
      });
      void syncApprovalRequestToFirestore({
        approval: res.approval,
        auditRecords: res.auditHistory,
        notifications: res.notifications,
      }).catch((err) => console.warn('Firestore approval sync deferred:', err));
      window.dispatchEvent(new CustomEvent('sos-approvals-updated'));
      setSignOffCreated(true);
      setPageNotice(`Submitted "${doc.title}" to the Human Approval Center for sign-off.`);
    } catch (err) {
      setDetailError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to submit document for human approval.'
      );
    } finally {
      setRequestingSignOff(false);
    }
  };

  if (!activeBundle) {
    return (
      <div>
        <PageHeader
          title="Documents"
          subtitle="Manage, analyze and work with your business documents using AI."
        />
        <EmptyState
          icon={<FileUp size={20} />}
          title="Company workspace required"
          description="Document Intelligence isolates files, extracted entities, and policy validations per organization. Create or select a company workspace to continue."
          actionLabel="Create Company Workspace"
          onAction={() => setCreateModalOpen(true)}
        />
      </div>
    );
  }

  const activeDoc = detailData?.document ?? null;
  const processingJobs = detailData?.processingJobs ?? [];
  const activeIssuesCount = activeDoc ? countDocumentIssues(activeDoc) : 0;

  return (
    <div className="sos-doc-page">
      {/* Top Banner Header matching visual reference */}
      <section className="glass sos-doc-hero">
        <div className="sos-doc-hero-left">
          <div className="sos-doc-hero-icon" aria-hidden="true">
            <FileText size={24} />
          </div>
          <div>
            <h1 className="sos-h1-page">Documents</h1>
            <p className="sub" style={{ margin: '4px 0 0', fontSize: 14 }}>
              Manage, analyze and work with business documents for{' '}
              <strong>{activeBundle.organization.name}</strong> using AI.
            </p>
          </div>
        </div>

        <div className="sos-doc-hero-actions">
          <button
            type="button"
            className="ic"
            onClick={() => void loadOverview()}
            disabled={loadingOverview}
            title="Refresh documents"
            aria-label="Refresh documents"
          >
            <RefreshCw size={16} />
          </button>
          <Button
            onClick={() => {
              resetUploadModal();
              setUploadOpen(true);
            }}
            className="sos-doc-upload-cta"
          >
            <UploadCloud size={16} />
            Upload Document
          </Button>
        </div>
      </section>

      {pageNotice && (
        <div className="sos-int-notice-banner" role="status">
          <span>{pageNotice}</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            {signOffCreated && onNavigate && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onNavigate('approvals')}
              >
                <ShieldCheck size={13} />
                Open Approvals
              </Button>
            )}
            <button
              type="button"
              className="btn sm o"
              onClick={() => {
                setPageNotice(null);
                setSignOffCreated(false);
              }}
              aria-label="Dismiss notification"
            >
              <X size={13} />
            </button>
          </div>
        </div>
      )}

      {pageError && (
        <GlassCard style={{ marginBottom: 16 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                color: '#991b1b',
                fontSize: 13.5,
                fontWeight: 600,
              }}
            >
              <AlertCircle size={16} />
              <span>{pageError}</span>
            </div>
            <Button size="sm" variant="outline" onClick={() => void loadOverview()}>
              Retry
            </Button>
          </div>
        </GlassCard>
      )}

      {loadingOverview ? (
        <div style={{ display: 'grid', gap: 16 }}>
          <SkeletonCard lines={2} />
          <div className="sos-doc-layout">
            <SkeletonCard lines={6} />
            <SkeletonCard lines={8} />
          </div>
        </div>
      ) : (
        <>
          {/* Compact 5-Card Statistics Row */}
          <div className="sos-doc-stats-row">
            <button
              type="button"
              className={`glass sos-doc-stat-card ${statusFilter === 'all' ? 'active' : ''}`}
              onClick={() => setStatusFilter('all')}
            >
              <span className="sos-doc-stat-icon blue" aria-hidden="true">
                <FileText size={19} />
              </span>
              <span className="sos-doc-stat-copy">
                <span className="sos-doc-stat-label">Total Documents</span>
                <span className="sos-doc-stat-value-row">
                  <strong className="sos-tabular">{stats.totalDocuments}</strong>
                  <small className="sos-tabular">
                    {stats.archivedDocuments > 0
                      ? `${stats.archivedDocuments} archived`
                      : 'All files'}
                  </small>
                </span>
              </span>
            </button>

            <button
              type="button"
              className={`glass sos-doc-stat-card ${statusFilter === 'completed' ? 'active' : ''}`}
              onClick={() =>
                setStatusFilter((prev) =>
                  prev === 'completed' ? 'active' : 'completed'
                )
              }
            >
              <span className="sos-doc-stat-icon green" aria-hidden="true">
                <CheckCircle2 size={19} />
              </span>
              <span className="sos-doc-stat-copy">
                <span className="sos-doc-stat-label">Processed</span>
                <span className="sos-doc-stat-value-row">
                  <strong className="sos-tabular">{stats.processedDocuments}</strong>
                  <small>Verified ready</small>
                </span>
              </span>
            </button>

            <button
              type="button"
              className={`glass sos-doc-stat-card ${statusFilter === 'needs_review' ? 'active' : ''}`}
              onClick={() =>
                setStatusFilter((prev) =>
                  prev === 'needs_review' ? 'active' : 'needs_review'
                )
              }
            >
              <span className="sos-doc-stat-icon amber" aria-hidden="true">
                <Clock size={19} />
              </span>
              <span className="sos-doc-stat-copy">
                <span className="sos-doc-stat-label">Pending Review</span>
                <span className="sos-doc-stat-value-row">
                  <strong className="sos-tabular">{stats.pendingReviewDocuments}</strong>
                  <small>
                    {stats.processingDocuments > 0
                      ? `${stats.processingDocuments} processing`
                      : 'Needs human check'}
                  </small>
                </span>
              </span>
            </button>

            <button
              type="button"
              className={`glass sos-doc-stat-card ${statusFilter === 'issues' ? 'active' : ''}`}
              onClick={() =>
                setStatusFilter((prev) => (prev === 'issues' ? 'active' : 'issues'))
              }
            >
              <span className="sos-doc-stat-icon rose" aria-hidden="true">
                <AlertCircle size={19} />
              </span>
              <span className="sos-doc-stat-copy">
                <span className="sos-doc-stat-label">Issues Found</span>
                <span className="sos-doc-stat-value-row">
                  <strong className="sos-tabular">{stats.issuesFoundDocuments}</strong>
                  <small className="sos-tabular">
                    {stats.failedDocuments > 0
                      ? `${stats.failedDocuments} failed`
                      : 'Warnings & gaps'}
                  </small>
                </span>
              </span>
            </button>

            <button
              type="button"
              className="glass sos-doc-stat-card"
              onClick={() => {
                setStatusFilter('active');
                setSortBy('newest');
              }}
            >
              <span className="sos-doc-stat-icon purple" aria-hidden="true">
                <Zap size={19} />
              </span>
              <span className="sos-doc-stat-copy">
                <span className="sos-doc-stat-label">This Month</span>
                <span className="sos-doc-stat-value-row">
                  <strong className="sos-tabular">{stats.thisMonthDocuments}</strong>
                  <small>Uploaded recently</small>
                </span>
              </span>
            </button>
          </div>

          {documents.length === 0 ? (
            <EmptyState
              icon={<FileUp size={20} />}
              title="No documents uploaded yet"
              description="Upload contracts, invoices, purchase orders, policies, or reports to extract structured facts, flag missing fields, and validate against your Knowledge Hub."
              actionLabel="Upload First Document"
              onAction={() => {
                resetUploadModal();
                setUploadOpen(true);
              }}
            />
          ) : (
            <div className="sos-doc-layout">
              {/* Left Master Panel: Discovery, File-Type Filter Pills, Status & Sort, Paginated List */}
              <GlassCard className="sos-doc-library">
                <div className="sos-doc-library-controls">
                  <div className="sos-doc-search-row">
                    <div className="sos-doc-search-wrap">
                      <Input
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search documents..."
                        leftIcon={<Search size={15} />}
                        aria-label="Search documents"
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          className="sos-doc-search-clear"
                          onClick={() => setSearchQuery('')}
                          aria-label="Clear search"
                        >
                          <X size={13} />
                        </button>
                      )}
                    </div>

                    <select
                      className="sos-select sos-doc-top-select"
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value as DocumentStatusFilter)}
                      aria-label="Filter by processing status"
                    >
                      <option value="active">Active Statuses</option>
                      <option value="all">All Statuses</option>
                      <option value="completed">Processed</option>
                      <option value="needs_review">Needs Review</option>
                      <option value="processing">Processing</option>
                      <option value="failed">Failed</option>
                      <option value="issues">Issues Found</option>
                      <option value="archived">Archived</option>
                    </select>
                  </div>

                  {/* File-type filter chips matching screenshot */}
                  <div className="sos-doc-type-chips" role="group" aria-label="Filter by file type">
                    {(
                      [
                        { id: 'all', label: 'All', count: fileTypeCounts.all },
                        { id: 'pdf', label: 'PDF', count: fileTypeCounts.pdf },
                        { id: 'docs', label: 'Docs', count: fileTypeCounts.docs },
                        { id: 'spreadsheet', label: 'CSV / Data', count: fileTypeCounts.spreadsheet },
                        { id: 'other', label: 'Other', count: fileTypeCounts.other },
                      ] as const
                    ).map((chip) => (
                      <button
                        key={chip.id}
                        type="button"
                        className={`sos-doc-type-chip sos-tabular ${
                          fileTypeFilter === chip.id ? 'on' : ''
                        }`}
                        onClick={() => setFileTypeFilter(chip.id)}
                      >
                        {chip.label} ({chip.count})
                      </button>
                    ))}
                  </div>

                  {/* Compact Category & Sort row */}
                  <div className="sos-doc-secondary-filters">
                    <select
                      className="sos-select"
                      value={categoryFilter}
                      onChange={(e) =>
                        setCategoryFilter(e.target.value as 'all' | DocumentCategory)
                      }
                      aria-label="Filter by category"
                    >
                      <option value="all">All Categories</option>
                      {CATEGORY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>

                    <select
                      className="sos-select"
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as DocumentSortBy)}
                      aria-label="Sort documents"
                    >
                      <option value="newest">Sort: Newest</option>
                      <option value="oldest">Sort: Oldest</option>
                      <option value="name_asc">Sort: Name (A–Z)</option>
                      <option value="name_desc">Sort: Name (Z–A)</option>
                    </select>
                  </div>
                </div>

                {/* Paginated Document List */}
                <div className="sos-doc-list" ref={rowListRef}>
                  {pagination.pageItems.length === 0 ? (
                    <div className="sos-doc-empty-filter">
                      <p style={{ margin: '0 0 8px', fontWeight: 600, color: 'var(--t)' }}>
                        No documents match your current filters.
                      </p>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setSearchQuery('');
                          setFileTypeFilter('all');
                          setStatusFilter('active');
                          setCategoryFilter('all');
                        }}
                      >
                        Reset Filters
                      </Button>
                    </div>
                  ) : (
                    pagination.pageItems.map((doc) => {
                      const isSelected = doc.id === selectedDocId;
                      const typeMeta = getDocumentFileTypeMeta(doc.fileName, doc.mimeType);
                      const issueCount = countDocumentIssues(doc);
                      const menuOpen = openRowMenuId === doc.id;

                      return (
                        <div
                          key={doc.id}
                          className={`sos-doc-row ${isSelected ? 'on' : ''}`}
                        >
                          <button
                            type="button"
                            className="sos-doc-row-main"
                            onClick={() => setSelectedDocId(doc.id)}
                          >
                            <DocumentTypeBadge
                              fileName={doc.fileName}
                              mimeType={doc.mimeType}
                            />
                            <div className="sos-doc-row-info">
                              <div className="sos-doc-row-title">{doc.title}</div>
                              <div className="sos-doc-row-sub sos-tabular">
                                <span>{typeMeta.extLabel}</span>
                                <span aria-hidden="true">·</span>
                                <span>{formatFileSize(doc.sizeBytes)}</span>
                                <span aria-hidden="true">·</span>
                                <span>{formatCategoryLabel(doc.category)}</span>
                              </div>
                            </div>

                            <div className="sos-doc-row-right">
                              <span className="sos-doc-row-date sos-tabular">
                                {formatDateTime(doc.createdAt)}
                              </span>
                              <div className="sos-doc-row-badges">
                                {issueCount > 0 && doc.status !== 'failed' && (
                                  <span
                                    className="sos-doc-issue-dot sos-tabular"
                                    title={`${issueCount} warning or missing field(s)`}
                                  >
                                    {issueCount}
                                  </span>
                                )}
                                <DocumentStatusPill status={doc.status} />
                              </div>
                            </div>
                          </button>

                          <div className="sos-doc-row-menu-wrap">
                            <button
                              type="button"
                              className="sos-doc-row-more"
                              aria-label={`More actions for ${doc.title}`}
                              aria-expanded={menuOpen}
                              onClick={(e) => {
                                e.stopPropagation();
                                setOpenRowMenuId((prev) =>
                                  prev === doc.id ? null : doc.id
                                );
                              }}
                            >
                              <MoreVertical size={15} />
                            </button>

                            {menuOpen && (
                              <div
                                className="glass-popover sos-doc-popover"
                                role="menu"
                              >
                                <button
                                  type="button"
                                  className="sos-doc-popover-item"
                                  role="menuitem"
                                  onClick={() => {
                                    setSelectedDocId(doc.id);
                                    setOpenRowMenuId(null);
                                  }}
                                >
                                  <FileText size={14} />
                                  View Details
                                </button>
                                <button
                                  type="button"
                                  className="sos-doc-popover-item"
                                  role="menuitem"
                                  onClick={() => void handleDownloadOriginal(doc)}
                                >
                                  <Download size={14} />
                                  Download Original
                                </button>
                                <button
                                  type="button"
                                  className="sos-doc-popover-item"
                                  role="menuitem"
                                  onClick={() => openEditModal(doc)}
                                >
                                  <Pencil size={14} />
                                  Edit Metadata
                                </button>
                                <button
                                  type="button"
                                  className="sos-doc-popover-item"
                                  role="menuitem"
                                  disabled={
                                    doc.status === 'queued' || doc.status === 'processing'
                                  }
                                  onClick={() => void handleRetryProcessing(doc)}
                                >
                                  <RefreshCw size={14} />
                                  Reprocess
                                </button>
                                <button
                                  type="button"
                                  className="sos-doc-popover-item"
                                  role="menuitem"
                                  onClick={() => void handleToggleArchive(doc)}
                                >
                                  {doc.status === 'archived' ? (
                                    <>
                                      <ArchiveRestore size={14} />
                                      Restore
                                    </>
                                  ) : (
                                    <>
                                      <Archive size={14} />
                                      Archive
                                    </>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  className="sos-doc-popover-item danger"
                                  role="menuitem"
                                  onClick={() => openDeleteConfirmation(doc)}
                                >
                                  <Trash2 size={14} />
                                  Delete
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Pagination Footer */}
                {pagination.totalItems > 0 && (
                  <div className="sos-doc-pagination">
                    <span className="sub sos-tabular" style={{ fontSize: 12.5 }}>
                      Showing {pagination.startIndex}–{pagination.endIndex} of{' '}
                      {pagination.totalItems} document
                      {pagination.totalItems === 1 ? '' : 's'}
                    </span>

                    <div className="sos-doc-page-buttons">
                      <button
                        type="button"
                        className="sos-doc-page-btn"
                        disabled={pagination.currentPage <= 1}
                        onClick={() =>
                          setCurrentPage((p) => Math.max(1, p - 1))
                        }
                        aria-label="Previous page"
                      >
                        <ChevronLeft size={14} />
                      </button>

                      {Array.from({ length: pagination.totalPages }, (_, i) => i + 1)
                        .filter((pageNum) => {
                          if (pagination.totalPages <= 5) return true;
                          if (pageNum === 1 || pageNum === pagination.totalPages) {
                            return true;
                          }
                          return Math.abs(pageNum - pagination.currentPage) <= 1;
                        })
                        .map((pageNum, idx, arr) => {
                          const prevPage = arr[idx - 1];
                          const showEllipsis = prevPage && pageNum - prevPage > 1;
                          return (
                            <React.Fragment key={pageNum}>
                              {showEllipsis && (
                                <span className="sos-doc-page-ellipsis">…</span>
                              )}
                              <button
                                type="button"
                                className={`sos-doc-page-btn sos-tabular ${
                                  pagination.currentPage === pageNum ? 'on' : ''
                                }`}
                                onClick={() => setCurrentPage(pageNum)}
                              >
                                {pageNum}
                              </button>
                            </React.Fragment>
                          );
                        })}

                      <button
                        type="button"
                        className="sos-doc-page-btn"
                        disabled={pagination.currentPage >= pagination.totalPages}
                        onClick={() =>
                          setCurrentPage((p) =>
                            Math.min(pagination.totalPages, p + 1)
                          )
                        }
                        aria-label="Next page"
                      >
                        <ChevronRight size={14} />
                      </button>
                    </div>
                  </div>
                )}
              </GlassCard>

              {/* Right Detail & Intelligence Workspace */}
              <div style={{ minWidth: 0 }}>
                {loadingDetail && !activeDoc ? (
                  <SkeletonCard lines={8} />
                ) : detailError && !activeDoc ? (
                  <GlassCard>
                    <div className="sos-doc-banner-err">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <AlertCircle size={16} />
                        <span>{detailError}</span>
                      </div>
                      {selectedDocId && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void loadDetail(selectedDocId)}
                        >
                          Retry
                        </Button>
                      )}
                    </div>
                  </GlassCard>
                ) : !activeDoc ? (
                  <EmptyState
                    icon={<FileText size={20} />}
                    title="Select a document"
                    description="Choose a document from the library on the left to inspect its AI analysis, extracted facts, compliance validation, and related Knowledge Hub info."
                  />
                ) : (
                  <GlassCard className="sos-doc-detail-card">
                    {/* Selected Document Header matching screenshot */}
                    <div className="sos-doc-detail-head">
                      <div className="sos-doc-detail-identity">
                        <DocumentTypeBadge
                          fileName={activeDoc.fileName}
                          mimeType={activeDoc.mimeType}
                          size="lg"
                        />
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <h2 className="sos-doc-detail-title">{activeDoc.title}</h2>
                          <p className="sub sos-tabular sos-doc-detail-meta">
                            Uploaded on {formatDateTime(activeDoc.createdAt)} ·{' '}
                            {formatFileSize(activeDoc.sizeBytes)} ·{' '}
                            {formatCategoryLabel(activeDoc.category)}
                          </p>
                        </div>
                      </div>

                      <div className="sos-doc-detail-header-controls">
                        <DocumentStatusPill status={activeDoc.status} />
                        <button
                          type="button"
                          className="sos-doc-icon-btn"
                          onClick={() => void handleDownloadOriginal()}
                          disabled={actionBusy}
                          title="Download original file"
                          aria-label="Download original file"
                        >
                          <Download size={16} />
                        </button>

                        <div className="sos-doc-row-menu-wrap" ref={detailMenuRef}>
                          <button
                            type="button"
                            className="sos-doc-icon-btn"
                            onClick={() => setDetailMenuOpen((v) => !v)}
                            aria-label="More document actions"
                            aria-expanded={detailMenuOpen}
                          >
                            <MoreHorizontal size={16} />
                          </button>

                          {detailMenuOpen && (
                            <div
                              className="glass-popover sos-doc-popover right"
                              role="menu"
                            >
                              <button
                                type="button"
                                className="sos-doc-popover-item"
                                role="menuitem"
                                onClick={() => void handleExportReport('json')}
                                disabled={actionBusy}
                              >
                                <Download size={14} />
                                Export JSON Report
                              </button>
                              <button
                                type="button"
                                className="sos-doc-popover-item"
                                role="menuitem"
                                onClick={() => void handleExportReport('markdown')}
                                disabled={actionBusy}
                              >
                                <FileText size={14} />
                                Export Markdown Report
                              </button>
                              <button
                                type="button"
                                className="sos-doc-popover-item"
                                role="menuitem"
                                onClick={() => void openPublishModal()}
                                disabled={
                                  actionBusy ||
                                  (!activeDoc.fullExtractedText.trim() &&
                                    activeDoc.extractedFacts.length === 0)
                                }
                              >
                                <BookOpen size={14} />
                                {activeDoc.linkedKnowledgeSourceId
                                  ? 'Republish to Knowledge Hub'
                                  : 'Publish to Knowledge Hub'}
                              </button>
                              <button
                                type="button"
                                className="sos-doc-popover-item"
                                role="menuitem"
                                onClick={() => void handleRequestSignOff()}
                                disabled={
                                  actionBusy ||
                                  requestingSignOff ||
                                  activeDoc.status === 'queued' ||
                                  activeDoc.status === 'processing'
                                }
                              >
                                <ShieldCheck size={14} />
                                Request Human Sign-off
                              </button>
                              <button
                                type="button"
                                className="sos-doc-popover-item"
                                role="menuitem"
                                onClick={() => openEditModal()}
                                disabled={actionBusy}
                              >
                                <Pencil size={14} />
                                Edit Metadata
                              </button>
                              <button
                                type="button"
                                className="sos-doc-popover-item"
                                role="menuitem"
                                onClick={() => void handleRetryProcessing()}
                                disabled={
                                  actionBusy ||
                                  activeDoc.status === 'queued' ||
                                  activeDoc.status === 'processing'
                                }
                              >
                                <RefreshCw size={14} />
                                Reprocess Document
                              </button>
                              <button
                                type="button"
                                className="sos-doc-popover-item"
                                role="menuitem"
                                onClick={() => void handleToggleArchive()}
                                disabled={actionBusy}
                              >
                                {activeDoc.status === 'archived' ? (
                                  <>
                                    <ArchiveRestore size={14} />
                                    Restore to Library
                                  </>
                                ) : (
                                  <>
                                    <Archive size={14} />
                                    Archive Document
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                className="sos-doc-popover-item danger"
                                role="menuitem"
                                onClick={() => openDeleteConfirmation()}
                                disabled={actionBusy}
                              >
                                <Trash2 size={14} />
                                Delete Permanently
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {detailError && (
                      <div className="sos-doc-banner-err">
                        <span>{detailError}</span>
                      </div>
                    )}

                    {/* 4 Primary Tabs matching screenshot */}
                    <div className="sos-doc-tabs-bar" role="tablist">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'overview'}
                        className={`sos-doc-tab-btn ${
                          activeTab === 'overview' ? 'on' : ''
                        }`}
                        onClick={() => setActiveTab('overview')}
                      >
                        <Info size={15} />
                        <span>Overview</span>
                      </button>

                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'analysis'}
                        className={`sos-doc-tab-btn ${
                          activeTab === 'analysis' ? 'on' : ''
                        }`}
                        onClick={() => setActiveTab('analysis')}
                      >
                        <Sparkles size={15} />
                        <span>AI Analysis</span>
                        {activeIssuesCount > 0 && (
                          <span className="sos-doc-tab-badge warn sos-tabular">
                            {activeIssuesCount}
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'extracted'}
                        className={`sos-doc-tab-btn ${
                          activeTab === 'extracted' ? 'on' : ''
                        }`}
                        onClick={() => setActiveTab('extracted')}
                      >
                        <Table2 size={15} />
                        <span>Extracted Data</span>
                        <span className="sos-doc-tab-badge sos-tabular">
                          {activeDoc.extractedFacts.length}
                        </span>
                      </button>

                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'related'}
                        className={`sos-doc-tab-btn ${
                          activeTab === 'related' ? 'on' : ''
                        }`}
                        onClick={() => setActiveTab('related')}
                      >
                        <Link2 size={15} />
                        <span>Related Info</span>
                      </button>
                    </div>

                    {/* Live Processing Progress */}
                    {(activeDoc.status === 'queued' ||
                      activeDoc.status === 'processing') && (
                      <div className="sos-doc-progress-box">
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10,
                            marginBottom: 8,
                          }}
                        >
                          <strong style={{ fontSize: 13.5, color: 'var(--t)' }}>
                            Document processing in progress…
                          </strong>
                          <span
                            className="sos-tabular"
                            style={{ fontSize: 12, fontWeight: 700, color: 'var(--p)' }}
                          >
                            {getStagePercent(activeDoc.processingStage)}%
                          </span>
                        </div>
                        <ProgressBar
                          percent={getStagePercent(activeDoc.processingStage)}
                        />
                        <div className="sos-doc-stage-row">
                          {PIPELINE_STAGES.map((st, idx) => {
                            const currentIdx = PIPELINE_STAGES.findIndex(
                              (s) => s.id === activeDoc.processingStage
                            );
                            const cls =
                              idx < currentIdx
                                ? 'done'
                                : idx === currentIdx
                                  ? 'active'
                                  : '';
                            return (
                              <div
                                key={st.id}
                                className={`sos-doc-stage-step ${cls}`}
                              >
                                <span className="sos-doc-dot" />
                                <span>{st.label}</span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Failed State Banner + Retry */}
                    {activeDoc.status === 'failed' && (
                      <div className="sos-doc-banner-err">
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                          <AlertCircle
                            size={18}
                            style={{ marginTop: 2, flexShrink: 0 }}
                          />
                          <div>
                            <strong style={{ display: 'block', marginBottom: 2 }}>
                              Document processing failed
                            </strong>
                            <span>
                              {activeDoc.errorMessage ||
                                'Processing stopped before structured analysis completed.'}
                            </span>
                          </div>
                        </div>
                        <Button
                          size="sm"
                          onClick={() => void handleRetryProcessing()}
                          loading={actionBusy}
                        >
                          <RefreshCw size={13} />
                          Retry Processing
                        </Button>
                      </div>
                    )}

                    {/* TAB 1: OVERVIEW */}
                    {activeTab === 'overview' && (
                      <div className="sos-doc-tab-panel">
                        {/* Primary Status Callout Banner */}
                        {activeDoc.status === 'completed' && activeIssuesCount === 0 && (
                          <div className="sos-doc-callout-ok">
                            <span className="sos-doc-callout-icon ok" aria-hidden="true">
                              <CheckCircle2 size={18} />
                            </span>
                            <div style={{ flex: 1 }}>
                              <strong>Document Processed Successfully!</strong>
                              <p>
                                Your document has been analyzed, fact-checked, and
                                verified against Knowledge Hub policies.
                              </p>
                            </div>
                          </div>
                        )}

                        {(activeDoc.status === 'needs_review' ||
                          (activeDoc.status === 'completed' &&
                            activeIssuesCount > 0)) && (
                          <div className="sos-doc-callout-warn">
                            <span className="sos-doc-callout-icon warn" aria-hidden="true">
                              <AlertTriangle size={18} />
                            </span>
                            <div style={{ flex: 1 }}>
                              <strong>
                                {activeDoc.status === 'needs_review'
                                  ? 'Human Review Recommended'
                                  : 'Processed with Advisory Warnings'}
                              </strong>
                              <p>
                                Detected{' '}
                                <span className="sos-tabular">
                                  {activeDoc.missingInformation.length}
                                </span>{' '}
                                missing item(s),{' '}
                                <span className="sos-tabular">
                                  {activeDoc.unreadableSections.length}
                                </span>{' '}
                                unreadable section(s), and{' '}
                                <span className="sos-tabular">
                                  {activeDoc.validationResult?.warnings.length ?? 0}
                                </span>{' '}
                                validation warning(s).
                              </p>
                            </div>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => void handleRequestSignOff()}
                              loading={requestingSignOff}
                              disabled={actionBusy}
                            >
                              <ShieldCheck size={13} />
                              Approve / Review
                            </Button>
                          </div>
                        )}

                        {activeDoc.status === 'archived' && (
                          <div className="sos-doc-callout-neutral">
                            <span className="sos-doc-callout-icon neutral" aria-hidden="true">
                              <Archive size={18} />
                            </span>
                            <div style={{ flex: 1 }}>
                              <strong>Document Archived</strong>
                              <p>
                                This document is archived and excluded from active
                                lists. You can restore it at any time.
                              </p>
                            </div>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => void handleToggleArchive()}
                              disabled={actionBusy}
                            >
                              <ArchiveRestore size={13} />
                              Restore
                            </Button>
                          </div>
                        )}

                        {/* Key Information two-column card matching screenshot */}
                        <div className="sos-doc-keyinfo-section">
                          <div className="sos-doc-keyinfo-header">
                            <span className="sos-doc-info-dot" aria-hidden="true">
                              <Info size={13} />
                            </span>
                            <h3>Key Information</h3>
                          </div>

                          <div className="sos-doc-keyinfo-grid">
                            <div className="sos-doc-keyinfo-col">
                              <div className="sos-doc-kv-row">
                                <span className="sos-doc-kv-label">Document Type</span>
                                <span className="sos-doc-kv-val">
                                  {activeDoc.aiAnalysis?.documentType ||
                                    formatCategoryLabel(activeDoc.category)}
                                </span>
                              </div>
                              <div className="sos-doc-kv-row">
                                <span className="sos-doc-kv-label">Category</span>
                                <span className="sos-doc-kv-val">
                                  {formatCategoryLabel(activeDoc.category)}
                                </span>
                              </div>
                              <div className="sos-doc-kv-row">
                                <span className="sos-doc-kv-label">Extracted Facts</span>
                                <span className="sos-doc-kv-val sos-tabular">
                                  {activeDoc.extractedFacts.length} verified fact
                                  {activeDoc.extractedFacts.length === 1 ? '' : 's'}
                                </span>
                              </div>
                              {activeDoc.extractedFacts[0] && (
                                <div className="sos-doc-kv-row">
                                  <span className="sos-doc-kv-label">
                                    {activeDoc.extractedFacts[0].key}
                                  </span>
                                  <span className="sos-doc-kv-val">
                                    {activeDoc.extractedFacts[0].value}
                                  </span>
                                </div>
                              )}
                            </div>

                            <div className="sos-doc-keyinfo-col">
                              <div className="sos-doc-kv-row">
                                <span className="sos-doc-kv-label">Date</span>
                                <span className="sos-doc-kv-val sos-tabular">
                                  {formatShortDate(activeDoc.createdAt)}
                                </span>
                              </div>
                              <div className="sos-doc-kv-row">
                                <span className="sos-doc-kv-label">Status</span>
                                <span className="sos-doc-kv-val">
                                  {activeDoc.validationResult ? (
                                    <StatusTag
                                      status={getComplianceTagStatus(
                                        activeDoc.validationResult.complianceStatus
                                      )}
                                      label={getComplianceLabel(
                                        activeDoc.validationResult.complianceStatus
                                      )}
                                    />
                                  ) : (
                                    <DocumentStatusPill status={activeDoc.status} />
                                  )}
                                </span>
                              </div>
                              <div className="sos-doc-kv-row">
                                <span className="sos-doc-kv-label">Confidence</span>
                                <div className="sos-doc-confidence-wrap">
                                  <strong className="sos-tabular">
                                    {activeDoc.aiAnalysis?.overallConfidence ?? 0}%
                                  </strong>
                                  <div className="sos-doc-confidence-track">
                                    <div
                                      className="sos-doc-confidence-fill"
                                      style={{
                                        width: `${
                                          activeDoc.aiAnalysis?.overallConfidence ?? 0
                                        }%`,
                                      }}
                                    />
                                  </div>
                                </div>
                              </div>
                              {activeDoc.extractedFacts[1] && (
                                <div className="sos-doc-kv-row">
                                  <span className="sos-doc-kv-label">
                                    {activeDoc.extractedFacts[1].key}
                                  </span>
                                  <span className="sos-doc-kv-val">
                                    {activeDoc.extractedFacts[1].value}
                                  </span>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Executive Summary Preview */}
                        {activeDoc.aiAnalysis?.summary && (
                          <div className="sos-doc-summary-card">
                            <span className="sos-doc-section-kicker">AI Summary</span>
                            <p>{activeDoc.aiAnalysis.summary}</p>
                          </div>
                        )}

                        {/* Highlighted Top Warnings without overwhelming */}
                        {activeIssuesCount > 0 && (
                          <div className="sos-doc-highlights-warn">
                            <div className="sos-doc-section-label">
                              <span className="sos-doc-section-kicker">
                                Important Warnings & Gaps ({activeIssuesCount})
                              </span>
                              <button
                                type="button"
                                className="sos-doc-link-btn"
                                onClick={() => setActiveTab('analysis')}
                              >
                                Inspect all in AI Analysis →
                              </button>
                            </div>
                            <ul className="sos-doc-highlight-list">
                              {activeDoc.missingInformation.slice(0, 2).map((m, idx) => (
                                <li key={`m-${idx}`}>
                                  <strong>Missing {m.field}:</strong> {m.reason}
                                </li>
                              ))}
                              {activeDoc.unreadableSections.slice(0, 1).map((u, idx) => (
                                <li key={`u-${idx}`}>
                                  <strong>Unreadable ({u.location}):</strong> {u.reason}
                                </li>
                              ))}
                              {(activeDoc.validationResult?.warnings || [])
                                .slice(0, 2)
                                .map((w, idx) => (
                                  <li key={`w-${idx}`}>{w}</li>
                                ))}
                            </ul>
                          </div>
                        )}

                        {/* Quick Discoverable Action Bar + View Full Details CTA */}
                        <div className="sos-doc-overview-footer">
                          <div className="sos-doc-quick-actions">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => void openPublishModal()}
                              disabled={
                                actionBusy ||
                                (!activeDoc.fullExtractedText.trim() &&
                                  activeDoc.extractedFacts.length === 0)
                              }
                            >
                              <BookOpen size={13} />
                              {activeDoc.linkedKnowledgeSourceId
                                ? 'Republish to Knowledge Hub'
                                : 'Publish to Knowledge Hub'}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => void handleRequestSignOff()}
                              loading={requestingSignOff}
                              disabled={
                                actionBusy ||
                                activeDoc.status === 'queued' ||
                                activeDoc.status === 'processing'
                              }
                            >
                              <ShieldCheck size={13} />
                              Request Approval
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => void handleExportReport('json')}
                              disabled={actionBusy}
                            >
                              <Download size={13} />
                              Export JSON
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => void handleExportReport('markdown')}
                              disabled={actionBusy}
                            >
                              <FileSpreadsheet size={13} />
                              Export MD
                            </Button>
                          </div>

                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setActiveTab('extracted')}
                            className="sos-doc-view-full-btn"
                          >
                            <span>View Full Details</span>
                            <ArrowRight size={14} />
                          </Button>
                        </div>
                      </div>
                    )}

                    {/* TAB 2: AI ANALYSIS (Interpretations separated from verbatim facts + Policy Validation + Warnings/Missing Info) */}
                    {activeTab === 'analysis' && (
                      <div className="sos-doc-tab-panel">
                        {!activeDoc.aiAnalysis ? (
                          <p className="sub" style={{ margin: 0, fontSize: 13 }}>
                            AI analysis has not completed for this document yet.
                          </p>
                        ) : (
                          <>
                            <div className="sos-doc-analysis-metrics">
                              <div className="sos-agent-stat-cell" style={{ borderTop: 0, paddingTop: 0 }}>
                                <small>Classified Document Type</small>
                                <strong style={{ fontSize: 15 }}>
                                  {activeDoc.aiAnalysis.documentType}
                                </strong>
                              </div>
                              <div className="sos-agent-stat-cell" style={{ borderTop: 0, paddingTop: 0 }}>
                                <small>Overall Confidence</small>
                                <strong className="sos-tabular">
                                  {activeDoc.aiAnalysis.overallConfidence}%
                                </strong>
                              </div>
                              <div className="sos-agent-stat-cell" style={{ borderTop: 0, paddingTop: 0 }}>
                                <small>Uncertainty Score</small>
                                <strong className="sos-tabular">
                                  {activeDoc.aiAnalysis.uncertaintyScore}%
                                </strong>
                              </div>
                            </div>

                            <div className="sos-doc-summary-card">
                              <span className="sos-doc-section-kicker">
                                Executive Summary
                              </span>
                              <p>{activeDoc.aiAnalysis.summary}</p>
                            </div>

                            {activeDoc.aiAnalysis.uncertaintyNotes && (
                              <div className="sos-doc-banner-warn" style={{ marginTop: 0 }}>
                                <AlertTriangle
                                  size={15}
                                  style={{ marginTop: 2, flexShrink: 0 }}
                                />
                                <div>
                                  <strong>Uncertainty Assessment:</strong>{' '}
                                  {activeDoc.aiAnalysis.uncertaintyNotes}
                                </div>
                              </div>
                            )}

                            {/* AI Interpretations explicitly separated from verbatim facts */}
                            <div className="sos-doc-section-card">
                              <div className="sos-doc-section-label">
                                <span className="sos-doc-section-kicker">
                                  AI Interpretations (Analytical — Separated from Verbatim Facts)
                                </span>
                                <span className="sub sos-tabular" style={{ fontSize: 12 }}>
                                  {activeDoc.aiAnalysis.interpretations.length} note(s)
                                </span>
                              </div>
                              {activeDoc.aiAnalysis.interpretations.length === 0 ? (
                                <p className="sub" style={{ margin: 0, fontSize: 13 }}>
                                  No analytical interpretations recorded.
                                </p>
                              ) : (
                                <div className="sos-doc-fact-list">
                                  {activeDoc.aiAnalysis.interpretations.map(
                                    (interp, iIdx) => (
                                      <div key={iIdx} className="sos-doc-fact-row">
                                        <div className="sos-doc-fact-top">
                                          <span className="sos-doc-fact-key">
                                            {interp.claim}
                                          </span>
                                          <span className="sub" style={{ fontSize: 11.5 }}>
                                            Uncertainty: {interp.uncertaintyLevel}
                                          </span>
                                        </div>
                                        <div
                                          className="sub"
                                          style={{ fontSize: 12.5, marginTop: 4 }}
                                        >
                                          Basis: {interp.basis}
                                        </div>
                                      </div>
                                    )
                                  )}
                                </div>
                              )}
                            </div>

                            {activeDoc.aiAnalysis.keyRisks.length > 0 && (
                              <div className="sos-doc-section-card">
                                <span className="sos-doc-section-kicker">
                                  Identified Operational & Commercial Risks
                                </span>
                                <ul className="sos-md-list" style={{ marginTop: 8 }}>
                                  {activeDoc.aiAnalysis.keyRisks.map((risk, idx) => (
                                    <li
                                      key={idx}
                                      style={{ fontSize: 13, color: 'var(--t)' }}
                                    >
                                      {risk}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </>
                        )}

                        {/* Knowledge Hub Validation Results */}
                        {activeDoc.validationResult && (
                          <div className="sos-doc-section-card">
                            <div className="sos-doc-section-label">
                              <span className="sos-doc-section-kicker">
                                Knowledge Hub Policy Validation (
                                {activeDoc.validationResult.checks.length} checks)
                              </span>
                              <StatusTag
                                status={getComplianceTagStatus(
                                  activeDoc.validationResult.complianceStatus
                                )}
                                label={getComplianceLabel(
                                  activeDoc.validationResult.complianceStatus
                                )}
                              />
                            </div>

                            <div
                              className={
                                activeDoc.validationResult.complianceStatus ===
                                'verified_with_evidence'
                                  ? 'sos-doc-banner-ok'
                                  : activeDoc.validationResult.complianceStatus ===
                                      'issues_detected'
                                    ? 'sos-doc-banner-err'
                                    : 'sos-doc-banner-warn'
                              }
                              style={{ marginTop: 0, marginBottom: 12 }}
                            >
                              {activeDoc.validationResult.complianceStatus ===
                              'verified_with_evidence' ? (
                                <ShieldCheck
                                  size={16}
                                  style={{ marginTop: 2, flexShrink: 0 }}
                                />
                              ) : (
                                <ShieldAlert
                                  size={16}
                                  style={{ marginTop: 2, flexShrink: 0 }}
                                />
                              )}
                              <div>
                                <span>{activeDoc.validationResult.summary}</span>
                              </div>
                            </div>

                            {activeDoc.validationResult.checks.length === 0 ? (
                              <p className="sub" style={{ margin: 0, fontSize: 13 }}>
                                No policy checks recorded yet.
                              </p>
                            ) : (
                              <div className="sos-doc-fact-list">
                                {activeDoc.validationResult.checks.map((chk, cIdx) => {
                                  const badge = getValidationCheckBadge(chk.status);
                                  return (
                                    <div
                                      key={`${chk.rule}-${cIdx}`}
                                      className="sos-doc-fact-row"
                                    >
                                      <div className="sos-doc-fact-top">
                                        <span className="sos-doc-fact-key">
                                          {chk.rule}
                                        </span>
                                        <StatusTag
                                          status={badge.tag}
                                          label={badge.label}
                                        />
                                      </div>
                                      <div
                                        style={{
                                          fontSize: 13,
                                          lineHeight: 1.5,
                                          marginTop: 5,
                                          color: 'var(--t)',
                                        }}
                                      >
                                        {chk.detail}
                                      </div>
                                      {chk.evidenceQuote && (
                                        <div className="sos-doc-quote">
                                          Document Evidence: “{chk.evidenceQuote}”
                                        </div>
                                      )}
                                      {chk.knowledgeSourceTitle && (
                                        <div
                                          className="sub"
                                          style={{ fontSize: 12, marginTop: 5 }}
                                        >
                                          Knowledge Hub Citation:{' '}
                                          <strong>{chk.knowledgeSourceTitle}</strong>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            {/* Custom validation focus & re-run */}
                            <div
                              style={{
                                marginTop: 14,
                                paddingTop: 12,
                                borderTop: '1px solid rgba(119, 122, 150, 0.14)',
                              }}
                            >
                              <div className="sos-doc-section-label">
                                <span className="sos-doc-section-kicker">
                                  Custom Validation Focus
                                </span>
                              </div>
                              <div
                                style={{
                                  display: 'flex',
                                  gap: 8,
                                  alignItems: 'center',
                                  flexWrap: 'wrap',
                                }}
                              >
                                <div style={{ flex: '1 1 240px' }}>
                                  <Input
                                    value={customValidationFocus}
                                    onChange={(e) =>
                                      setCustomValidationFocus(e.target.value)
                                    }
                                    placeholder="e.g., Verify Net-30 payment terms and vendor insurance coverage"
                                    aria-label="Custom validation focus"
                                  />
                                </div>
                                <Button
                                  size="sm"
                                  onClick={() =>
                                    void handleRetryProcessing(
                                      activeDoc,
                                      customValidationFocus
                                    )
                                  }
                                  loading={actionBusy}
                                >
                                  <FileCheck2 size={13} />
                                  Re-run Validation
                                </Button>
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Missing Information, Unreadable Sections & Warnings */}
                        <div className="sos-doc-section-card">
                          <div className="sos-doc-section-label">
                            <span className="sos-doc-section-kicker">
                              Warnings & Missing Information ({activeIssuesCount})
                            </span>
                          </div>

                          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                            <div>
                              <strong style={{ fontSize: 12.5, color: 'var(--t)' }}>
                                Missing Information ({activeDoc.missingInformation.length})
                              </strong>
                              {activeDoc.missingInformation.length === 0 ? (
                                <p className="sub" style={{ margin: '4px 0 0', fontSize: 12.5 }}>
                                  No missing fields detected for this document type.
                                </p>
                              ) : (
                                <div className="sos-doc-fact-list">
                                  {activeDoc.missingInformation.map((item, idx) => (
                                    <div key={idx} className="sos-doc-fact-row">
                                      <div className="sos-doc-fact-top">
                                        <span className="sos-doc-fact-key">
                                          {item.field}
                                        </span>
                                        <StatusTag
                                          status={item.severity === 'high' ? 'off' : 'wa'}
                                          label={`${item.severity} severity`}
                                        />
                                      </div>
                                      <div
                                        className="sub"
                                        style={{ fontSize: 12.5, marginTop: 4 }}
                                      >
                                        {item.reason}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div>
                              <strong style={{ fontSize: 12.5, color: 'var(--t)' }}>
                                Unreadable Sections ({activeDoc.unreadableSections.length})
                              </strong>
                              {activeDoc.unreadableSections.length === 0 ? (
                                <p className="sub" style={{ margin: '4px 0 0', fontSize: 12.5 }}>
                                  All inspected pages and sections were legible.
                                </p>
                              ) : (
                                <div className="sos-doc-fact-list">
                                  {activeDoc.unreadableSections.map((sec, idx) => (
                                    <div key={idx} className="sos-doc-fact-row">
                                      <span className="sos-doc-fact-key">
                                        {sec.location}
                                      </span>
                                      <div
                                        className="sub"
                                        style={{ fontSize: 12.5, marginTop: 4 }}
                                      >
                                        {sec.reason}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>

                            {(activeDoc.validationResult?.warnings.length ?? 0) > 0 && (
                              <div>
                                <strong style={{ fontSize: 12.5, color: 'var(--t)' }}>
                                  Reliability & Compliance Warnings (
                                  {activeDoc.validationResult?.warnings.length})
                                </strong>
                                <ul className="sos-md-list" style={{ marginTop: 6 }}>
                                  {activeDoc.validationResult!.warnings.map((w, idx) => (
                                    <li key={idx} style={{ fontSize: 12.5, color: '#92400e' }}>
                                      {w}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* TAB 3: EXTRACTED DATA (Verbatim Facts + Tables + Raw Source Text) */}
                    {activeTab === 'extracted' && (
                      <div className="sos-doc-tab-panel">
                        <div className="sos-doc-section-card">
                          <div className="sos-doc-section-label">
                            <span className="sos-doc-section-kicker">
                              Verbatim Extracted Facts (Grounded in Source Document)
                            </span>
                            <span className="sub sos-tabular" style={{ fontSize: 12 }}>
                              {activeDoc.extractedFacts.length} fact(s) ·{' '}
                              {activeDoc.extractedCharCount.toLocaleString()} extracted chars
                            </span>
                          </div>

                          {activeDoc.extractedFacts.length === 0 ? (
                            <p className="sub" style={{ margin: 0, fontSize: 13 }}>
                              No verified key-value facts have been extracted yet.
                            </p>
                          ) : (
                            <div className="sos-doc-fact-list">
                              {activeDoc.extractedFacts.map((fact, fIdx) => (
                                <div
                                  key={`${fact.key}-${fIdx}`}
                                  className="sos-doc-fact-row"
                                >
                                  <div className="sos-doc-fact-top">
                                    <span className="sos-doc-fact-key">
                                      {fact.key} · <span className="sub">{fact.category}</span>
                                    </span>
                                    <span
                                      className="sub sos-tabular"
                                      style={{ fontSize: 11.5 }}
                                    >
                                      {fact.pageOrSection} · Confidence: {fact.confidence}
                                    </span>
                                  </div>
                                  <div className="sos-doc-fact-value">{fact.value}</div>
                                  {fact.verbatimQuote && (
                                    <div className="sos-doc-quote">
                                      “{fact.verbatimQuote}”
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {activeDoc.tables.length > 0 && (
                          <div className="sos-doc-section-card">
                            <div className="sos-doc-section-label">
                              <span className="sos-doc-section-kicker">
                                Extracted Tables ({activeDoc.tables.length})
                              </span>
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                              {activeDoc.tables.map((tbl, tIdx) => (
                                <div key={`${tbl.title}-${tIdx}`}>
                                  <div
                                    style={{
                                      display: 'flex',
                                      justifyContent: 'space-between',
                                      gap: 8,
                                      marginBottom: 6,
                                      fontSize: 13,
                                    }}
                                  >
                                    <strong>{tbl.title}</strong>
                                    <span className="sub">{tbl.pageOrSection}</span>
                                  </div>
                                  <div className="sos-doc-table-wrap">
                                    <table className="sos-doc-table">
                                      <thead>
                                        <tr>
                                          {tbl.headers.map((h, hIdx) => (
                                            <th key={hIdx}>{h}</th>
                                          ))}
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {tbl.rows.map((row, rIdx) => (
                                          <tr key={rIdx}>
                                            {tbl.headers.map((_, cIdx) => (
                                              <td key={cIdx} className="sos-tabular">
                                                {row[cIdx] ?? ''}
                                              </td>
                                            ))}
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {activeDoc.fullExtractedText && (
                          <div className="sos-doc-section-card">
                            <div className="sos-doc-section-label">
                              <span className="sos-doc-section-kicker">
                                Extracted Source Text Preview
                              </span>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setShowRawTranscript((v) => !v)}
                              >
                                {showRawTranscript ? 'Hide Transcript' : 'Show Transcript'}
                              </Button>
                            </div>
                            {showRawTranscript && (
                              <pre className="sos-pre-box">
                                {activeDoc.fullExtractedText}
                              </pre>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* TAB 4: RELATED INFO (Knowledge Hub Publish & Citations, Approvals, Provenance, Processing History) */}
                    {activeTab === 'related' && (
                      <div className="sos-doc-tab-panel">
                        {/* Knowledge Hub & Human Approval Integrations */}
                        <div className="sos-doc-section-card">
                          <div className="sos-doc-section-label">
                            <span className="sos-doc-section-kicker">
                              Knowledge Hub & Human Review Workflows
                            </span>
                          </div>

                          <div className="sos-doc-related-actions">
                            <div className="sos-doc-related-action-item">
                              <div>
                                <strong>Knowledge Hub Indexing</strong>
                                <p className="sub" style={{ margin: '3px 0 0', fontSize: 12.5 }}>
                                  {activeDoc.linkedKnowledgeSourceId
                                    ? `Published as source ${activeDoc.linkedKnowledgeSourceId}`
                                    : 'Publish extracted facts and verified text to your company Knowledge Hub.'}
                                </p>
                              </div>
                              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => void openPublishModal()}
                                  disabled={
                                    actionBusy ||
                                    (!activeDoc.fullExtractedText.trim() &&
                                      activeDoc.extractedFacts.length === 0)
                                  }
                                >
                                  <BookOpen size={13} />
                                  {activeDoc.linkedKnowledgeSourceId
                                    ? 'Republish to KB'
                                    : 'Publish to KB'}
                                </Button>
                                {onNavigate && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => onNavigate('knowledge')}
                                  >
                                    Open Knowledge Hub
                                  </Button>
                                )}
                              </div>
                            </div>

                            <div className="sos-doc-related-action-item">
                              <div>
                                <strong>Human Approval & Sign-off</strong>
                                <p className="sub" style={{ margin: '3px 0 0', fontSize: 12.5 }}>
                                  Escalate this document, warnings, and compliance findings
                                  to the Approval Center for sign-off.
                                </p>
                              </div>
                              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => void handleRequestSignOff()}
                                  loading={requestingSignOff}
                                  disabled={
                                    actionBusy ||
                                    activeDoc.status === 'queued' ||
                                    activeDoc.status === 'processing'
                                  }
                                >
                                  <ShieldCheck size={13} />
                                  Request Sign-off
                                </Button>
                                {onNavigate && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => onNavigate('approvals')}
                                  >
                                    Open Approvals
                                  </Button>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Referenced Knowledge Hub Citations */}
                        <div className="sos-doc-section-card">
                          <div className="sos-doc-section-label">
                            <span className="sos-doc-section-kicker">
                              Referenced Knowledge Hub Policies (
                              {activeDoc.validationResult?.knowledgeCitations.length ?? 0})
                            </span>
                          </div>
                          {!activeDoc.validationResult ||
                          activeDoc.validationResult.knowledgeCitations.length === 0 ? (
                            <p className="sub" style={{ margin: 0, fontSize: 13 }}>
                              No indexed organization policies matched during validation.
                            </p>
                          ) : (
                            <div className="sos-ai-citation-list">
                              {activeDoc.validationResult.knowledgeCitations.map((cit) => (
                                <div key={cit.chunkId} className="sos-ai-citation-item">
                                  <div className="sos-ai-citation-title">
                                    <span>
                                      {cit.sourceTitle} · {cit.collectionName}
                                    </span>
                                    <small className="sos-tabular">
                                      {cit.fileName} · Chunk {cit.chunkIndex + 1}
                                    </small>
                                  </div>
                                  <div className="sos-ai-citation-snippet">
                                    {cit.snippet}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Provenance & Metadata */}
                        <div className="sos-doc-section-card">
                          <div className="sos-doc-section-label">
                            <span className="sos-doc-section-kicker">
                              Source Provenance & Lifecycle Controls
                            </span>
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => openEditModal()}
                                disabled={actionBusy}
                              >
                                <Pencil size={13} />
                                Edit Metadata
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => void handleToggleArchive()}
                                disabled={actionBusy}
                              >
                                {activeDoc.status === 'archived' ? (
                                  <>
                                    <ArchiveRestore size={13} />
                                    Restore
                                  </>
                                ) : (
                                  <>
                                    <Archive size={13} />
                                    Archive
                                  </>
                                )}
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => openDeleteConfirmation()}
                                disabled={actionBusy}
                              >
                                <Trash2 size={13} />
                                Delete
                              </Button>
                            </div>
                          </div>

                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                              gap: 10,
                              fontSize: 12.5,
                            }}
                          >
                            <div>
                              <span className="sub">Original File:</span>{' '}
                              <strong>{activeDoc.fileName}</strong>
                            </div>
                            <div>
                              <span className="sub">MIME Type:</span>{' '}
                              <strong>{activeDoc.mimeType}</strong>
                            </div>
                            <div className="sos-tabular">
                              <span className="sub">File Size:</span>{' '}
                              <strong>{formatFileSize(activeDoc.sizeBytes)}</strong>
                            </div>
                            <div className="sos-tabular">
                              <span className="sub">SHA-256:</span>{' '}
                              <code className="sos-inline-code">
                                {activeDoc.sha256.slice(0, 16)}…
                              </code>
                            </div>
                            <div>
                              <span className="sub">Extraction Method:</span>{' '}
                              <strong>
                                {activeDoc.extractionMethod.replace(/_/g, ' ')}
                              </strong>
                            </div>
                            <div>
                              <span className="sub">Tags:</span>{' '}
                              <strong>
                                {activeDoc.tags.length > 0
                                  ? activeDoc.tags.join(', ')
                                  : 'None'}
                              </strong>
                            </div>
                            {activeDoc.description && (
                              <div style={{ gridColumn: '1 / -1' }}>
                                <span className="sub">Description:</span>{' '}
                                <span>{activeDoc.description}</span>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Processing & Validation Job History */}
                        <div className="sos-doc-section-card">
                          <div className="sos-doc-section-label">
                            <span className="sos-doc-section-kicker">
                              Processing & Validation Job History
                            </span>
                            <span className="sub sos-tabular" style={{ fontSize: 12 }}>
                              {processingJobs.length} run(s)
                            </span>
                          </div>
                          {processingJobs.length === 0 ? (
                            <p className="sub" style={{ margin: 0, fontSize: 13 }}>
                              No processing runs logged yet.
                            </p>
                          ) : (
                            <div className="sos-doc-fact-list">
                              {processingJobs.map((job) => (
                                <div key={job.id} className="sos-doc-fact-row">
                                  <div className="sos-doc-fact-top">
                                    <span className="sos-doc-fact-key sos-tabular">
                                      {job.id} · Stage: {job.stage}
                                    </span>
                                    <StatusTag
                                      status={
                                        job.status === 'completed'
                                          ? 'ok'
                                          : job.status === 'failed'
                                            ? 'off'
                                            : 'wa'
                                      }
                                      label={job.status}
                                    />
                                  </div>
                                  <div
                                    className="sub sos-tabular"
                                    style={{ fontSize: 12, marginTop: 4 }}
                                  >
                                    Model: {job.model} · Tokens: {job.totalTokens} · Latency:{' '}
                                    {job.latencyMs} ms · Started:{' '}
                                    {formatDateTime(job.startedAt || job.createdAt)}
                                  </div>
                                  {job.errorMessage && (
                                    <div
                                      style={{
                                        fontSize: 12,
                                        color: '#991b1b',
                                        marginTop: 4,
                                        fontWeight: 600,
                                      }}
                                    >
                                      Error: {job.errorMessage}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </GlassCard>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* Upload Document Modal */}
      <Modal
        isOpen={uploadOpen}
        onClose={() => {
          if (!uploading) setUploadOpen(false);
        }}
        title="Upload Document for Analysis"
        subtitle="Files are stored privately per organization and processed through extraction, AI analysis, and Knowledge Hub policy validation."
        maxWidth={560}
        footer={
          <>
            <Button
              variant="outline"
              onClick={() => setUploadOpen(false)}
              disabled={uploading}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="sos-doc-upload-form"
              loading={uploading}
              disabled={!uploadFile}
            >
              <Upload size={14} />
              Upload & Analyze
            </Button>
          </>
        }
      >
        <form
          id="sos-doc-upload-form"
          onSubmit={(e) => void handleUploadSubmit(e)}
          style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
        >
          <div
            className={`sos-know-dropzone ${dragOver ? 'drag-over' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const f = e.dataTransfer.files?.[0] ?? null;
              handlePickFile(f);
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept={ACCEPTED_EXTENSIONS}
              style={{ display: 'none' }}
              onChange={(e) => handlePickFile(e.target.files?.[0] ?? null)}
            />
            {uploadFile ? (
              <div className="sos-know-picked-file">
                <FileText size={18} style={{ color: 'var(--p)', flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                  <div
                    style={{
                      fontSize: 13.5,
                      fontWeight: 700,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {uploadFile.name}
                  </div>
                  <div className="sub sos-tabular" style={{ fontSize: 12 }}>
                    {formatFileSize(uploadFile.size)} · {inferClientMimeType(uploadFile)}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setUploadFile(null);
                    if (fileInputRef.current) fileInputRef.current.value = '';
                  }}
                >
                  Change
                </Button>
              </div>
            ) : (
              <>
                <Upload size={22} style={{ color: 'var(--p)' }} />
                <div style={{ fontSize: 13.5, fontWeight: 700 }}>
                  Drop a business file here or browse
                </div>
                <div className="sub" style={{ fontSize: 12 }}>
                  PDF, PNG, JPEG, WebP, TXT, Markdown, CSV, JSON, HTML, XML (max 8 MB)
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => fileInputRef.current?.click()}
                >
                  Choose File
                </Button>
              </>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 180px', gap: 10 }}>
            <Input
              label="Document Title"
              value={uploadTitle}
              onChange={(e) => setUploadTitle(e.target.value)}
              placeholder="e.g., Acme Vendor Master Agreement"
              maxLength={180}
            />
            <div className="sos-field">
              <label className="sos-label" htmlFor="doc-upload-category">
                Category
              </label>
              <select
                id="doc-upload-category"
                className="sos-select"
                value={uploadCategory}
                onChange={(e) =>
                  setUploadCategory(e.target.value as DocumentCategory)
                }
              >
                {CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <Input
            label="Description (optional)"
            value={uploadDescription}
            onChange={(e) => setUploadDescription(e.target.value)}
            placeholder="Context about sender, vendor, or fiscal period"
            maxLength={1000}
          />

          <Input
            label="Validation Focus (optional)"
            value={uploadValidationFocus}
            onChange={(e) => setUploadValidationFocus(e.target.value)}
            placeholder="e.g., Verify Net-30 payment terms and liability cap compliance"
            maxLength={1000}
          />

          <Input
            label="Tags (optional, comma-separated)"
            value={uploadTagsInput}
            onChange={(e) => setUploadTagsInput(e.target.value)}
            placeholder="vendor, q4, procurement"
          />

          {uploadError && (
            <div className="sos-field-error" style={{ fontSize: 13 }}>
              {uploadError}
            </div>
          )}
        </form>
      </Modal>

      {/* Edit Metadata Modal */}
      <Modal
        isOpen={editOpen}
        onClose={() => {
          if (!savingEdit) setEditOpen(false);
        }}
        title="Edit Document Metadata"
        maxWidth={500}
        footer={
          <>
            <Button
              variant="outline"
              onClick={() => setEditOpen(false)}
              disabled={savingEdit}
            >
              Cancel
            </Button>
            <Button type="submit" form="sos-doc-edit-form" loading={savingEdit}>
              Save Changes
            </Button>
          </>
        }
      >
        <form
          id="sos-doc-edit-form"
          onSubmit={(e) => void handleSaveMetadata(e)}
          style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <Input
            label="Title"
            value={editTitle}
            onChange={(e) => setEditTitle(e.target.value)}
            required
            maxLength={180}
          />
          <div className="sos-field">
            <label className="sos-label" htmlFor="doc-edit-category">
              Category
            </label>
            <select
              id="doc-edit-category"
              className="sos-select"
              value={editCategory}
              onChange={(e) => setEditCategory(e.target.value as DocumentCategory)}
            >
              {CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <Input
            label="Description"
            value={editDescription}
            onChange={(e) => setEditDescription(e.target.value)}
            maxLength={1000}
          />
          <Input
            label="Validation Focus"
            value={editValidationFocus}
            onChange={(e) => setEditValidationFocus(e.target.value)}
            maxLength={1000}
          />
          <Input
            label="Tags (comma-separated)"
            value={editTagsInput}
            onChange={(e) => setEditTagsInput(e.target.value)}
          />
          {editError && <div className="sos-field-error">{editError}</div>}
        </form>
      </Modal>

      {/* Publish to Knowledge Hub Modal */}
      <Modal
        isOpen={publishOpen}
        onClose={() => {
          if (!publishing) setPublishOpen(false);
        }}
        title="Publish to Knowledge Hub"
        subtitle="Index this document's verified text and extracted facts as an organization Knowledge Hub reference."
        maxWidth={480}
        footer={
          <>
            <Button
              variant="outline"
              onClick={() => setPublishOpen(false)}
              disabled={publishing}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="sos-doc-publish-form"
              loading={publishing}
              disabled={!publishCollectionId}
            >
              <CheckCircle2 size={14} />
              Publish & Index
            </Button>
          </>
        }
      >
        <form
          id="sos-doc-publish-form"
          onSubmit={(e) => void handlePublishToKnowledge(e)}
          style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          {loadingCollections ? (
            <SkeletonCard lines={2} />
          ) : collections.length === 0 ? (
            <div className="sos-doc-banner-warn" style={{ marginTop: 0 }}>
              <AlertTriangle size={15} />
              <div>
                No active Knowledge Hub collections found. Create a collection in{' '}
                <strong>Knowledge Hub</strong> first.
              </div>
            </div>
          ) : (
            <div className="sos-field">
              <label className="sos-label" htmlFor="doc-publish-collection">
                Target Knowledge Collection
              </label>
              <select
                id="doc-publish-collection"
                className="sos-select"
                value={publishCollectionId}
                onChange={(e) => setPublishCollectionId(e.target.value)}
              >
                {collections.map((col) => (
                  <option key={col.id} value={col.id}>
                    {col.name} ({col.sourceCount} sources)
                  </option>
                ))}
              </select>
            </div>
          )}

          <Input
            label="Knowledge Source Title"
            value={publishTitle}
            onChange={(e) => setPublishTitle(e.target.value)}
            maxLength={180}
          />
          {publishError && <div className="sos-field-error">{publishError}</div>}
        </form>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={confirmDeleteOpen}
        onClose={() => {
          if (!deleting) {
            setConfirmDeleteOpen(false);
            setDeleteTargetDoc(null);
          }
        }}
        title="Delete Document Permanently"
        subtitle="This removes the original stored file, extracted facts, analysis, and processing job records for this organization."
        maxWidth={440}
        footer={
          <>
            <Button
              variant="outline"
              onClick={() => {
                setConfirmDeleteOpen(false);
                setDeleteTargetDoc(null);
              }}
              disabled={deleting}
            >
              Cancel
            </Button>
            <Button onClick={() => void handleDeleteDocument()} loading={deleting}>
              Delete Permanently
            </Button>
          </>
        }
      >
        <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5, color: 'var(--t)' }}>
          Are you sure you want to permanently delete{' '}
          <strong>{deleteTargetDoc?.title || activeDoc?.title}</strong>? This action
          cannot be undone.
        </p>
      </Modal>
    </div>
  );
}
