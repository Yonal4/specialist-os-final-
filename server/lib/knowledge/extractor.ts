import { extractText } from 'unpdf';

export interface TextExtractionResult {
  ok: boolean;
  text: string;
  extractor: string;
  errorMessage: string;
}

export interface TextChunkOutput {
  chunkIndex: number;
  content: string;
  charCount: number;
  tokenEstimate: number;
}

function normalizeWhitespace(input: string): string {
  return input
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function extractTextFromHtmlOrXml(raw: string): string {
  const withoutScripts = raw
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, ' ')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, ' ');
  const withBreaks = withoutScripts.replace(/<\/(p|div|h[1-6]|li|tr|section|article|br)>/gi, '\n');
  const stripped = withBreaks.replace(/<[^>]+>/g, ' ');
  return normalizeWhitespace(decodeHtmlEntities(stripped));
}

function extractReadablePdfTextLiterals(buffer: Buffer): string {
  // Inspect only plain PDF literal strings inside parentheses (...) when uncompressed.
  // Compressed FlateDecode / scanned image PDFs are NOT guessed or faked.
  const latin = buffer.toString('latin1');
  if (!latin.startsWith('%PDF-')) {
    return '';
  }

  const parts: string[] = [];
  const tjPattern = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g;
  let match: RegExpExecArray | null;
  while ((match = tjPattern.exec(latin)) !== null) {
    const cleaned = (match[1] || '')
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '\n')
      .replace(/\\t/g, ' ')
      .replace(/\\\(/g, '(')
      .replace(/\\\)/g, ')')
      .replace(/\\\\/g, '\\');
    if (/[a-zA-Z0-9]{2,}/.test(cleaned)) {
      parts.push(cleaned);
    }
  }

  const tjArrayPattern = /\[([^\]]+)\]\s*TJ/g;
  while ((match = tjArrayPattern.exec(latin)) !== null) {
    const inner = match[1] || '';
    const subStringPattern = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
    let sub: RegExpExecArray | null;
    const lineTokens: string[] = [];
    while ((sub = subStringPattern.exec(inner)) !== null) {
      const cleaned = (sub[1] || '')
        .replace(/\\\(/g, '(')
        .replace(/\\\)/g, ')')
        .replace(/\\\\/g, '\\');
      lineTokens.push(cleaned);
    }
    const joined = lineTokens.join('');
    if (/[a-zA-Z0-9]{2,}/.test(joined)) {
      parts.push(joined);
    }
  }

  return normalizeWhitespace(parts.join('\n'));
}

function isLikelyPlainText(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, Math.min(buffer.length, 2048));
  if (sample.length === 0) return false;
  let suspiciousControls = 0;
  for (const byte of sample) {
    if (byte === 0) return false;
    if (byte < 7 || (byte > 14 && byte < 32)) {
      suspiciousControls += 1;
    }
  }
  return suspiciousControls / sample.length < 0.05;
}

async function extractPdfTextWithUnpdf(buffer: Buffer): Promise<string> {
  try {
    const result = await extractText(new Uint8Array(buffer), { mergePages: false });
    const joined = Array.isArray(result.text)
      ? result.text.join('\n\n')
      : String(result.text || '');
    const normalized = normalizeWhitespace(joined);
    if (normalized.length >= 12) {
      return normalized;
    }
  } catch {
    // Fall back to literal PDF string scan if document structure is non-standard
  }
  return extractReadablePdfTextLiterals(buffer);
}

