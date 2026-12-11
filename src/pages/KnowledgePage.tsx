import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  BookOpen,
  CheckCircle2,
  FileText,
  FolderOpen,
  FolderPlus,
  Layers,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  Button,
  EmptyState,
  GlassCard,
  Input,
  Modal,
  PageHeader,
  SkeletonCard,
  StatusTag,
} from '../components/ui';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { ApiClientError, apiClient } from '../lib/api';
import { formatFileSize, readFileAsBase64 } from '../lib/files';
import {
  deleteKnowledgeCollectionInFirestore,
  deleteKnowledgeSourceInFirestore,
  syncKnowledgeCollectionToFirestore,
  syncKnowledgeSourcePackageToFirestore,
} from '../lib/firebase';
import type {
  KnowledgeCollectionRecord,
  KnowledgeDashboardSummary,
  KnowledgeItemStatus,
  KnowledgeProcessingStatus,
  KnowledgeSearchResponse,
  KnowledgeSourceDetailResponse,
  KnowledgeSourceRecord,
  TagStatus,
} from '../types';

type SourceStatusFilter = 'active' | 'archived' | 'all';
type ProcessingFilter = 'all' | KnowledgeProcessingStatus;
type CollectionViewFilter = 'active' | 'archived';
type UploadMode = 'file' | 'note';
type DetailTab = 'overview' | 'metadata' | 'history';

const ACCEPTED_EXTENSIONS = '.txt,.md,.markdown,.csv,.json,.html,.htm,.xml,.pdf,.log';
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

function getProcessingBadge(status: KnowledgeProcessingStatus): {
  tag: TagStatus;
  label: string;
} {
  if (status === 'indexed') return { tag: 'ok', label: 'Indexed' };
  if (status === 'pending') return { tag: 'wa', label: 'Pending' };
  if (status === 'processing') return { tag: 'wa', label: 'Processing' };
  return { tag: 'off', label: 'Failed' };
}

function formatDateTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function renderHighlightedSnippet(snippet: string, query: string): React.ReactNode {
  const terms = Array.from(
    new Set(
      query
        .toLowerCase()
        .split(/[^a-z0-9_-]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2)
    )
  ).slice(0, 6);

  if (terms.length === 0) return snippet;
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const regex = new RegExp(`(${escaped.join('|')})`, 'gi');
  const parts = snippet.split(regex);

  return parts.map((part, idx) => {
    const isMatch = terms.some((t) => part.toLowerCase() === t);
    if (!isMatch) return <React.Fragment key={idx}>{part}</React.Fragment>;
    return (
      <mark key={idx} className="sos-know-mark">
        {part}
      </mark>
    );
  });
}

