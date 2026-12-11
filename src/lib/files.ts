import type { AiAttachmentUpload } from '../types';

export const MAX_AI_FILES = 4;
export const MAX_AI_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_AI_TOTAL_BYTES = 4 * 1024 * 1024;

export const ALLOWED_AI_MIME_TYPES = new Set([
  'text/plain',
  'text/csv',
  'text/markdown',
  'application/json',
  'application/xml',
  'text/xml',
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

const EXTENSION_MIME_MAP: Record<string, string> = {
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.json': 'application/json',
  '.xml': 'application/xml',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

export function resolveAttachmentMimeType(file: File): string {
  const declared = file.type.trim().toLowerCase();
  if (declared && ALLOWED_AI_MIME_TYPES.has(declared)) {
    return declared;
  }
  const lowerName = file.name.toLowerCase();
  const dotIdx = lowerName.lastIndexOf('.');
  if (dotIdx >= 0) {
    const ext = lowerName.slice(dotIdx);
    const mapped = EXTENSION_MIME_MAP[ext];
    if (mapped) return mapped;
  }
  return declared || 'application/octet-stream';
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      if (commaIdx < 0) {
        reject(new Error(`Unable to read "${file.name}".`));
        return;
      }
      resolve(result.slice(commaIdx + 1));
    };
    reader.onerror = () => {
      reject(new Error(`Failed to read "${file.name}".`));
    };
    reader.readAsDataURL(file);
  });
}

export async function prepareAiAttachments(
  incomingFiles: File[],
  existingAttachments: AiAttachmentUpload[] = []
): Promise<{
  attachments: AiAttachmentUpload[];
  error: string | null;
}> {
  const nextList = [...existingAttachments];

  for (const file of incomingFiles) {
    if (nextList.length >= MAX_AI_FILES) {
      return {
        attachments: nextList,
        error: `You can attach up to ${MAX_AI_FILES} files per message.`,
      };
    }

    const mimeType = resolveAttachmentMimeType(file);
    if (!ALLOWED_AI_MIME_TYPES.has(mimeType)) {
      return {
        attachments: nextList,
        error: `"${file.name}" is not a supported format. Allowed: TXT, CSV, MD, JSON, XML, PDF, PNG, JPEG, WebP.`,
      };
    }

    if (file.size <= 0) {
      return {
        attachments: nextList,
        error: `"${file.name}" is empty.`,
      };
    }

    if (file.size > MAX_AI_FILE_BYTES) {
      return {
        attachments: nextList,
        error: `"${file.name}" exceeds the 2 MB per-file limit.`,
      };
    }

    const combinedBytes =
      nextList.reduce((sum, item) => sum + item.sizeBytes, 0) + file.size;
    if (combinedBytes > MAX_AI_TOTAL_BYTES) {
      return {
        attachments: nextList,
        error: 'Total attachment size cannot exceed 4 MB per message.',
      };
    }

    const base64Data = await readFileAsBase64(file);
    nextList.push({
      id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      name: file.name.slice(0, 160),
      mimeType,
      sizeBytes: file.size,
      base64Data,
    });
  }

  return { attachments: nextList, error: null };
}
