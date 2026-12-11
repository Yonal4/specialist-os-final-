import { env } from '../../config/env.ts';
import type {
  BillingInterval,
  BillingPlanDefinition,
  PlanComparisonRow,
  PlanId,
  PlanLimits,
  StripeConfigurationStatus,
  SubscriptionStatus,
} from './types.ts';

interface StaticPlanSpec {
  id: PlanId;
  name: string;
  tagline: string;
  description: string;
  badge: string;
  highlighted: boolean;
  monthlyPriceUsd: number;
  annualPriceUsd: number;
  limits: PlanLimits;
  features: string[];
}

const PLAN_SPECS: Record<PlanId, StaticPlanSpec> = {
  starter: {
    id: 'starter',
    name: 'Starter',
    tagline: 'Core workspace & metered AI foundation',
    description:
      'Designed for lean teams piloting AI Workspace, Knowledge Hub, and governed workflows.',
    badge: 'Free Tier',
    highlighted: false,
    monthlyPriceUsd: 0,
    annualPriceUsd: 0,
    limits: {
      teamMembers: 5,
      aiRequests: 100,
      aiTokens: 250_000,
      agentRuns: 25,
      workflowRuns: 20,
      documents: 15,
    },
    features: [
      'Up to 5 team seats & pending invites',
      '100 monthly AI Workspace & Orchestrator requests',
      '250,000 monthly AI tokens',
      '25 specialist agent runs & 20 workflow runs / month',
      '15 Document Intelligence analyses / month',
      'Standard RBAC & operational activity timeline',
    ],
  },
  business: {
    id: 'business',
    name: 'Business',
    tagline: 'High-throughput operations & governance',
    description:
      'Built for growing organizations running multi-department agents, document pipelines, and approvals.',
    badge: 'Most Popular',
    highlighted: true,
    monthlyPriceUsd: 49,
    annualPriceUsd: 468,
    limits: {
      teamMembers: 25,
      aiRequests: 2_000,
      aiTokens: 5_000_000,
      agentRuns: 500,
      workflowRuns: 500,
      documents: 250,
    },
    features: [
      'Up to 25 team seats with custom RBAC overrides',
      '2,000 monthly AI requests & 5M AI tokens',
      '500 specialist agent runs / month',
      '500 automated workflow runs / month',
      '250 Document Intelligence analyses / month',
      'Analytics CSV/JSON export & priority approval routing',
    ],
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise',
    tagline: 'Organization-wide AI scale & audit controls',
    description:
      'Maximum operational headroom for large teams with extensive document automation and compliance logs.',
    badge: 'Full Scale',
    highlighted: false,
    monthlyPriceUsd: 199,
    annualPriceUsd: 1_908,
    limits: {
      teamMembers: 250,
      aiRequests: 25_000,
      aiTokens: 50_000_000,
      agentRuns: 5_000,
      workflowRuns: 5_000,
      documents: 2_500,
    },
    features: [
      'Up to 250 team seats & delegated role policies',
      '25,000 monthly AI requests & 50M AI tokens',
      '5,000 specialist agent runs / month',
      '5,000 automated workflow runs / month',
      '2,500 Document Intelligence analyses / month',
      'Full Security Audit separation & billing event history',
    ],
  },
};

export const PLAN_COMPARISON_ROWS: PlanComparisonRow[] = [
  {
    id: 'team_seats',
    label: 'Team seats (active + pending invites)',
    category: 'Quotas',
    starter: '5 seats',
    business: '25 seats',
    enterprise: '250 seats',
  },
  {
    id: 'ai_requests',
    label: 'Monthly AI & Orchestrator requests',
    category: 'Quotas',
    starter: '100 / mo',
    business: '2,000 / mo',
    enterprise: '25,000 / mo',
  },
  {
    id: 'ai_tokens',
    label: 'Monthly AI token allowance',
    category: 'Quotas',
    starter: '250,000 tokens',
    business: '5,000,000 tokens',
    enterprise: '50,000,000 tokens',
  },
  {
    id: 'agent_runs',
    label: 'Monthly Specialist Agent executions',
    category: 'Quotas',
    starter: '25 runs',
    business: '500 runs',
    enterprise: '5,000 runs',
  },
  {
    id: 'workflow_runs',
    label: 'Monthly automated workflow runs',
    category: 'Quotas',
    starter: '20 runs',
    business: '500 runs',
    enterprise: '5,000 runs',
  },
  {
    id: 'documents',
    label: 'Monthly Document Intelligence analyses',
    category: 'Quotas',
    starter: '15 docs',
    business: '250 docs',
    enterprise: '2,500 docs',
  },
  {
    id: 'rbac_overrides',
    label: 'Per-member RBAC overrides & role policies',
    category: 'Security & Governance',
    starter: 'Included',
    business: 'Included',
    enterprise: 'Included',
  },
  {
    id: 'audit_exports',
    label: 'Analytics & Security Audit CSV/JSON exports',
    category: 'Security & Governance',
    starter: 'Standard',
    business: 'Full Export',
    enterprise: 'Full Export + Priority',
  },
  {
    id: 'human_approvals',
    label: 'Human Approval gates & Google Workspace tools',
    category: 'Platform',
    starter: 'Included',
    business: 'Included',
    enterprise: 'Included',
  },
];

function readEnvStr(key: string, fallback?: string): string {
  const fromProcess = process.env[key];
  if (typeof fromProcess === 'string') {
    return fromProcess.trim();
  }
  return (fallback || '').trim();
}

export function getStripeSecretKey(): string {
  return readEnvStr('STRIPE_SECRET_KEY', env.STRIPE_SECRET_KEY);
}