export function KnowledgePage() {
  const { activeBundle, activeOrganizationId, setCreateModalOpen } = useWorkspace();

  const [loadingOverview, setLoadingOverview] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pageNotice, setPageNotice] = useState<string | null>(null);

  const [summary, setSummary] = useState<KnowledgeDashboardSummary | null>(null);
  const [collections, setCollections] = useState<KnowledgeCollectionRecord[]>([]);
  const [sources, setSources] = useState<KnowledgeSourceRecord[]>([]);

  const [collectionTab, setCollectionTab] = useState<CollectionViewFilter>('active');
  const [selectedCollectionId, setSelectedCollectionId] = useState<string>('all');
  const [sourceStatusFilter, setSourceStatusFilter] =
    useState<SourceStatusFilter>('active');
  const [processingFilter, setProcessingFilter] = useState<ProcessingFilter>('all');

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchCollectionScope, setSearchCollectionScope] = useState<string>('all');
  const [searching, setSearching] = useState(false);
  const [searchResult, setSearchResult] = useState<KnowledgeSearchResponse | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Create/Edit collection modals
  const [createColOpen, setCreateColOpen] = useState(false);
  const [colNameInput, setColNameInput] = useState('');
  const [colDescInput, setColDescInput] = useState('');
  const [savingCol, setSavingCol] = useState(false);
  const [colFormError, setColFormError] = useState<string | null>(null);

  const [editColTarget, setEditColTarget] =
    useState<KnowledgeCollectionRecord | null>(null);
  const [editColName, setEditColName] = useState('');
  const [editColDesc, setEditColDesc] = useState('');
  const [editColBusy, setEditColBusy] = useState(false);
  const [editColError, setEditColError] = useState<string | null>(null);
  const [confirmDeleteCol, setConfirmDeleteCol] = useState(false);

  // Upload modal
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadMode, setUploadMode] = useState<UploadMode>('file');
  const [uploadCollectionId, setUploadCollectionId] = useState('');
  const [inlineNewColName, setInlineNewColName] = useState('');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadNoteFileName, setUploadNoteFileName] = useState('company-sop.md');
  const [uploadNoteContent, setUploadNoteContent] = useState('');
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadDescription, setUploadDescription] = useState('');
  const [uploadTagsInput, setUploadTagsInput] = useState('');
  const [uploadProcessNow, setUploadProcessNow] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragOverUpload, setDragOverUpload] = useState(false);
  const filePickerRef = useRef<HTMLInputElement>(null);

  // Source Detail Modal
  const [detailSourceId, setDetailSourceId] = useState<string | null>(null);
  const [detailData, setDetailData] = useState<KnowledgeSourceDetailResponse | null>(
    null
  );
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailTab, setDetailTab] = useState<DetailTab>('overview');
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailNotice, setDetailNotice] = useState<string | null>(null);
  const [reprocessing, setReprocessing] = useState(false);
  const [savingSourceMeta, setSavingSourceMeta] = useState(false);
  const [confirmDeleteSource, setConfirmDeleteSource] = useState(false);
  const [deletingSource, setDeletingSource] = useState(false);

  // Source metadata form drafts
  const [metaTitle, setMetaTitle] = useState('');
  const [metaDescription, setMetaDescription] = useState('');
  const [metaTags, setMetaTags] = useState('');
  const [metaCollectionId, setMetaCollectionId] = useState('');

  const orgId = activeBundle?.organization.id || null;

  const collectionMap = useMemo(() => {
    const map = new Map<string, KnowledgeCollectionRecord>();
    for (const c of collections) {
      map.set(c.id, c);
    }
    return map;
  }, [collections]);

  const activeCollections = useMemo(
    () => collections.filter((c) => c.status === 'active'),
    [collections]
  );

  const displayedCollections = useMemo(
    () => collections.filter((c) => c.status === collectionTab),
    [collections, collectionTab]
  );

  const loadOverview = useCallback(async () => {
    if (!orgId) {
      setLoadingOverview(false);
      setSummary(null);
      setCollections([]);
      setSources([]);
      return;
    }

    setLoadingOverview(true);
    setPageError(null);
    try {
      const res = await apiClient.knowledge.overview(orgId);
      setSummary(res.summary);
      setCollections(res.collections);
      setSources(res.sources);
    } catch (err) {
      setPageError(
        err instanceof ApiClientError || err instanceof Error
          ? err.message
          : 'Unable to load Knowledge Hub.'
      );
    } finally {
      setLoadingOverview(false);
    }
  }, [orgId]);

  useEffect(() => {
    setSelectedCollectionId('all');
    setSearchQuery('');
    setSearchResult(null);
    setSearchError(null);
    setDetailSourceId(null);
    setDetailData(null);
    setPageNotice(null);
    void loadOverview();
  }, [loadOverview]);

  const openSourceDetail = useCallback(
    async (sourceId: string, initialTab: DetailTab = 'overview') => {
      if (!orgId) return;
      setDetailSourceId(sourceId);
      setDetailTab(initialTab);
      setDetailError(null);
      setDetailNotice(null);
      setConfirmDeleteSource(false);
      setLoadingDetail(true);
      try {
        const res = await apiClient.knowledge.getSource(orgId, sourceId);
        setDetailData(res);
        setMetaTitle(res.source.title);
        setMetaDescription(res.source.description);
        setMetaTags(res.source.tags.join(', '));
        setMetaCollectionId(res.source.collectionId);
      } catch (err) {
        setDetailError(
          err instanceof Error ? err.message : 'Unable to load source details.'
        );
      } finally {
        setLoadingDetail(false);
      }
    },
    [orgId]
  );

  const handleSearchSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!orgId) return;
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResult(null);
      setSearchError(null);
      return;
    }
    setSearching(true);
    setSearchError(null);
    try {
      const res = await apiClient.knowledge.search({
        organizationId: orgId,
        q: trimmed,
        collectionId:
          searchCollectionScope === 'all' ? undefined : searchCollectionScope,
        limit: 10,
      });
      setSearchResult(res);
    } catch (err) {
      setSearchError(
        err instanceof Error ? err.message : 'Knowledge search failed.'
      );
    } finally {
      setSearching(false);
    }
  };

  const handleOpenCreateCollection = () => {
    setColNameInput('');
    setColDescInput('');
    setColFormError(null);
    setCreateColOpen(true);
  };

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId) return;
    const trimmed = colNameInput.trim();
    if (!trimmed) {
      setColFormError('Collection name is required.');
      return;
    }

    setSavingCol(true);
    setColFormError(null);
    try {
      const { collection } = await apiClient.knowledge.createCollection({
        organizationId: orgId,
        name: trimmed,
        description: colDescInput.trim(),
      });
      void syncKnowledgeCollectionToFirestore(collection).catch(() => {});
      setCreateColOpen(false);
      setCollectionTab('active');
      setSelectedCollectionId(collection.id);
      setPageNotice(`Collection "${collection.name}" created.`);
      await loadOverview();
    } catch (err) {
      setColFormError(
        err instanceof Error ? err.message : 'Failed to create collection.'
      );
    } finally {
      setSavingCol(false);
    }
  };

  const handleOpenEditCollection = (col: KnowledgeCollectionRecord) => {
    setEditColTarget(col);
    setEditColName(col.name);
    setEditColDesc(col.description);
    setEditColError(null);
    setConfirmDeleteCol(false);
  };

  const handleSaveEditCollection = async (
    e: React.FormEvent,
    overrideStatus?: KnowledgeItemStatus
  ) => {
    e.preventDefault();
    if (!orgId || !editColTarget) return;
    const trimmed = editColName.trim();
    if (!trimmed) {
      setEditColError('Collection name cannot be empty.');
      return;
    }

    setEditColBusy(true);
    setEditColError(null);
    try {
      const { collection } = await apiClient.knowledge.updateCollection(
        editColTarget.id,
        {
          organizationId: orgId,
          name: trimmed,
          description: editColDesc.trim(),
          status: overrideStatus,
        }
      );
      void syncKnowledgeCollectionToFirestore(collection).catch(() => {});
      setEditColTarget(null);
      setPageNotice(
        overrideStatus
          ? `Collection "${collection.name}" ${overrideStatus === 'archived' ? 'archived' : 'restored'}.`
          : `Collection "${collection.name}" updated.`
      );
      await loadOverview();
    } catch (err) {
      setEditColError(
        err instanceof Error ? err.message : 'Unable to update collection.'
      );
    } finally {
      setEditColBusy(false);
    }
  };

  const handleDeleteCollection = async () => {
    if (!orgId || !editColTarget) return;
    setEditColBusy(true);
    setEditColError(null);
    try {
      await apiClient.knowledge.deleteCollection(orgId, editColTarget.id);
      void deleteKnowledgeCollectionInFirestore(orgId, editColTarget.id).catch(
        () => {}
      );
      if (selectedCollectionId === editColTarget.id) {
        setSelectedCollectionId('all');
      }
      const deletedName = editColTarget.name;
      setEditColTarget(null);
      setPageNotice(`Collection "${deletedName}" deleted.`);
      await loadOverview();
    } catch (err) {
      setEditColError(
        err instanceof Error ? err.message : 'Unable to delete collection.'
      );
    } finally {
      setEditColBusy(false);
    }
  };

  const handleOpenUploadModal = () => {
    const defaultColId =
      selectedCollectionId !== 'all' &&
      activeCollections.some((c) => c.id === selectedCollectionId)
        ? selectedCollectionId
        : activeCollections[0]?.id || '';

    setUploadCollectionId(defaultColId);
    setInlineNewColName('');
    setUploadFile(null);
    setUploadMode('file');
    setUploadNoteFileName('company-reference.md');
    setUploadNoteContent('');
    setUploadTitle('');
    setUploadDescription('');
    setUploadTagsInput('');
    setUploadProcessNow(true);
    setUploadError(null);
    setUploadOpen(true);
  };

  const handleSelectUploadFile = (file: File | null) => {
    if (!file) return;
    if (file.size <= 0) {
      setUploadError(`"${file.name}" is empty.`);
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setUploadError(
        `"${file.name}" exceeds the ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB Knowledge Hub upload limit.`
      );
      return;
    }
    setUploadError(null);
    setUploadFile(file);
    if (!uploadTitle.trim()) {
      setUploadTitle(
        file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim()
      );
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId) return;

    setUploading(true);
    setUploadError(null);

    try {
      let targetCollectionId = uploadCollectionId;
      if (!targetCollectionId) {
        const newColName = inlineNewColName.trim();
        if (!newColName) {
          setUploadError('Select an active collection or enter a new collection name.');
          setUploading(false);
          return;
        }
        const { collection } = await apiClient.knowledge.createCollection({
          organizationId: orgId,
          name: newColName,
          description: '',
        });
        void syncKnowledgeCollectionToFirestore(collection).catch(() => {});
        targetCollectionId = collection.id;
      }

      const tags = uploadTagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 12);

      let result;
      if (uploadMode === 'file') {
        if (!uploadFile) {
          setUploadError('Choose a file to upload.');
          setUploading(false);
          return;
        }
        const base64Data = await readFileAsBase64(uploadFile);
        result = await apiClient.knowledge.uploadSource({
          organizationId: orgId,
          collectionId: targetCollectionId,
          title: uploadTitle.trim() || undefined,
          description: uploadDescription.trim(),
          tags,
          fileName: uploadFile.name,
          mimeType: uploadFile.type || 'application/octet-stream',
          base64Data,
          processImmediately: uploadProcessNow,
        });
      } else {
        if (!uploadNoteContent.trim()) {
          setUploadError('Enter reference note content before saving.');
          setUploading(false);
          return;
        }
        const safeFileName = (uploadNoteFileName.trim() || 'company-reference.md').endsWith(
          '.md'
        )
          ? uploadNoteFileName.trim() || 'company-reference.md'
          : `${uploadNoteFileName.trim() || 'company-reference'}.md`;

        result = await apiClient.knowledge.uploadSource({
          organizationId: orgId,
          collectionId: targetCollectionId,
          title: uploadTitle.trim() || undefined,
          description: uploadDescription.trim(),
          tags,
          fileName: safeFileName,
          mimeType: 'text/markdown',
          textContent: uploadNoteContent,
          processImmediately: uploadProcessNow,
        });
      }

      void syncKnowledgeSourcePackageToFirestore({
        source: result.source,
        collection: result.collection,
        processingJob: result.processingJob,
        chunks: result.chunks,
        replaceChunks: false,
      }).catch(() => {});

      setUploadOpen(false);
      setSelectedCollectionId(result.collection.id);

      if (result.source.processingStatus === 'indexed') {
        setPageNotice(
          `"${result.source.title}" uploaded and indexed (${result.source.chunkCount} searchable chunks).`
        );
      } else if (result.source.processingStatus === 'pending') {
        setPageNotice(
          `"${result.source.title}" saved in Pending state. Open the source to index it when ready.`
        );
      } else {
        setPageNotice(
          `"${result.source.title}" was stored, but extraction failed: ${result.source.errorMessage}`
        );
      }

      await loadOverview();
      void openSourceDetail(result.source.id, 'overview');
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Failed to upload knowledge material.'
      );
    } finally {
      setUploading(false);
    }
  };

  const handleSaveSourceMetadata = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId || !detailData) return;
    const trimmedTitle = metaTitle.trim();
    if (!trimmedTitle) {
      setDetailError('Source title cannot be empty.');
      return;
    }

    setSavingSourceMeta(true);
    setDetailError(null);
    setDetailNotice(null);

    try {
      const tags = metaTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 12);

      const { source } = await apiClient.knowledge.updateSource(detailData.source.id, {
        organizationId: orgId,
        title: trimmedTitle,
        description: metaDescription.trim(),
        tags,
        collectionId: metaCollectionId || undefined,
      });

      void syncKnowledgeSourcePackageToFirestore({
        source,
      }).catch(() => {});

      setDetailNotice('Source metadata saved.');
      await Promise.all([
        openSourceDetail(source.id, 'metadata'),
        loadOverview(),
      ]);
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : 'Unable to save source metadata.'
      );
    } finally {
      setSavingSourceMeta(false);
    }
  };

  const handleToggleArchiveSource = async () => {
    if (!orgId || !detailData) return;
    const nextStatus: KnowledgeItemStatus =
      detailData.source.status === 'archived' ? 'active' : 'archived';
    setSavingSourceMeta(true);
    setDetailError(null);
    setDetailNotice(null);
    try {
      const { source } = await apiClient.knowledge.updateSource(detailData.source.id, {
        organizationId: orgId,
        status: nextStatus,
      });
      void syncKnowledgeSourcePackageToFirestore({ source }).catch(() => {});
      setDetailNotice(
        nextStatus === 'archived'
          ? 'Source archived. Archived items are excluded from search and AI retrieval.'
          : 'Source restored to active library.'
      );
      await Promise.all([
        openSourceDetail(source.id, 'overview'),
        loadOverview(),
      ]);
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : 'Failed to update source archive state.'
      );
    } finally {
      setSavingSourceMeta(false);
    }
  };

  const handleReprocessSource = async () => {
    if (!orgId || !detailData) return;
    setReprocessing(true);
    setDetailError(null);
    setDetailNotice(null);
    try {
      const res = await apiClient.knowledge.reprocessSource(
        orgId,
        detailData.source.id
      );
      void syncKnowledgeSourcePackageToFirestore({
        source: res.source,
        collection: res.collection,
        processingJob: res.processingJob,
        chunks: res.chunks,
        replaceChunks: true,
      }).catch(() => {});

      if (res.source.processingStatus === 'indexed') {
        setDetailNotice(
          `Reprocessed successfully: ${res.source.chunkCount} searchable chunks indexed.`
        );
      } else {
        setDetailError(
          res.source.errorMessage || 'Reprocessing did not yield indexable text.'
        );
      }

      await Promise.all([
        openSourceDetail(res.source.id, 'overview'),
        loadOverview(),
      ]);
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : 'Failed to reprocess knowledge source.'
      );
    } finally {
      setReprocessing(false);
    }
  };

  const handleDeleteSource = async () => {
    if (!orgId || !detailData) return;
    setDeletingSource(true);
    setDetailError(null);
    try {
      const targetId = detailData.source.id;
      const targetTitle = detailData.source.title;
      await apiClient.knowledge.deleteSource(orgId, targetId);
      void deleteKnowledgeSourceInFirestore(orgId, targetId).catch(() => {});
      setDetailSourceId(null);
      setDetailData(null);
      setPageNotice(`Deleted "${targetTitle}" and its indexed chunks.`);
      await loadOverview();
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : 'Failed to delete source.'
      );
    } finally {
      setDeletingSource(false);
    }
  };

  const filteredSources = useMemo(() => {
    return sources.filter((src) => {
      if (selectedCollectionId !== 'all' && src.collectionId !== selectedCollectionId) {
        return false;
      }
      if (sourceStatusFilter !== 'all' && src.status !== sourceStatusFilter) {
        return false;
      }
      if (processingFilter !== 'all' && src.processingStatus !== processingFilter) {
        return false;
      }
      return true;
    });
  }, [sources, selectedCollectionId, sourceStatusFilter, processingFilter]);

  if (!activeBundle) {
    return (
      <div>
        <PageHeader
          title="Knowledge Hub"
          subtitle="Private company policies, SOPs, and reference knowledge with source citations."
        />
        <EmptyState
          icon={<BookOpen size={22} />}
          title="Select or create a Company Workspace"
          description="Knowledge Hub libraries are strictly isolated per organization so company documents never leak across tenants."
          actionLabel="Create company workspace"
          onAction={() => setCreateModalOpen(true)}
        />
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="Knowledge Hub"
        subtitle={`Private knowledge base for ${activeBundle.organization.name}. Searchable by AI Workspace and Specialist Agents with verified source attribution.`}
        actions={
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <Button
              variant="outline"
              size="sm"
              onClick={handleOpenCreateCollection}
              disabled={loadingOverview}
            >
              <FolderPlus size={14} />
              New collection
            </Button>
            <Button size="sm" onClick={handleOpenUploadModal} disabled={loadingOverview}>
              <Upload size={14} />
              Upload material
            </Button>
          </div>
        }
      />

      {pageNotice && (
        <div className="sos-int-notice-banner" role="status">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <CheckCircle2 size={15} />
            <span>{pageNotice}</span>
          </span>
          <button
            type="button"
            className="sos-mini-icon-btn"
            onClick={() => setPageNotice(null)}
            aria-label="Dismiss notice"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {pageError && (
        <div className="sos-ai-error-banner" style={{ margin: '0 0 16px' }} role="alert">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <AlertCircle size={15} />
            <span>{pageError}</span>
          </span>
          <Button variant="outline" size="sm" onClick={() => void loadOverview()}>
            <RefreshCw size={13} />
            Retry
          </Button>
        </div>
      )}

      {loadingOverview && !summary ? (
        <div className="stack">
          <SkeletonCard lines={2} />
          <div className="sos-know-layout">
            <SkeletonCard lines={5} />
            <SkeletonCard lines={6} />
          </div>
        </div>
      ) : (
        <div className="stack">
          <GlassCard>
            <div className="ch">
              <h2 className="sos-h2">Knowledge Overview</h2>
              <span className="sos-agent-meta-inline sos-tabular">
                {formatFileSize(summary?.totalSizeBytes || 0)} stored
              </span>
            </div>
            <div className="sos-agent-stat-grid">
              <div className="sos-agent-stat-cell">
                <small>Active collections</small>
                <strong className="sos-tabular">
                  {summary?.activeCollections ?? 0}
                </strong>
              </div>
              <div className="sos-agent-stat-cell">
                <small>Indexed sources</small>
                <strong className="sos-tabular">{summary?.indexedSources ?? 0}</strong>
              </div>
              <div className="sos-agent-stat-cell">
                <small>Pending / failed</small>
                <strong className="sos-tabular">
                  {(summary?.processingOrPendingSources ?? 0) +
                    (summary?.failedSources ?? 0)}
                </strong>
              </div>
              <div className="sos-agent-stat-cell">
                <small>Searchable chunks</small>
                <strong className="sos-tabular">{summary?.totalChunks ?? 0}</strong>
              </div>
            </div>
          </GlassCard>

          <div className="sos-know-layout">
            <GlassCard className="sos-know-sidebar">
              <div className="ch">
                <h2 className="sos-h2">Collections</h2>
                <button
                  type="button"
                  onClick={handleOpenCreateCollection}
                  title="Create collection"
                >
                  + New
                </button>
              </div>

              <div
                className="sos-agent-segmented"
                style={{ width: '100%', marginBottom: 12 }}
              >
                <button
                  type="button"
                  className={`sos-agent-seg-btn ${collectionTab === 'active' ? 'on' : ''}`}
                  style={{ flex: 1 }}
                  onClick={() => setCollectionTab('active')}
                >
                  Active ({collections.filter((c) => c.status === 'active').length})
                </button>
                <button
                  type="button"
                  className={`sos-agent-seg-btn ${collectionTab === 'archived' ? 'on' : ''}`}
                  style={{ flex: 1 }}
                  onClick={() => setCollectionTab('archived')}
                >
                  Archived ({collections.filter((c) => c.status === 'archived').length})
                </button>
              </div>

              {collectionTab === 'active' && (
                <button
                  type="button"
                  className={`sos-know-col-item ${selectedCollectionId === 'all' ? 'on' : ''}`}
                  onClick={() => setSelectedCollectionId('all')}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="sos-know-col-name">All collections</div>
                    <small className="sos-know-col-desc">
                      View all materials across workspace
                    </small>
                  </div>
                  <span className="sos-know-count sos-tabular">{sources.length}</span>
                </button>
              )}

              {displayedCollections.length === 0 ? (
                <div style={{ padding: '18px 8px', textAlign: 'center' }}>
                  <p className="sub" style={{ margin: '0 0 10px' }}>
                    {collectionTab === 'active'
                      ? 'No collections yet. Group policies, playbooks, or vendor docs by topic.'
                      : 'No archived collections.'}
                  </p>
                  {collectionTab === 'active' && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleOpenCreateCollection}
                    >
                      Create first collection
                    </Button>
                  )}
                </div>
              ) : (
                <div className="sos-know-col-list">
                  {displayedCollections.map((col) => {
                    const isSelected = selectedCollectionId === col.id;
                    return (
                      <div
                        key={col.id}
                        className={`sos-know-col-item ${isSelected ? 'on' : ''}`}
                      >
                        <button
                          type="button"
                          className="sos-know-col-select"
                          onClick={() => setSelectedCollectionId(col.id)}
                        >
                          <div className="sos-know-col-name">{col.name}</div>
                          {col.description && (
                            <small className="sos-know-col-desc">{col.description}</small>
                          )}
                        </button>
                        <div className="sos-know-col-right">
                          <span className="sos-know-count sos-tabular">
                            {col.sourceCount}
                          </span>
                          <button
                            type="button"
                            className="sos-mini-icon-btn"
                            aria-label={`Edit ${col.name}`}
                            onClick={() => handleOpenEditCollection(col)}
                          >
                            <Pencil size={13} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </GlassCard>

            <div className="stack">
              <GlassCard>
                <div className="ch">
                  <h2 className="sos-h2">Search Company Knowledge</h2>
                  {searchResult && (
                    <span className="sos-agent-meta-inline sos-tabular">
                      {searchResult.hits.length} match
                      {searchResult.hits.length === 1 ? '' : 'es'} across{' '}
                      {searchResult.indexedSourceCount} indexed source
                      {searchResult.indexedSourceCount === 1 ? '' : 's'}
                    </span>
                  )}
                </div>

                <form className="sos-know-search-bar" onSubmit={(e) => void handleSearchSubmit(e)}>
                  <div className="sos-input-wrap" style={{ flex: 1 }}>
                    <Search size={15} style={{ color: 'var(--t2)', flexShrink: 0 }} />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search SOPs, return policies, SLAs, vendor terms…"
                      aria-label="Search company knowledge"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        className="sos-mini-icon-btn"
                        aria-label="Clear search"
                        onClick={() => {
                          setSearchQuery('');
                          setSearchResult(null);
                          setSearchError(null);
                        }}
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>

                  <div className="sos-input-wrap sos-know-scope-select">
                    <select
                      aria-label="Search collection scope"
                      value={searchCollectionScope}
                      onChange={(e) => setSearchCollectionScope(e.target.value)}
                    >
                      <option value="all">All active collections</option>
                      {activeCollections.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <Button type="submit" size="sm" loading={searching} disabled={searching}>
                    Search
                  </Button>
                </form>

                {searchError && (
                  <div className="sos-ai-inline-error" role="alert">
                    <AlertCircle size={14} />
                    <span>{searchError}</span>
                  </div>
                )}

                {searchResult && (
                  <div className="sos-know-search-results">
                    {searchResult.pendingOrFailedExcludedCount > 0 && (
                      <div className="sos-int-warn-banner" style={{ margin: '10px 0 6px' }}>
                        <AlertCircle size={14} />
                        <span>
                          {searchResult.pendingOrFailedExcludedCount} pending, processing,
                          or failed source
                          {searchResult.pendingOrFailedExcludedCount === 1 ? '' : 's'} excluded
                          from search until indexing succeeds.
                        </span>
                      </div>
                    )}

                    {searchResult.hits.length === 0 ? (
                      <div style={{ padding: '14px 4px 2px', fontSize: 13, color: 'var(--t2)' }}>
                        No indexed passages matched &ldquo;{searchResult.query}&rdquo;.
                        Try broader keywords or check that your reference file completed indexing.
                      </div>
                    ) : (
                      <div className="sos-know-hit-list">
                        {searchResult.hits.map((hit) => (
                          <div key={hit.chunkId} className="row sos-know-hit-row">
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div className="sos-know-hit-head">
                                <strong>{hit.sourceTitle}</strong>
                                <span className="sos-orch-badge">
                                  {hit.collectionName}
                                </span>
                                <span className="sos-orch-badge sos-tabular">
                                  Chunk #{hit.chunkIndex + 1}
                                </span>
                              </div>
                              <p className="sos-know-hit-snippet">
                                {renderHighlightedSnippet(hit.snippet, searchResult.query)}
                              </p>
                              <small>{hit.fileName}</small>
                            </div>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => void openSourceDetail(hit.sourceId, 'overview')}
                            >
                              Open
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </GlassCard>

              <GlassCard>
                <div className="ch" style={{ flexWrap: 'wrap' }}>
                  <div>
                    <h2 className="sos-h2">
                      {selectedCollectionId === 'all'
                        ? 'Knowledge Sources'
                        : collectionMap.get(selectedCollectionId)?.name || 'Knowledge Sources'}
                    </h2>
                  </div>

                  <div className="sos-know-filters">
                    <div className="sos-agent-segmented">
                      {(['active', 'archived', 'all'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          className={`sos-agent-seg-btn ${sourceStatusFilter === st ? 'on' : ''}`}
                          onClick={() => setSourceStatusFilter(st)}
                        >
                          {st === 'active'
                            ? 'Active'
                            : st === 'archived'
                            ? 'Archived'
                            : 'All'}
                        </button>
                      ))}
                    </div>

                    <div className="sos-input-wrap" style={{ padding: '5px 10px' }}>
                      <select
                        aria-label="Filter by processing status"
                        value={processingFilter}
                        onChange={(e) =>
                          setProcessingFilter(e.target.value as ProcessingFilter)
                        }
                        style={{ fontSize: 12.5 }}
                      >
                        <option value="all">All statuses</option>
                        <option value="indexed">Indexed</option>
                        <option value="pending">Pending</option>
                        <option value="processing">Processing</option>
                        <option value="failed">Failed</option>
                      </select>
                    </div>
                  </div>
                </div>

                {filteredSources.length === 0 ? (
                  <EmptyState
                    icon={<FileText size={20} />}
                    title={
                      sources.length === 0
                        ? 'No reference materials uploaded yet'
                        : 'No sources match these filters'
                    }
                    description={
                      sources.length === 0
                        ? 'Upload company policies, SOPs, product manuals, or reference notes to power grounded AI citations.'
                        : 'Adjust collection, archive, or processing filters to see other materials.'
                    }
                    actionLabel={
                      sources.length === 0 ? 'Upload first material' : 'Reset filters'
                    }
                    onAction={
                      sources.length === 0
                        ? handleOpenUploadModal
                        : () => {
                            setSelectedCollectionId('all');
                            setSourceStatusFilter('active');
                            setProcessingFilter('all');
                          }
                    }
                  />
                ) : (
                  <div>
                    {filteredSources.map((src) => {
                      const badge = getProcessingBadge(src.processingStatus);
                      const colName =
                        collectionMap.get(src.collectionId)?.name || 'Collection';
                      return (
                        <div
                          key={src.id}
                          className="row sos-know-source-row"
                          role="button"
                          tabIndex={0}
                          onClick={() => void openSourceDetail(src.id, 'overview')}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              void openSourceDetail(src.id, 'overview');
                            }
                          }}
                        >
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div className="sos-know-source-title-row">
                              <span className="sos-know-source-title">{src.title}</span>
                              <StatusTag status={badge.tag} label={badge.label} />
                              {src.status === 'archived' && (
                                <StatusTag status="off" label="Archived" />
                              )}
                            </div>

                            {src.description && (
                              <div className="sos-know-source-desc">
                                {src.description}
                              </div>
                            )}

                            <div className="sos-agent-meta-line" style={{ marginTop: 4 }}>
                              <span>{colName}</span>
                              <span aria-hidden="true">·</span>
                              <span>{src.fileName}</span>
                              <span aria-hidden="true">·</span>
                              <span className="sos-tabular">
                                {formatFileSize(src.sizeBytes)}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="sos-tabular">
                                {src.chunkCount} chunk{src.chunkCount === 1 ? '' : 's'}
                              </span>
                              {src.tags.length > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{src.tags.join(', ')}</span>
                                </>
                              )}
                              <span aria-hidden="true">·</span>
                              <span>Updated {formatDateTime(src.updatedAt)}</span>
                            </div>

                            {src.processingStatus === 'failed' && src.errorMessage && (
                              <div className="sos-know-source-err">
                                {src.errorMessage}
                              </div>
                            )}
                          </div>

                          <span className="sos-agent-expand-cue">Inspect</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </GlassCard>
            </div>
          </div>
        </div>
      )}

      {/* Create Collection Modal */}
      <Modal
        isOpen={createColOpen}
        onClose={() => !savingCol && setCreateColOpen(false)}
        title="New knowledge collection"
        subtitle="Organize reference documents by department, policy area, or domain."
      >
        <form onSubmit={(e) => void handleCreateCollection(e)} className="stack">
          <Input
            label="Collection name"
            value={colNameInput}
            onChange={(e) => setColNameInput(e.target.value)}
            placeholder="Example: HR Policies, Vendor SLAs, Support Playbooks"
            maxLength={120}
            required
          />
          <div className="sos-field">
            <label className="sos-label" htmlFor="col-desc-input">
              Description (optional)
            </label>
            <div className="sos-input-wrap">
              <textarea
                id="col-desc-input"
                rows={3}
                value={colDescInput}
                onChange={(e) => setColDescInput(e.target.value)}
                placeholder="What kinds of reference materials belong here?"
                maxLength={600}
              />
            </div>
          </div>

          {colFormError && <div className="sos-field-error">{colFormError}</div>}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button
              type="button"
              variant="outline"
              onClick={() => setCreateColOpen(false)}
              disabled={savingCol}
            >
              Cancel
            </Button>
            <Button type="submit" loading={savingCol} disabled={savingCol}>
              Create collection
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit Collection Modal */}
      <Modal
        isOpen={Boolean(editColTarget)}
        onClose={() => !editColBusy && setEditColTarget(null)}
        title="Edit collection"
        subtitle={
          editColTarget
            ? `${editColTarget.sourceCount} source${editColTarget.sourceCount === 1 ? '' : 's'} assigned`
            : undefined
        }
      >
        {editColTarget && (
          <form onSubmit={(e) => void handleSaveEditCollection(e)} className="stack">
            <Input
              label="Collection name"
              value={editColName}
              onChange={(e) => setEditColName(e.target.value)}
              maxLength={120}
              required
            />
            <div className="sos-field">
              <label className="sos-label" htmlFor="edit-col-desc">
                Description
              </label>
              <div className="sos-input-wrap">
                <textarea
                  id="edit-col-desc"
                  rows={3}
                  value={editColDesc}
                  onChange={(e) => setEditColDesc(e.target.value)}
                  maxLength={600}
                />
              </div>
            </div>

            {editColError && <div className="sos-field-error">{editColError}</div>}

            {confirmDeleteCol ? (
              <div className="sos-ai-inline-error" style={{ justifyContent: 'space-between' }}>
                <span>Delete this collection permanently?</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setConfirmDeleteCol(false)}
                    disabled={editColBusy}
                  >
                    Keep
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void handleDeleteCollection()}
                    loading={editColBusy}
                    disabled={editColBusy}
                  >
                    Confirm delete
                  </Button>
                </div>
              </div>
            ) : (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexWrap: 'wrap',
                  paddingTop: 6,
                }}
              >
                <div style={{ display: 'flex', gap: 8 }}>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={(e) =>
                      void handleSaveEditCollection(
                        e,
                        editColTarget.status === 'archived' ? 'active' : 'archived'
                      )
                    }
                    disabled={editColBusy}
                  >
                    {editColTarget.status === 'archived' ? (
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
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setConfirmDeleteCol(true)}
                    disabled={editColBusy}
                  >
                    <Trash2 size={14} />
                    Delete
                  </Button>
                </div>

                <div style={{ display: 'flex', gap: 8 }}>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setEditColTarget(null)}
                    disabled={editColBusy}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" loading={editColBusy} disabled={editColBusy}>
                    Save changes
                  </Button>
                </div>
              </div>
            )}
          </form>
        )}
      </Modal>

      {/* Upload Reference Material Modal */}
      <Modal
        isOpen={uploadOpen}
        onClose={() => !uploading && setUploadOpen(false)}
        title="Upload reference material"
        subtitle="Add company policies, guides, or datasets to your private Knowledge Hub."
        maxWidth={560}
      >
        <form onSubmit={(e) => void handleUploadSubmit(e)} className="stack">
          <div className="sos-agent-segmented" style={{ alignSelf: 'flex-start' }}>
            <button
              type="button"
              className={`sos-agent-seg-btn ${uploadMode === 'file' ? 'on' : ''}`}
              onClick={() => setUploadMode('file')}
              disabled={uploading}
            >
              Upload file
            </button>
            <button
              type="button"
              className={`sos-agent-seg-btn ${uploadMode === 'note' ? 'on' : ''}`}
              onClick={() => setUploadMode('note')}
              disabled={uploading}
            >
              Write reference note
            </button>
          </div>

          {activeCollections.length > 0 ? (
            <div className="sos-field">
              <label className="sos-label" htmlFor="upload-collection-select">
                Target collection
              </label>
              <div className="sos-input-wrap">
                <select
                  id="upload-collection-select"
                  value={uploadCollectionId}
                  onChange={(e) => setUploadCollectionId(e.target.value)}
                  disabled={uploading}
                  required
                >
                  {activeCollections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : (
            <Input
              label="New collection name"
              value={inlineNewColName}
              onChange={(e) => setInlineNewColName(e.target.value)}
              placeholder="Example: Company Policies"
              hint="No active collection exists yet—this creates one automatically."
              required
            />
          )}

          {uploadMode === 'file' ? (
            <div className="sos-field">
              <span className="sos-label">Reference file (up to 5 MB)</span>
              <div
                className={`sos-know-dropzone ${dragOverUpload ? 'drag-over' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverUpload(true);
                }}
                onDragLeave={() => setDragOverUpload(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverUpload(false);
                  const f = e.dataTransfer.files?.[0] || null;
                  handleSelectUploadFile(f);
                }}
              >
                <input
                  ref={filePickerRef}
                  type="file"
                  accept={ACCEPTED_EXTENSIONS}
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    handleSelectUploadFile(e.target.files?.[0] || null);
                    e.target.value = '';
                  }}
                />
                {uploadFile ? (
                  <div className="sos-know-picked-file">
                    <FileText size={18} style={{ color: 'var(--p)', flexShrink: 0 }} />
                    <div style={{ minWidth: 0, flex: 1, textAlign: 'left' }}>
                      <div style={{ fontWeight: 700, fontSize: 13 }}>{uploadFile.name}</div>
                      <small style={{ color: 'var(--t2)' }}>
                        {formatFileSize(uploadFile.size)} ·{' '}
                        {uploadFile.type || 'application/octet-stream'}
                      </small>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => filePickerRef.current?.click()}
                      disabled={uploading}
                    >
                      Change
                    </Button>
                  </div>
                ) : (
                  <>
                    <Upload size={20} style={{ color: 'var(--p)' }} />
                    <div style={{ fontWeight: 600, fontSize: 13 }}>
                      Drop a file here or browse from your device
                    </div>
                    <small style={{ color: 'var(--t2)' }}>
                      Plain text, Markdown, CSV, JSON, HTML, XML, or uncompressed PDF text.
                      Scanned/compressed PDFs fail honestly until full Document Intelligence.
                    </small>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => filePickerRef.current?.click()}
                      disabled={uploading}
                    >
                      Choose file
                    </Button>
                  </>
                )}
              </div>
            </div>
          ) : (
            <>
              <Input
                label="Reference filename"
                value={uploadNoteFileName}
                onChange={(e) => setUploadNoteFileName(e.target.value)}
                placeholder="refund-policy.md"
                maxLength={120}
              />
              <div className="sos-field">
                <label className="sos-label" htmlFor="upload-note-body">
                  Markdown / plain text content
                </label>
                <div className="sos-input-wrap">
                  <textarea
                    id="upload-note-body"
                    rows={6}
                    value={uploadNoteContent}
                    onChange={(e) => setUploadNoteContent(e.target.value)}
                    placeholder="Paste policy clauses, SOP steps, or operational reference details…"
                    disabled={uploading}
                  />
                </div>
              </div>
            </>
          )}

          <Input
            label="Title (optional)"
            value={uploadTitle}
            onChange={(e) => setUploadTitle(e.target.value)}
            placeholder="Derived from file name if left blank"
            maxLength={180}
          />

          <div className="sos-field">
            <label className="sos-label" htmlFor="upload-desc-input">
              Description (optional)
            </label>
            <div className="sos-input-wrap">
              <textarea
                id="upload-desc-input"
                rows={2}
                value={uploadDescription}
                onChange={(e) => setUploadDescription(e.target.value)}
                placeholder="Brief context for teammates and search relevance"
                maxLength={1000}
              />
            </div>
          </div>

          <Input
            label="Tags (optional, comma-separated)"
            value={uploadTagsInput}
            onChange={(e) => setUploadTagsInput(e.target.value)}
            placeholder="compliance, sla, onboarding"
          />

          <label className="sos-consent-row">
            <input
              type="checkbox"
              checked={uploadProcessNow}
              onChange={(e) => setUploadProcessNow(e.target.checked)}
              disabled={uploading}
            />
            <span>
              <strong>Extract text and index immediately</strong> — Uncheck to queue in
              Pending state first and run processing manually later.
            </span>
          </label>

          {uploadError && <div className="sos-field-error">{uploadError}</div>}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button
              type="button"
              variant="outline"
              onClick={() => setUploadOpen(false)}
              disabled={uploading}
            >
              Cancel
            </Button>
            <Button type="submit" loading={uploading} disabled={uploading}>
              Save &amp; upload
            </Button>
          </div>
        </form>
      </Modal>

      {/* Source Detail Modal */}
      <Modal
        isOpen={Boolean(detailSourceId)}
        onClose={() => {
          if (!reprocessing && !savingSourceMeta && !deletingSource) {
            setDetailSourceId(null);
            setDetailData(null);
          }
        }}
        title={detailData?.source.title || 'Knowledge Source'}
        subtitle={
          detailData
            ? `${detailData.collection?.name || 'Collection'} · ${detailData.source.fileName}`
            : undefined
        }
        maxWidth={680}
      >
        {loadingDetail && !detailData ? (
          <SkeletonCard lines={5} />
        ) : !detailData ? (
          <EmptyState
            icon={<FolderOpen size={20} />}
            title="Unable to load source"
            description={detailError || 'Close and try opening this source again.'}
          />
        ) : (
          <div className="stack">
            <div className="sos-int-detail-bar" style={{ flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <StatusTag
                  status={getProcessingBadge(detailData.source.processingStatus).tag}
                  label={getProcessingBadge(detailData.source.processingStatus).label}
                />
                {detailData.source.status === 'archived' && (
                  <StatusTag status="off" label="Archived" />
                )}
                <span className="sos-agent-meta-inline sos-tabular">
                  {formatFileSize(detailData.source.sizeBytes)} ·{' '}
                  {detailData.source.chunkCount} chunks
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void handleReprocessSource()}
                  loading={reprocessing}
                  disabled={reprocessing || deletingSource}
                >
                  <RefreshCw size={13} />
                  {detailData.source.processingStatus === 'pending'
                    ? 'Process now'
                    : 'Reprocess'}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void handleToggleArchiveSource()}
                  disabled={savingSourceMeta || deletingSource}
                >
                  {detailData.source.status === 'archived' ? (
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
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmDeleteSource(true)}
                  disabled={deletingSource}
                >
                  <Trash2 size={13} />
                  Delete
                </Button>
              </div>
            </div>

            {confirmDeleteSource && (
              <div
                className="sos-ai-inline-error"
                style={{ margin: 0, justifyContent: 'space-between', flexWrap: 'wrap' }}
              >
                <span>
                  Permanently delete &ldquo;{detailData.source.title}&rdquo;, its raw
                  stored file, and all chunks?
                </span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setConfirmDeleteSource(false)}
                    disabled={deletingSource}
                  >
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => void handleDeleteSource()}
                    loading={deletingSource}
                    disabled={deletingSource}
                  >
                    Confirm delete
                  </Button>
                </div>
              </div>
            )}

            {detailNotice && (
              <div className="sos-int-notice-banner" style={{ marginBottom: 0 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <CheckCircle2 size={15} />
                  {detailNotice}
                </span>
              </div>
            )}

            {detailError && (
              <div className="sos-ai-inline-error" style={{ margin: 0 }}>
                <AlertCircle size={15} />
                <span>{detailError}</span>
              </div>
            )}

            <div className="sos-agent-tabs" style={{ paddingTop: 0 }}>
              <button
                type="button"
                className={`sos-agent-tab ${detailTab === 'overview' ? 'on' : ''}`}
                onClick={() => setDetailTab('overview')}
              >
                Overview &amp; Chunks ({detailData.chunks.length})
              </button>
              <button
                type="button"
                className={`sos-agent-tab ${detailTab === 'metadata' ? 'on' : ''}`}
                onClick={() => setDetailTab('metadata')}
              >
                Edit Metadata
              </button>
              <button
                type="button"
                className={`sos-agent-tab ${detailTab === 'history' ? 'on' : ''}`}
                onClick={() => setDetailTab('history')}
              >
                Processing History ({detailData.processingJobs.length})
              </button>
            </div>

            {detailTab === 'overview' && (
              <div className="stack">
                <div>
                  <div className="row">
                    <span>File name</span>
                    <small>{detailData.source.fileName}</small>
                  </div>
                  <div className="row">
                    <span>MIME type</span>
                    <small>{detailData.source.mimeType}</small>
                  </div>
                  <div className="row">
                    <span>Size &amp; SHA-256</span>
                    <small className="sos-tabular">
                      {formatFileSize(detailData.source.sizeBytes)} ·{' '}
                      {detailData.source.sha256.slice(0, 14)}…
                    </small>
                  </div>
                  <div className="row">
                    <span>Extracted text length</span>
                    <small className="sos-tabular">
                      {detailData.source.extractedCharCount.toLocaleString()} chars
                    </small>
                  </div>
                  <div className="row">
                    <span>Tags</span>
                    <small>
                      {detailData.source.tags.length > 0
                        ? detailData.source.tags.join(', ')
                        : 'None'}
                    </small>
                  </div>
                </div>

                {detailData.source.processingStatus !== 'indexed' ? (
                  <div className="sos-int-warn-banner" style={{ margin: 0 }}>
                    <AlertCircle size={16} style={{ flexShrink: 0 }} />
                    <span>
                      {detailData.source.processingStatus === 'failed'
                        ? detailData.source.errorMessage ||
                          'Extraction failed. Reprocess or upload a plain-text/Markdown version.'
                        : 'Processing has not completed yet. This source is not included in search or AI citations until indexing finishes.'}
                    </span>
                  </div>
                ) : (
                  <div className="stack" style={{ gap: 10 }}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <strong style={{ fontSize: 13 }}>
                        <Layers
                          size={14}
                          style={{ verticalAlign: 'text-bottom', marginRight: 6 }}
                        />
                        Indexed Search Chunks
                      </strong>
                      <small style={{ color: 'var(--t2)' }}>
                        Available to AI Workspace &amp; Specialist Agents
                      </small>
                    </div>
                    {detailData.chunks.map((chunk) => (
                      <div key={chunk.id} className="sos-int-config-box" style={{ marginTop: 0 }}>
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            marginBottom: 6,
                            fontSize: 11.5,
                            color: 'var(--t2)',
                          }}
                        >
                          <strong className="sos-tabular">Chunk #{chunk.chunkIndex + 1}</strong>
                          <span className="sos-tabular">
                            {chunk.charCount} chars · ~{chunk.tokenEstimate} tokens
                          </span>
                        </div>
                        <div
                          style={{
                            fontSize: 12.5,
                            lineHeight: 1.55,
                            whiteSpace: 'pre-wrap',
                            wordBreak: 'break-word',
                          }}
                        >
                          {chunk.content}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {detailTab === 'metadata' && (
              <form onSubmit={(e) => void handleSaveSourceMetadata(e)} className="stack">
                <Input
                  label="Source title"
                  value={metaTitle}
                  onChange={(e) => setMetaTitle(e.target.value)}
                  maxLength={180}
                  required
                />

                <div className="sos-field">
                  <label className="sos-label" htmlFor="meta-collection-select">
                    Collection
                  </label>
                  <div className="sos-input-wrap">
                    <select
                      id="meta-collection-select"
                      value={metaCollectionId}
                      onChange={(e) => setMetaCollectionId(e.target.value)}
                    >
                      {collections.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                          {c.status === 'archived' ? ' (Archived)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="sos-field">
                  <label className="sos-label" htmlFor="meta-desc-textarea">
                    Description
                  </label>
                  <div className="sos-input-wrap">
                    <textarea
                      id="meta-desc-textarea"
                      rows={3}
                      value={metaDescription}
                      onChange={(e) => setMetaDescription(e.target.value)}
                      maxLength={1000}
                    />
                  </div>
                </div>

                <Input
                  label="Tags (comma-separated)"
                  value={metaTags}
                  onChange={(e) => setMetaTags(e.target.value)}
                  placeholder="policy, onboarding, compliance"
                />

                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <Button
                    type="submit"
                    loading={savingSourceMeta}
                    disabled={savingSourceMeta}
                  >
                    Save metadata
                  </Button>
                </div>
              </form>
            )}

            {detailTab === 'history' && (
              <div>
                {detailData.processingJobs.length === 0 ? (
                  <p className="sub" style={{ margin: 0 }}>
                    No processing records recorded yet.
                  </p>
                ) : (
                  detailData.processingJobs.map((job) => (
                    <div key={job.id} className="row" style={{ alignItems: 'flex-start' }}>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <strong style={{ textTransform: 'capitalize' }}>
                            {job.stage}
                          </strong>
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
                        {job.errorMessage && (
                          <div className="sos-know-source-err">{job.errorMessage}</div>
                        )}
                        <small style={{ display: 'block', marginTop: 3 }}>
                          {formatDateTime(job.updatedAt)} ·{' '}
                          <span className="sos-tabular">{job.chunkCount} chunks</span>
                        </small>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
