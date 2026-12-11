import { GoogleGenAI, Type, type Part, type Schema } from '@google/genai';
import { env } from '../../config/env.ts';
import { executeWithGeminiRetry, isHighDemand503Error } from '../ai/retryPolicy.ts';
import { AiProviderError, type AiUsageMetrics } from '../ai/types.ts';
import type { KnowledgeCitation } from '../knowledge/types.ts';
import {
  documentModelOutputSchema,
  type DocumentAiAnalysis,
  type DocumentAnalyzerClient,
  type DocumentAnalyzerRequest,
  type DocumentAnalyzerResponse,
  type DocumentComplianceStatus,
  type DocumentModelOutput,
  type DocumentValidationCheck,
  type DocumentValidationResult,
} from './types.ts';

const PLACEHOLDER_KEYS = new Set([
  '',
  'MY_GEMINI_API_KEY',
  'YOUR_GEMINI_API_KEY',
  'YOUR_API_KEY',
  'REPLACE_ME',
]);

function getConfiguredApiKey(): string | null {
  const raw = (process.env.GEMINI_API_KEY ?? env.GEMINI_API_KEY ?? '').trim();
  if (!raw || PLACEHOLDER_KEYS.has(raw)) {
    return null;
  }
  return raw;
}

const DOCUMENT_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    ocrTranscript: {
      type: Type.STRING,
      description:
        'Verbatim text read from image/scanned document when plain text was not provided; empty string if unreadable or already extracted.',
    },
    documentType: { type: Type.STRING },
    summary: { type: Type.STRING },
    overallConfidence: { type: Type.INTEGER },
    uncertaintyScore: { type: Type.INTEGER },
    uncertaintyNotes: { type: Type.STRING },
    extractedFacts: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          key: { type: Type.STRING },
          value: { type: Type.STRING },
          category: { type: Type.STRING },
          pageOrSection: { type: Type.STRING },
          verbatimQuote: { type: Type.STRING },
          confidence: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
        },
        required: [
          'key',
          'value',
          'category',
          'pageOrSection',
          'verbatimQuote',
          'confidence',
        ],
      },
    },
    tables: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          headers: { type: Type.ARRAY, items: { type: Type.STRING } },
          rows: {
            type: Type.ARRAY,
            items: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          pageOrSection: { type: Type.STRING },
        },
        required: ['title', 'headers', 'rows', 'pageOrSection'],
      },
    },
    missingInformation: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          field: { type: Type.STRING },
          reason: { type: Type.STRING },
          severity: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
        },
        required: ['field', 'reason', 'severity'],
      },
    },
    unreadableSections: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          location: { type: Type.STRING },
          reason: { type: Type.STRING },
        },
        required: ['location', 'reason'],
      },
    },
    interpretations: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          claim: { type: Type.STRING },
          basis: { type: Type.STRING },
          uncertaintyLevel: { type: Type.STRING, enum: ['low', 'medium', 'high'] },
        },
        required: ['claim', 'basis', 'uncertaintyLevel'],
      },
    },
    keyRisks: { type: Type.ARRAY, items: { type: Type.STRING } },
    validationChecks: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          rule: { type: Type.STRING },
          status: {
            type: Type.STRING,
            enum: ['passed', 'warning', 'failed', 'unverified'],
          },
          detail: { type: Type.STRING },
          evidenceQuote: { type: Type.STRING },
          knowledgeCitationId: { type: Type.STRING },
        },
        required: ['rule', 'status', 'detail', 'evidenceQuote'],
      },
    },
    validationSummary: { type: Type.STRING },
    proposedComplianceStatus: {
      type: Type.STRING,
      enum: [
        'verified_with_evidence',
        'partially_verified',
        'evidence_missing',
        'issues_detected',
        'not_applicable',
      ],
    },
    warnings: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: [
    'ocrTranscript',
    'documentType',
    'summary',
    'overallConfidence',
    'uncertaintyScore',
    'uncertaintyNotes',
    'extractedFacts',
    'tables',
    'missingInformation',
    'unreadableSections',
    'interpretations',
    'keyRisks',
    'validationChecks',
    'validationSummary',
    'proposedComplianceStatus',
    'warnings',
  ],
};

