import type { AiAttachmentInput } from '../lib/ai/types.ts';
import { getOrchestratorModelClient } from '../lib/orchestrator/planner.ts';
import { teamStore } from './teamStore.ts';

export type ChatExecutionRoute = 'direct' | 'orchestrator';

export interface ChatRouteDecision {
  route: ChatExecutionRoute;
  reason: string;
}

const SIMPLE_GREETING_REGEX =
  /^(?:hi|hello|hey|good\s+(?:morning|afternoon|evening)|thanks?|thank\s+you|ok(?:ay)?|got\s+it|sounds\s+good|yes|no|sure|who\s+are\s+you|what\s+can\s+you\s+do|help)[!.?\s]*$/i;

const INTEGRATION_AND_SENSITIVE_PATTERNS: RegExp[] = [
  /\b(?:gmail|google\s+drive|gdrive|slack|shopify|dhl)\b/i,
  /\b(?:send\s+(?:an?\s+)?email|email\s+(?:to|our|the)|reply\s+to\s+(?:this|the)\s+email|check\s+(?:my|our)\s+inbox)\b/i,
  /\b(?:post\s+(?:a\s+)?(?:message|alert|update|announcement)\s+(?:in|to|on)\s+(?:slack|#)|notify\s+(?:the\s+)?team\s+(?:in|on)\s+slack)\b/i,
  /\b(?:track\s+(?:my\s+|the\s+|a\s+)?(?:shipment|parcel|package|order)|tracking\s+number|waybill)\b/i,
  /\b(?:list|check|fetch|pull)\s+(?:recent\s+)?(?:drive\s+files|orders|shopify\s+orders|slack\s+channels|gmail\s+messages)\b/i,
  /\b(?:issue\s+(?:a\s+)?refund|process\s+(?:a\s+)?refund|approve\s+(?:a\s+)?(?:payout|transfer|payment|invoice)|wire\s+transfer|delete\s+(?:the\s+)?(?:record|records|files|account))\b/i,
];

const SPECIALIST_WORKFLOW_DOCUMENT_PATTERNS: RegExp[] = [
  /\b(?:knowledge\s+hub|company\s+knowledge|internal\s+knowledge|document\s+intelligence|analyzed\s+documents)\b/i,
  /\b(?:our\s+(?:company\s+)?(?:policy|policies|sop|sops|handbook|guidelines|compliance)|internal\s+(?:policy|sop|procedure|process))\b/i,
  /\b(?:compliance\s+(?:check|review|audit|gap|risk)|regulatory\s+(?:review|check)|risk\s+assessment|contract\s+review|audit\s+(?:this|the|our))\b/i,
  /\b(?:vendor\s+onboarding|supplier\s+(?:contract|onboarding|evaluation)|procurement\s+(?:plan|review|checklist))\b/i,
  /\b(?:extract\s+(?:structured\s+)?(?:data|fields|line\s+items|entities|metrics)|cross[- ]?check|cross[- ]?reference)\b/i,
  /\b(?:multi[- ]?step|step[- ]?by[- ]?step\s+(?:plan|workflow|process|breakdown)|operational\s+(?:plan|process|workflow)|workflow\s+(?:plan|execution|automation))\b/i,
  /\b(?:specialist\s+(?:agent|review|team)|delegate\s+to)\b/i,
];

const STRUCTURED_DOCUMENT_MIME_TYPES = new Set([
  'application/pdf',
  'text/csv',
  'application/json',
  'application/xml',
  'text/xml',
]);

const ANALYTICAL_ATTACHMENT_VERB_REGEX =
  /\b(?:analyze|review|audit|extract|verify|check|compliance|contract|invoice|parse|inspect|compare|validate|reconcile)\b/i;

function canUseOrchestrator(params: {
  scope: 'organization' | 'personal';
  organizationId: string;
  userId: string;
}): boolean {
  if (!getOrchestratorModelClient().isConfigured()) {
    return false;
  }
  if (params.scope !== 'organization') {
    return true;
  }
  try {
    return teamStore.hasPermission(
      params.organizationId,
      params.userId,
      'orchestrator:run'
    );
  } catch {
    return false;
  }
}

export function classifyChatRoute(params: {
  prompt: string;
  attachments?: AiAttachmentInput[];
  scope: 'organization' | 'personal';
  organizationId: string;
  userId: string;
}): ChatRouteDecision {
  const trimmed = params.prompt.trim();
  const attachments = params.attachments || [];

  if (
    !canUseOrchestrator({
      scope: params.scope,
      organizationId: params.organizationId,
      userId: params.userId,
    })
  ) {
    return {
      route: 'direct',
      reason: 'Direct conversational path (orchestration unavailable or unpermitted).',
    };
  }

  // 1. Sensitive writes or external app / integration tool requests always use orchestrated governance
  for (const pattern of INTEGRATION_AND_SENSITIVE_PATTERNS) {
    if (pattern.test(trimmed)) {
      return {
        route: 'orchestrator',
        reason: 'Detected integration tool lookup or sensitive action requiring governance.',
      };
    }
  }

  // 2. Attachments requiring structured document/data analysis or multi-file coordination
  if (attachments.length > 0) {
    const hasStructuredDoc = attachments.some((att) =>
      STRUCTURED_DOCUMENT_MIME_TYPES.has(att.mimeType)
    );
    if (
      hasStructuredDoc ||
      attachments.length >= 2 ||
      ANALYTICAL_ATTACHMENT_VERB_REGEX.test(trimmed) ||
      !trimmed
    ) {
      return {
        route: 'orchestrator',
        reason: 'Detected document or multi-file analysis request.',
      };
    }
  }

  // 3. Simple greetings / pleasantries respond immediately via direct chat
  if (SIMPLE_GREETING_REGEX.test(trimmed)) {
    return {
      route: 'direct',
      reason: 'Simple conversational greeting or acknowledgment.',
    };
  }

  // 4. Specialist domain, compliance, Knowledge Hub, Document Intelligence, or multi-step workflows
  for (const pattern of SPECIALIST_WORKFLOW_DOCUMENT_PATTERNS) {
    if (pattern.test(trimmed)) {
      return {
        route: 'orchestrator',
        reason: 'Detected specialist, knowledge, compliance, or multi-step operational task.',
      };
    }
  }

  // 5. Long multi-clause operational requests with multiple action verbs
  if (trimmed.length >= 220) {
    const actionMatches = trimmed.match(
      /\b(?:analyze|review|audit|extract|verify|check|plan|prepare|create|compare|coordinate|track|draft)\b/gi
    );
    if (actionMatches && actionMatches.length >= 2) {
      return {
        route: 'orchestrator',
        reason: 'Detected complex multi-part operational request.',
      };
    }
  }

  return {
    route: 'direct',
    reason: 'Simple or general conversational request.',
  };
}
