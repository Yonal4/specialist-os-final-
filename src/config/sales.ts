import type { SalesSectionConfig, SalesSectionId } from '../types/sales';

export const SALES_SECTIONS: readonly SalesSectionConfig[] = [
  {
    id: 'overview',
    label: 'Overview',
    routePath: '#sales-customers/overview',
    description: 'Revenue health, customer metrics, pipeline value & upcoming follow-ups',
    stageOwner: 'Foundation & Reporting',
  },
  {
    id: 'customers',
    label: 'Customers',
    routePath: '#sales-customers/customers',
    description: 'Customer directory, account lifecycle, contact profiles & engagement history',
    stageOwner: 'Customer CRM Core',
  },
  {
    id: 'leads',
    label: 'Leads',
    routePath: '#sales-customers/leads',
    description: 'Lead capture, qualification scoring, ownership & customer conversion',
    stageOwner: 'Lead Management',
  },
  {
    id: 'pipeline',
    label: 'Sales Pipeline',
    routePath: '#sales-customers/pipeline',
    description: 'Deal stages, revenue forecasting, win probabilities & approval gates',
    stageOwner: 'Deal Pipeline',
  },
  {
    id: 'messages',
    label: 'Messages',
    routePath: '#sales-customers/messages',
    description: 'Customer communication threads synced with connected email and messaging tools',
    stageOwner: 'Omnichannel Messaging',
  },
  {
    id: 'follow-ups',
    label: 'Follow-ups',
    routePath: '#sales-customers/follow-ups',
    description: 'Scheduled tasks, outreach cadences & AI-assisted next-step reminders',
    stageOwner: 'Follow-up Automation',
  },
  {
    id: 'reports',
    label: 'Sales Reports',
    routePath: '#sales-customers/reports',
    description: 'Pipeline conversion, stage velocity, rep performance & exportable summaries',
    stageOwner: 'Sales Analytics',
    requiredPermission: 'sales:reports',
  },
] as const;

export const VALID_SALES_SECTIONS = new Set<SalesSectionId>(
  SALES_SECTIONS.map((section) => section.id)
);

export function getSalesSectionMeta(section: SalesSectionId): SalesSectionConfig {
  return (
    SALES_SECTIONS.find((item) => item.id === section) || SALES_SECTIONS[0]
  );
}

export function buildSalesSectionHash(section: SalesSectionId): string {
  return section === 'overview'
    ? 'sales-customers/overview'
    : `sales-customers/${section}`;
}

export function parseSalesSubroute(rawHash: string): {
  matched: boolean;
  valid: boolean;
  section: SalesSectionId;
} {
  const cleaned = rawHash.replace(/^#/, '');
  const [hashPath, queryString = ''] = cleaned.split('?');

  if (hashPath === 'sales-customers') {
    const params = new URLSearchParams(queryString);
    const requested = params.get('section') as SalesSectionId | null;
    if (requested) {
      return VALID_SALES_SECTIONS.has(requested)
        ? { matched: true, valid: true, section: requested }
        : { matched: true, valid: false, section: 'overview' };
    }
    return { matched: true, valid: true, section: 'overview' };
  }

  if (hashPath.startsWith('sales-customers/')) {
    const sub = hashPath.slice('sales-customers/'.length) as SalesSectionId;
    if (VALID_SALES_SECTIONS.has(sub)) {
      return { matched: true, valid: true, section: sub };
    }
    return { matched: true, valid: false, section: 'overview' };
  }

  return { matched: false, valid: false, section: 'overview' };
}