function buildDocumentSystemInstruction(req: DocumentAnalyzerRequest): string {
  const orgBlock = req.organizationContext
    ? `Active Company Workspace: ${req.organizationContext.name} (${req.organizationContext.industry}, Currency=${req.organizationContext.currency || 'N/A'}, Country=${req.organizationContext.country || 'N/A'}).`
    : 'Company Workspace Context provided.';

  return [
    'You are the Document Intelligence Engine inside Specialist OS.',
    'Analyze the uploaded business document strictly from the evidence present in the document and the authorized Knowledge Hub passages supplied below.',
    '',
    'MANDATORY RELIABILITY & HONESTY RULES:',
    '1. NEVER invent, guess, extrapolate, or fill in missing extracted fields, numbers, dates, totals, tax IDs, or clauses.',
    '2. Strictly separate VERBATIM EXTRACTED FACTS (`extractedFacts`, each grounded with an exact `verbatimQuote` and `pageOrSection` reference) from AI INTERPRETATIONS (`interpretations`, analytical conclusions clearly labeled with `basis` and `uncertaintyLevel`).',
    '3. Explicitly report any missing standard fields for this document category in `missingInformation`, and any blurred, cut off, corrupted, or unreadable regions in `unreadableSections`.',
    '4. Clearly report uncertainty via `overallConfidence` (0-100), `uncertaintyScore` (0-100 where higher = more uncertain), and `uncertaintyNotes`.',
    '5. NEVER mark a validation check `passed` or set `proposedComplianceStatus` to `verified_with_evidence` without citing concrete `evidenceQuote` text from the document AND (for policy/compliance rules) matching a supplied Knowledge Hub `sourceId` in `knowledgeCitationId`. If no Knowledge Hub policies were supplied or relevant evidence is missing, mark the check `unverified` and set `proposedComplianceStatus` to `evidence_missing` or `partially_verified`.',
    '6. If the uploaded image or PDF is completely unreadable or blank, do not fabricate a transcript—report the issue in `unreadableSections`, leave `extractedFacts` empty, set `overallConfidence` <= 20, and `uncertaintyScore` >= 85.',
    '',
    orgBlock,
  ].join('\n');
}

function buildUserParts(req: DocumentAnalyzerRequest): Part[] {
  const parts: Part[] = [];

  const headerLines = [
    `Document Title: ${req.title}`,
    `Expected Category: ${req.category}`,
    `Original File: ${req.fileName} (${req.mimeType})`,
    req.description ? `User Notes: ${req.description}` : null,
    req.validationFocus ? `Validation Focus / Rules to Check: ${req.validationFocus}` : null,
  ].filter(Boolean);

  parts.push({ text: headerLines.join('\n') });

  if (req.knowledgeCitations.length > 0) {
    const kbText = req.knowledgeCitations
      .map(
        (c, idx) =>
          `[${idx + 1}] sourceId="${c.sourceId}" | title="${c.sourceTitle}" | collection="${c.collectionName}" | file="${c.fileName}" | chunk=${c.chunkIndex + 1}\n${c.snippet}`
      )
      .join('\n\n');
    parts.push({
      text: `[Authorized Organization Knowledge Hub Reference Passages — use exact sourceId in knowledgeCitationId only when grounded in these passages]\n${kbText}`,
    });
  } else {
    parts.push({
      text: '[Authorized Organization Knowledge Hub Reference Passages]: None indexed or matched for this query. Do NOT invent Knowledge Hub citations or claim company policy compliance is verified.',
    });
  }

  if (req.extractedText.trim()) {
    const bounded =
      req.extractedText.length > 38000
        ? `${req.extractedText.slice(0, 38000)}\n\n[Truncated after 38,000 characters]`
        : req.extractedText;
    parts.push({
      text: `[Extracted Document Text]\n${bounded}`,
    });
  }

  if (req.includeBinaryInline) {
    parts.push({
      inlineData: {
        mimeType: req.mimeType,
        data: req.rawBuffer.toString('base64'),
      },
    });
  }

  parts.push({
    text: 'Produce structured JSON strictly matching the schema. Include verbatim quotes for every extracted fact and validation check.',
  });

  return parts;
}