export async function extractKnowledgeText(params: {
  buffer: Buffer;
  mimeType: string;
  fileName: string;
}): Promise<TextExtractionResult> {
  const { buffer, mimeType, fileName } = params;
  const lowerName = fileName.toLowerCase();

  if (buffer.length === 0) {
    return {
      ok: false,
      text: '',
      extractor: 'empty-check',
      errorMessage: 'Uploaded file is empty and contains no text to index.',
    };
  }

  if (
    mimeType === 'text/plain' ||
    mimeType === 'text/markdown' ||
    mimeType === 'text/csv' ||
    lowerName.endsWith('.txt') ||
    lowerName.endsWith('.md') ||
    lowerName.endsWith('.markdown') ||
    lowerName.endsWith('.csv')
  ) {
    if (!isLikelyPlainText(buffer)) {
      return {
        ok: false,
        text: '',
        extractor: 'utf8-text',
        errorMessage: 'File contains binary bytes and could not be decoded as plain text.',
      };
    }
    const text = normalizeWhitespace(buffer.toString('utf8'));
    if (!text) {
      return {
        ok: false,
        text: '',
        extractor: 'utf8-text',
        errorMessage: 'No readable text content found after whitespace normalization.',
      };
    }
    return {
      ok: true,
      text,
      extractor: 'utf8-text',
      errorMessage: '',
    };
  }

  if (mimeType === 'application/json' || lowerName.endsWith('.json')) {
    try {
      const raw = buffer.toString('utf8');
      const parsed = JSON.parse(raw);
      const formatted = normalizeWhitespace(JSON.stringify(parsed, null, 2));
      if (!formatted) {
        return {
          ok: false,
          text: '',
          extractor: 'json-formatter',
          errorMessage: 'JSON document contains no indexable content.',
        };
      }
      return {
        ok: true,
        text: formatted,
        extractor: 'json-formatter',
        errorMessage: '',
      };
    } catch {
      return {
        ok: false,
        text: '',
        extractor: 'json-formatter',
        errorMessage: 'Invalid JSON syntax prevented text extraction.',
      };
    }
  }

  if (
    mimeType === 'text/html' ||
    mimeType === 'application/xml' ||
    mimeType === 'text/xml' ||
    lowerName.endsWith('.html') ||
    lowerName.endsWith('.htm') ||
    lowerName.endsWith('.xml')
  ) {
    const raw = buffer.toString('utf8');
    const text = extractTextFromHtmlOrXml(raw);
    if (!text) {
      return {
        ok: false,
        text: '',
        extractor: 'markup-stripper',
        errorMessage: 'Markup file contained no readable text nodes to index.',
      };
    }
    return {
      ok: true,
      text,
      extractor: 'markup-stripper',
      errorMessage: '',
    };
  }

  if (mimeType === 'application/pdf' || lowerName.endsWith('.pdf')) {
    const extracted = await extractPdfTextWithUnpdf(buffer);
    if (extracted.length < 12) {
      return {
        ok: false,
        text: '',
        extractor: 'pdf-text-parser',
        errorMessage:
          'No extractable text layer was found in this PDF. Scanned or image-only PDFs require full Document Intelligence OCR (not yet enabled) and are not indexed.',
      };
    }
    return {
      ok: true,
      text: extracted,
      extractor: 'pdf-text-parser',
      errorMessage: '',
    };
  }

  return {
    ok: false,
    text: '',
    extractor: 'unsupported',
    errorMessage: `Format "${mimeType}" cannot be extracted for text indexing yet. Supported text formats: TXT, MD, CSV, JSON, HTML, XML, and plain-text PDFs.`,
  };
}