export function getStripeWebhookSecret(): string {
  return readEnvStr('STRIPE_WEBHOOK_SECRET', env.STRIPE_WEBHOOK_SECRET);
}

export function getStripePublishableKey(): string {
  return readEnvStr('STRIPE_PUBLISHABLE_KEY', env.STRIPE_PUBLISHABLE_KEY);
}

export function getStripePriceIdForPlan(
  plan: Exclude<PlanId, 'starter'>,
  interval: BillingInterval
): string {
  if (plan === 'business' && interval === 'monthly') {
    return readEnvStr(
      'STRIPE_PRICE_BUSINESS_MONTHLY',
      env.STRIPE_PRICE_BUSINESS_MONTHLY
    );
  }
  if (plan === 'business' && interval === 'annual') {
    return readEnvStr(
      'STRIPE_PRICE_BUSINESS_ANNUAL',
      env.STRIPE_PRICE_BUSINESS_ANNUAL
    );
  }
  if (plan === 'enterprise' && interval === 'monthly') {
    return readEnvStr(
      'STRIPE_PRICE_ENTERPRISE_MONTHLY',
      env.STRIPE_PRICE_ENTERPRISE_MONTHLY
    );
  }
  return readEnvStr(
    'STRIPE_PRICE_ENTERPRISE_ANNUAL',
    env.STRIPE_PRICE_ENTERPRISE_ANNUAL
  );
}

export function resolvePlanFromStripePriceId(priceId: string): {
  plan: PlanId;
  interval: BillingInterval;
} | null {
  const clean = priceId.trim();
  if (!clean) return null;

  const map: Array<{
    priceId: string;
    plan: Exclude<PlanId, 'starter'>;
    interval: BillingInterval;
  }> = [
    {
      priceId: getStripePriceIdForPlan('business', 'monthly'),
      plan: 'business',
      interval: 'monthly',
    },
    {
      priceId: getStripePriceIdForPlan('business', 'annual'),
      plan: 'business',
      interval: 'annual',
    },
    {
      priceId: getStripePriceIdForPlan('enterprise', 'monthly'),
      plan: 'enterprise',
      interval: 'monthly',
    },
    {
      priceId: getStripePriceIdForPlan('enterprise', 'annual'),
      plan: 'enterprise',
      interval: 'annual',
    },
  ];

  const found = map.find((item) => item.priceId && item.priceId === clean);
  if (!found) return null;
  return { plan: found.plan, interval: found.interval };
}

export function getStripeConfigurationStatus(): StripeConfigurationStatus {
  const secretKey = getStripeSecretKey();
  const webhookSecret = getStripeWebhookSecret();
  const publishableKey = getStripePublishableKey();

  const businessMonthly = Boolean(getStripePriceIdForPlan('business', 'monthly'));
  const businessAnnual = Boolean(getStripePriceIdForPlan('business', 'annual'));
  const enterpriseMonthly = Boolean(getStripePriceIdForPlan('enterprise', 'monthly'));
  const enterpriseAnnual = Boolean(getStripePriceIdForPlan('enterprise', 'annual'));

  const missingEnvVars: string[] = [];
  if (!secretKey) missingEnvVars.push('STRIPE_SECRET_KEY');
  if (!webhookSecret) missingEnvVars.push('STRIPE_WEBHOOK_SECRET');
  if (!businessMonthly) missingEnvVars.push('STRIPE_PRICE_BUSINESS_MONTHLY');
  if (!enterpriseMonthly) missingEnvVars.push('STRIPE_PRICE_ENTERPRISE_MONTHLY');

  return {
    provider: 'stripe',
    configured: Boolean(secretKey),
    webhookConfigured: Boolean(webhookSecret),
    publishableKeyConfigured: Boolean(publishableKey),
    configuredPrices: {
      businessMonthly,
      businessAnnual,
      enterpriseMonthly,
      enterpriseAnnual,
    },
    missingEnvVars,
  };
}

export function listBillingPlanDefinitions(): BillingPlanDefinition[] {
  const businessMonthly = Boolean(getStripePriceIdForPlan('business', 'monthly'));
  const businessAnnual = Boolean(getStripePriceIdForPlan('business', 'annual'));
  const enterpriseMonthly = Boolean(getStripePriceIdForPlan('enterprise', 'monthly'));
  const enterpriseAnnual = Boolean(getStripePriceIdForPlan('enterprise', 'annual'));

  return (['starter', 'business', 'enterprise'] as const).map((id) => {
    const spec = PLAN_SPECS[id];
    return {
      ...spec,
      currency: 'USD',
      limits: { ...spec.limits },
      features: [...spec.features],
      stripeMonthlyConfigured:
        id === 'starter'
          ? true
          : id === 'business'
            ? businessMonthly
            : enterpriseMonthly,
      stripeAnnualConfigured:
        id === 'starter'
          ? true
          : id === 'business'
            ? businessAnnual
            : enterpriseAnnual,
    };
  });
}

export function getPlanDefinition(plan: PlanId): BillingPlanDefinition {
  const all = listBillingPlanDefinitions();
  return all.find((p) => p.id === plan) || all[0]!;
}

export function getEffectiveLimitPlan(
  plan: PlanId,
  status: SubscriptionStatus
): PlanId {
  // Active, trialing, or temporary past_due grace keeps the subscribed tier's limits;
  // canceled, incomplete, or unpaid subscriptions fall back strictly to Starter limits.
  if (status === 'active' || status === 'trialing' || status === 'past_due') {
    return plan;
  }
  return 'starter';
}

export function getPlanLimits(plan: PlanId): PlanLimits {
  return { ...PLAN_SPECS[plan].limits };
}