function stripMarkdownJsonFence(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('```')) return trimmed;
  return trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
}

class GeminiDocumentAnalyzerClient implements DocumentAnalyzerClient {
  public readonly id = 'gemini';
  public readonly model = env.AI_MODEL || 'gemini-4-hydrogen';

  isConfigured(): boolean {
    return getConfiguredApiKey() !== null;
  }

  async analyzeDocument(
    request: DocumentAnalyzerRequest,
    externalSignal?: AbortSignal
  ): Promise<DocumentAnalyzerResponse> {
    const apiKey = getConfiguredApiKey();
    if (!apiKey) {
      throw new AiProviderError(
        'Document Intelligence AI provider is not configured on the server. Set GEMINI_API_KEY in the server environment to analyze documents.',
        503,
        'AI_PROVIDER_UNCONFIGURED',
        false
      );
    }

    const startedAt = Date.now();
    const timeoutMs = Math.max(env.AI_REQUEST_TIMEOUT_MS, 45000);
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    const userParts = buildUserParts(request);
    const systemInstruction = buildDocumentSystemInstruction(request);

    const { value, modelUsed } = await executeWithGeminiRetry({
      operationName: 'documents.analyzeDocument',
      primaryModel: this.model,
      maxAttempts: 4,
      timeoutMs,
      externalSignal,
      classifyError: (err, timedOut, externalAborted) => {
        if (err instanceof AiProviderError) return err;
        if (timedOut) {
          return new AiProviderError(
            'Document analysis timed out. Please retry.',
            504,
            'AI_TIMEOUT',
            true
          );
        }
        if (externalAborted) {
          return new AiProviderError(
            'Document analysis was cancelled before completion.',
            499,
            'AI_REQUEST_ABORTED',
            false
          );
        }
        const msg = err instanceof Error ? err.message : String(err);
        const status =
          typeof err === 'object' &&
          err !== null &&
          'status' in err &&
          typeof (err as { status?: unknown }).status === 'number'
            ? (err as { status: number }).status
            : undefined;
        if (status === 429 || /quota|rate limit|resource_exhausted/i.test(msg)) {
          return new AiProviderError(
            'AI rate limit reached during document analysis. Please retry shortly.',
            429,
            'AI_RATE_LIMITED',
            true
          );
        }
        if (status === 400 || /invalid argument|unsupported/i.test(msg)) {
          return new AiProviderError(
            'Document input or format could not be processed. Check the file and try again.',
            400,
            'AI_INVALID_REQUEST',
            false
          );
        }
        if (status === 401 || status === 403 || /api key/i.test(msg)) {
          return new AiProviderError(
            'Server AI provider credentials are invalid or unauthorized.',
            503,
            'AI_PROVIDER_UNCONFIGURED',
            false
          );
        }
        if (isHighDemand503Error(err)) {
          return new AiProviderError(
            'Document analysis AI model is temporarily experiencing high demand. Please retry shortly.',
            503,
            'AI_UPSTREAM_ERROR',
            true
          );
        }
        return new AiProviderError(
          `Document analysis failed: ${msg.slice(0, 240)}`,
          502,
          'AI_UPSTREAM_ERROR',
          true
        );
      },
      runAttempt: async ({ model, signal }) => {
        const response = await ai.models.generateContent({
          model,
          contents: [
            {
              role: 'user',
              parts: userParts,
            },
          ],
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: DOCUMENT_RESPONSE_SCHEMA,
            abortSignal: signal,
          },
        });

        const rawText = stripMarkdownJsonFence(response.text || '');
        if (!rawText) {
          throw new AiProviderError(
            'AI model returned an empty response while analyzing the document.',
            502,
            'AI_UPSTREAM_ERROR',
            true
          );
        }

        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(rawText);
        } catch {
          throw new AiProviderError(
            'AI document analysis output was not valid JSON.',
            502,
            'AI_UPSTREAM_ERROR',
            true
          );
        }

        const validated = documentModelOutputSchema.safeParse(parsedJson);
        if (!validated.success) {
          throw new AiProviderError(
            'AI document analysis output failed strict structured validation.',
            502,
            'AI_UPSTREAM_ERROR',
            true
          );
        }

        const usage: AiUsageMetrics = {
          promptTokens: response.usageMetadata?.promptTokenCount ?? 0,
          completionTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
          totalTokens:
            response.usageMetadata?.totalTokenCount ??
            (response.usageMetadata?.promptTokenCount ?? 0) +
              (response.usageMetadata?.candidatesTokenCount ?? 0),
        };

        return {
          output: validated.data,
          usage,
        };
      },
    });

    return {
      output: value.output,
      usage: value.usage,
      latencyMs: Date.now() - startedAt,
      provider: this.id,
      model: modelUsed,
    };
  }
}