export function chunkExtractedText(
  text: string,
  options: { maxChunkChars?: number; overlapChars?: number } = {}
): TextChunkOutput[] {
  const maxChunkChars = Math.min(3500, Math.max(250, options.maxChunkChars ?? 900));
  const overlapChars = Math.min(300, Math.max(0, options.overlapChars ?? 120));
  const normalized = normalizeWhitespace(text);
  if (!normalized) return [];

  const paragraphs = normalized.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const segments: string[] = [];

  for (const para of paragraphs) {
    if (para.length <= maxChunkChars) {
      segments.push(para);
      continue;
    }
    // Split long paragraphs by sentence/word boundaries cleanly
    let cursor = 0;
    while (cursor < para.length) {
      let end = Math.min(para.length, cursor + maxChunkChars);
      if (end < para.length) {
        const lastSentence = para.lastIndexOf('. ', end);
        const lastSpace = para.lastIndexOf(' ', end);
        if (lastSentence > cursor + Math.floor(maxChunkChars * 0.5)) {
          end = lastSentence + 1;
        } else if (lastSpace > cursor + Math.floor(maxChunkChars * 0.5)) {
          end = lastSpace;
        }
      }
      const slice = para.slice(cursor, end).trim();
      if (slice) segments.push(slice);
      if (end >= para.length) break;
      cursor = Math.max(cursor + 1, end - overlapChars);
    }
  }

  const chunks: TextChunkOutput[] = [];
  let buffer = '';

  const pushChunk = (content: string) => {
    const clean = content.trim();
    if (!clean) return;
    chunks.push({
      chunkIndex: chunks.length,
      content: clean,
      charCount: clean.length,
      tokenEstimate: Math.max(1, Math.ceil(clean.length / 4)),
    });
  };

  for (const seg of segments) {
    if (!buffer) {
      buffer = seg;
      continue;
    }
    if (buffer.length + 2 + seg.length <= maxChunkChars) {
      buffer = `${buffer}\n\n${seg}`;
    } else {
      pushChunk(buffer);
      const tail =
        overlapChars > 0 && buffer.length > overlapChars
          ? buffer.slice(-overlapChars).trim()
          : '';
      buffer = tail && tail.length + 2 + seg.length <= maxChunkChars ? `${tail}\n\n${seg}` : seg;
    }
  }
  if (buffer) {
    pushChunk(buffer);
  }

  return chunks;
}

const STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'that',
  'with',
  'this',
  'from',
  'are',
  'was',
  'were',
  'will',
  'have',
  'has',
  'had',
  'not',
  'but',
  'can',
  'our',
  'your',
  'you',
  'what',
  'when',
  'where',
  'which',
  'who',
  'how',
  'why',
  'about',
  'into',
  'all',
  'any',
  'use',
]);

export function tokenizeQueryTerms(text: string): string[] {
  const rawTokens = text
    .toLowerCase()
    .replace(/[^a-z0-9_\-\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
  return Array.from(new Set(rawTokens));
}

export function buildHighlightedSnippet(content: string, queryTerms: string[]): string {
  const clean = content.replace(/\s+/g, ' ').trim();
  if (clean.length <= 280) return clean;
  const lower = clean.toLowerCase();
  let bestPos = 0;
  for (const term of queryTerms) {
    const idx = lower.indexOf(term);
    if (idx !== -1) {
      bestPos = Math.max(0, idx - 80);
      break;
    }
  }
  const slice = clean.slice(bestPos, bestPos + 280).trim();
  const prefix = bestPos > 0 ? '…' : '';
  const suffix = bestPos + 280 < clean.length ? '…' : '';
  return `${prefix}${slice}${suffix}`;
}

export function scoreKnowledgeChunk(params: {
  query: string;
  queryTerms: string[];
  chunkContent: string;
  sourceTitle: string;
  sourceDescription: string;
  sourceTags: string[];
  collectionName: string;
}): number {
  const queryLower = params.query.trim().toLowerCase();
  if (!queryLower) return 0;

  const contentLower = params.chunkContent.toLowerCase();
  const titleLower = params.sourceTitle.toLowerCase();
  const descLower = params.sourceDescription.toLowerCase();
  const tagsLower = params.sourceTags.join(' ').toLowerCase();
  const colLower = params.collectionName.toLowerCase();

  let score = 0;
  if (contentLower.includes(queryLower)) {
    score += 12;
  }
  if (titleLower.includes(queryLower)) {
    score += 8;
  }

  for (const term of params.queryTerms) {
    let contentOccurrences = 0;
    let searchFrom = 0;
    while (contentOccurrences < 6) {
      const idx = contentLower.indexOf(term, searchFrom);
      if (idx === -1) break;
      contentOccurrences += 1;
      searchFrom = idx + term.length;
    }
    if (contentOccurrences > 0) {
      score += 2 + Math.min(4, contentOccurrences);
    }
    if (titleLower.includes(term)) score += 3.5;
    if (tagsLower.includes(term)) score += 3;
    if (descLower.includes(term)) score += 1.5;
    if (colLower.includes(term)) score += 1;
  }

  return Number(score.toFixed(2));
}
