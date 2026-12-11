import path from 'node:path';
import { ValidationError } from '../errors.ts';

export function sanitizeUploadFileName(rawName: string): string {
  const trimmed = rawName.trim();
  if (!trimmed || trimmed.includes('\0')) {
    throw new ValidationError('Invalid file name.');
  }
  if (trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\')) {
    throw new ValidationError('File name must not contain path separators or traversal sequences.');
  }
  const base = path.posix.basename(trimmed).replace(/[\r\n\t]/g, '_');
  if (!base || base === '.' || base === '..') {
    throw new ValidationError('Invalid file name.');
  }
  return base.slice(0, 200);
}

export function decodeValidatedBase64(rawBase64: string): Buffer {
  const clean = rawBase64.includes(',') ? rawBase64.split(',')[1] || '' : rawBase64;
  const normalized = clean.replace(/\s+/g, '');
  if (!normalized) {
    throw new ValidationError('Uploaded file content cannot be empty.');
  }
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized) || normalized.length % 4 !== 0) {
    throw new ValidationError('Uploaded base64 payload is malformed.');
  }
  return Buffer.from(normalized, 'base64');
}

export function validateMagicBytesForMime(mimeType: string, buffer: Buffer): void {
  if (buffer.length === 0) {
    throw new ValidationError('Uploaded file content cannot be empty.');
  }

  switch (mimeType) {
    case 'application/pdf': {
      const header = buffer.subarray(0, 5).toString('ascii');
      if (header !== '%PDF-') {
        throw new ValidationError(
          'Uploaded file does not match valid PDF magic bytes (%PDF-).'
        );
      }
      return;
    }
    case 'image/png': {
      const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      if (buffer.length < sig.length || !buffer.subarray(0, sig.length).equals(sig)) {
        throw new ValidationError('Uploaded file does not match valid PNG signature.');
      }
      return;
    }
    case 'image/jpeg': {
      if (
        buffer.length < 3 ||
        buffer[0] !== 0xff ||
        buffer[1] !== 0xd8 ||
        buffer[2] !== 0xff
      ) {
        throw new ValidationError('Uploaded file does not match valid JPEG signature.');
      }
      return;
    }
    case 'image/webp': {
      if (
        buffer.length < 12 ||
        buffer.subarray(0, 4).toString('ascii') !== 'RIFF' ||
        buffer.subarray(8, 12).toString('ascii') !== 'WEBP'
      ) {
        throw new ValidationError('Uploaded file does not match valid WEBP signature.');
      }
      return;
    }
    case 'text/plain':
    case 'text/markdown':
    case 'text/csv':
    case 'text/html':
    case 'application/json':
    case 'application/xml': {
      if (buffer.includes(0x00)) {
        throw new ValidationError(
          `Binary null bytes are not allowed in ${mimeType} uploads.`
        );
      }
      return;
    }
    default:
      return;
  }
}

export function validateUploadedFilePayload(input: {
  fileName: string;
  mimeType: string;
  allowedMimeTypes: Set<string>;
  maxBytes: number;
  base64Data?: string;
  textContent?: string;
}): { safeFileName: string; buffer: Buffer } {
  const safeFileName = sanitizeUploadFileName(input.fileName);
  if (!input.allowedMimeTypes.has(input.mimeType)) {
    throw new ValidationError(`File type "${input.mimeType}" is not supported.`);
  }

  const buffer = input.base64Data
    ? decodeValidatedBase64(input.base64Data)
    : Buffer.from(input.textContent || '', 'utf8');

  if (buffer.length === 0) {
    throw new ValidationError('Uploaded file cannot be empty.');
  }
  if (buffer.length > input.maxBytes) {
    throw new ValidationError(
      `File exceeds maximum limit of ${Math.round(input.maxBytes / (1024 * 1024))} MB.`
    );
  }

  validateMagicBytesForMime(input.mimeType, buffer);

  return { safeFileName, buffer };
}