let activeClient: DocumentAnalyzerClient | null = null;

export function getDocumentAnalyzerClient(): DocumentAnalyzerClient {
  if (activeClient) return activeClient;
  return new GeminiDocumentAnalyzerClient();
}

export function setDocumentAnalyzerClientForTesting(
  client: DocumentAnalyzerClient | null
): void {
  activeClient = client;
}

/**
 * Deterministic Validation & Reliability Engine.
 * Guarantees:
 * - No check is allowed to claim `passed` without verbatim document quote evidence.
 * - No policy citation ID is trusted unless it exists in the organization's real Knowledge Hub hits.
 * - `complianceStatus` NEVER claims `verified_with_evidence` unless supported by authorized evidence
 *   and free of failures, unreadable regions, or high-severity missing information.
 */
export function applyReliabilityAndValidationGuard(params: {
  rawOutput: DocumentModelOutput;
  knowledgeCitations: KnowledgeCitation[];
}): {
  aiAnalysis: DocumentAiAnalysis;
  validationResult: DocumentValidationResult;
  recommendedStatus: 'completed' | 'needs_review';
} {
  const { rawOutput, knowledgeCitations } = params;
  const citationBySourceId = new Map<string, KnowledgeCitation>();
  for (const c of knowledgeCitations) {
    if (!citationBySourceId.has(c.sourceId)) {
      citationBySourceId.set(c.sourceId, c);
    }
  }

  const extraWarnings = [...rawOutput.warnings];
  const guardedChecks: DocumentValidationCheck[] = rawOutput.validationChecks.map(
    (chk) => {
      const requestedSourceId = chk.knowledgeCitationId?.trim() || '';
      const matchedCitation = requestedSourceId
        ? citationBySourceId.get(requestedSourceId)
        : undefined;

      if (requestedSourceId && !matchedCitation) {
        extraWarnings.push(
          `Validation rule "${chk.rule}" referenced unverified policy ID "${requestedSourceId}" which was not found in authorized Knowledge Hub sources.`
        );
        return {
          rule: chk.rule,
          status: chk.status === 'failed' ? 'failed' : 'unverified',
          detail: `${chk.detail} (Downgraded: cited Knowledge Hub source was not verified in this organization.)`,
          evidenceQuote: chk.evidenceQuote,
        };
      }

      const hasDocumentQuote = chk.evidenceQuote.trim().length >= 3;
      if (chk.status === 'passed' && !hasDocumentQuote && !matchedCitation) {
        extraWarnings.push(
          `Validation rule "${chk.rule}" lacked verbatim document evidence and was downgraded to unverified.`
        );
        return {
          rule: chk.rule,
          status: 'unverified',
          detail: `${chk.detail} (Downgraded: no supporting quote or policy evidence provided.)`,
          evidenceQuote: chk.evidenceQuote,
        };
      }

      return {
        rule: chk.rule,
        status: chk.status,
        detail: chk.detail,
        evidenceQuote: chk.evidenceQuote,
        knowledgeCitationId: matchedCitation?.sourceId,
        knowledgeSourceTitle: matchedCitation?.sourceTitle,
      };
    }
  );

  const hasFailedCheck = guardedChecks.some((c) => c.status === 'failed');
  const hasWarningCheck = guardedChecks.some((c) => c.status === 'warning');
  const hasUnverifiedCheck = guardedChecks.some((c) => c.status === 'unverified');
  const hasHighMissing = rawOutput.missingInformation.some(
    (m) => m.severity === 'high'
  );
  const hasUnreadable = rawOutput.unreadableSections.length > 0;
  const hasVerifiedPolicyLink = guardedChecks.some(
    (c) => c.status === 'passed' && Boolean(c.knowledgeCitationId)
  );

  let complianceStatus: DocumentComplianceStatus = rawOutput.proposedComplianceStatus;

  if (hasFailedCheck) {
    complianceStatus = 'issues_detected';
  } else if (hasUnreadable || hasHighMissing) {
    complianceStatus =
      complianceStatus === 'verified_with_evidence' ||
      complianceStatus === 'not_applicable'
        ? 'evidence_missing'
        : complianceStatus;
  }

  // Strict guard: never claim compliance is verified without real evidence!
  if (complianceStatus === 'verified_with_evidence') {
    if (
      guardedChecks.length === 0 ||
      hasWarningCheck ||
      hasUnverifiedCheck ||
      knowledgeCitations.length === 0 ||
      !hasVerifiedPolicyLink ||
      rawOutput.uncertaintyScore > 40 ||
      rawOutput.overallConfidence < 70
    ) {
      complianceStatus =
        guardedChecks.some((c) => c.status === 'passed') &&
        knowledgeCitations.length > 0
          ? 'partially_verified'
          : 'evidence_missing';

      extraWarnings.push(
        knowledgeCitations.length === 0
          ? 'Compliance cannot be marked verified because no active indexed Knowledge Hub policies matched this document for evidence cross-checking.'
          : 'Compliance was downgraded from verified because one or more checks lacked verified policy citations, had warnings, or carried high uncertainty.'
      );
    }
  }

  if (rawOutput.missingInformation.length > 0) {
    extraWarnings.push(
      `${rawOutput.missingInformation.length} missing information item(s) detected and flagged for review.`
    );
  }
  if (rawOutput.unreadableSections.length > 0) {
    extraWarnings.push(
      `${rawOutput.unreadableSections.length} unreadable or ambiguous section(s) detected.`
    );
  }

  const dedupedWarnings = Array.from(new Set(extraWarnings.map((w) => w.trim()).filter(Boolean))).slice(
    0,
    25
  );

  const aiAnalysis: DocumentAiAnalysis = {
    documentType: rawOutput.documentType,
    summary: rawOutput.summary,
    interpretations: rawOutput.interpretations,
    keyRisks: rawOutput.keyRisks,
    uncertaintyScore: rawOutput.uncertaintyScore,
    uncertaintyNotes: rawOutput.uncertaintyNotes,
    overallConfidence: rawOutput.overallConfidence,
  };

  const defaultValidationSummary =
    complianceStatus === 'verified_with_evidence'
      ? `Verified against ${knowledgeCitations.length} organization Knowledge Hub source(s) with supporting document quotes.`
      : complianceStatus === 'partially_verified'
        ? 'Partially verified: some checks have supporting evidence, while other checks require additional confirmation or policy evidence.'
        : complianceStatus === 'issues_detected'
          ? 'Validation detected compliance issues or failed checks that require human resolution.'
          : complianceStatus === 'evidence_missing'
            ? 'Compliance could not be verified because required document evidence or indexed Knowledge Hub policies are missing.'
            : 'No formal compliance policy assertions were applicable; facts extracted for reference.';

  const validationResult: DocumentValidationResult = {
    complianceStatus,
    summary: rawOutput.validationSummary.trim() || defaultValidationSummary,
    checks: guardedChecks,
    knowledgeCitations,
    warnings: dedupedWarnings,
  };

  const needsReview =
    complianceStatus === 'issues_detected' ||
    complianceStatus === 'evidence_missing' ||
    hasHighMissing ||
    hasUnreadable ||
    dedupedWarnings.length > 0 ||
    rawOutput.overallConfidence < 75 ||
    rawOutput.uncertaintyScore > 40;

  return {
    aiAnalysis,
    validationResult,
    recommendedStatus: needsReview ? 'needs_review' : 'completed',
  };
}
