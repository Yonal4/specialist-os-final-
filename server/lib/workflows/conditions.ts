import type {
  WorkflowConditionRule,
  WorkflowEdgeDefinition,
  WorkflowStepDefinition,
} from './types.ts';

export interface WorkflowEvaluationContext {
  organizationId: string;
  workflowName: string;
  runId: string;
  input: Record<string, unknown>;
  steps: Record<string, Record<string, unknown>>;
  lastOutput: Record<string, unknown> | null;
}

const BLOCKED_PATH_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

export function resolveContextPath(
  context: WorkflowEvaluationContext,
  rawPath: string
): unknown {
  const cleaned = rawPath.trim();
  if (!cleaned) return undefined;

  const segments = cleaned.split('.').filter(Boolean);
  if (segments.length === 0) return undefined;
  if (segments.some((seg) => BLOCKED_PATH_SEGMENTS.has(seg))) {
    return undefined;
  }

  let current: unknown = context as unknown;
  for (const segment of segments) {
    if (current === null || current === undefined) return undefined;
    if (typeof current !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(current, segment)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

export function renderWorkflowTemplate(
  template: string,
  context: WorkflowEvaluationContext
): string {
  if (!template) return '';
  return template.replace(/\{\{\s*([a-zA-Z0-9_.\-]+)\s*\}\}/g, (_match, expr: string) => {
    const resolved = resolveContextPath(context, expr);
    if (resolved === undefined || resolved === null) return '';
    if (typeof resolved === 'string') return resolved;
    if (typeof resolved === 'number' || typeof resolved === 'boolean') {
      return String(resolved);
    }
    try {
      return JSON.stringify(resolved);
    } catch {
      return '';
    }
  });
}

function toStringValue(val: unknown): string {
  if (val === undefined || val === null) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return '';
  }
}

export function evaluateConditionRule(
  rule: WorkflowConditionRule,
  context: WorkflowEvaluationContext
): boolean {
  const actual = resolveContextPath(context, rule.field);
  const expectedRaw = rule.value ?? '';

  switch (rule.operator) {
    case 'exists':
      return actual !== undefined && actual !== null && String(actual).trim() !== '';
    case 'is_true':
      return (
        actual === true ||
        String(actual).trim().toLowerCase() === 'true' ||
        actual === 1
      );
    case 'is_false':
      return (
        actual === false ||
        String(actual).trim().toLowerCase() === 'false' ||
        actual === 0
      );
    case 'equals':
      return (
        toStringValue(actual).trim().toLowerCase() ===
        expectedRaw.trim().toLowerCase()
      );
    case 'not_equals':
      return (
        toStringValue(actual).trim().toLowerCase() !==
        expectedRaw.trim().toLowerCase()
      );
    case 'contains':
      return toStringValue(actual)
        .toLowerCase()
        .includes(expectedRaw.trim().toLowerCase());
    case 'not_contains':
      return !toStringValue(actual)
        .toLowerCase()
        .includes(expectedRaw.trim().toLowerCase());
    case 'greater_than': {
      const a = Number(actual);
      const b = Number(expectedRaw);
      if (Number.isNaN(a) || Number.isNaN(b)) return false;
      return a > b;
    }
    case 'less_than': {
      const a = Number(actual);
      const b = Number(expectedRaw);
      if (Number.isNaN(a) || Number.isNaN(b)) return false;
      return a < b;
    }
    default:
      return false;
  }
}

export function evaluateEdgeMatch(
  edge: WorkflowEdgeDefinition,
  context: WorkflowEvaluationContext
): boolean {
  if (!edge.rules || edge.rules.length === 0) {
    return false;
  }
  if (edge.matchMode === 'any') {
    return edge.rules.some((rule) => evaluateConditionRule(rule, context));
  }
  return edge.rules.every((rule) => evaluateConditionRule(rule, context));
}

export function selectOutgoingEdge(params: {
  step: WorkflowStepDefinition;
  outgoingEdges: WorkflowEdgeDefinition[];
  context: WorkflowEvaluationContext;
}): {
  selectedEdge: WorkflowEdgeDefinition | null;
  branchLabel: string;
  evaluationSummary: string;
} {
  const { outgoingEdges, context } = params;
  if (outgoingEdges.length === 0) {
    return {
      selectedEdge: null,
      branchLabel: 'terminal',
      evaluationSummary: 'No outgoing connections; workflow branch completed.',
    };
  }

  // First check explicit conditional edges (edges with rules that are not pure default fallback)
  const conditionalEdges = outgoingEdges.filter(
    (edge) => !edge.isDefault && edge.rules.length > 0
  );

  for (const edge of conditionalEdges) {
    if (evaluateEdgeMatch(edge, context)) {
      return {
        selectedEdge: edge,
        branchLabel: edge.label || edge.targetStepId,
        evaluationSummary: `Condition matched branch "${edge.label || edge.targetStepId}" (${edge.rules.map((r) => `${r.field} ${r.operator} ${r.value}`).join(', ')}).`,
      };
    }
  }

  // Next prefer explicit default edge if present
  const defaultEdge = outgoingEdges.find((edge) => edge.isDefault);
  if (defaultEdge) {
    return {
      selectedEdge: defaultEdge,
      branchLabel: defaultEdge.label || 'Default',
      evaluationSummary:
        conditionalEdges.length > 0
          ? `No conditional rules matched; routed to default branch "${defaultEdge.label || defaultEdge.targetStepId}".`
          : `Routed to "${defaultEdge.label || defaultEdge.targetStepId}".`,
    };
  }

  // Finally fall back to unconditional edge (no rules) if present
  const unconditional = outgoingEdges.find((edge) => edge.rules.length === 0);
  if (unconditional) {
    return {
      selectedEdge: unconditional,
      branchLabel: unconditional.label || 'Next',
      evaluationSummary: `Routed sequentially via "${unconditional.label || unconditional.targetStepId}".`,
    };
  }

  return {
    selectedEdge: null,
    branchLabel: 'unmatched_stop',
    evaluationSummary:
      'No conditional branches matched and no default branch was configured.',
  };
}
