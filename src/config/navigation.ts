import { NavItem, RouteId } from '../types';

export const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', description: 'Operations overview & live status' },
  { id: 'ai-workspace', label: 'AI Workspace', description: 'Chat and collaborate with AI specialists' },
  { id: 'company-workspace', label: 'Company Workspace', description: 'Shared department queues & tasks' },
  { id: 'sales-customers', label: 'Sales & Customers', description: 'CRM, leads, pipeline, messages, follow-ups & reports' },
  { id: 'marketing', label: 'Marketing', description: 'Campaigns, content, audiences & marketing automation' },
  { id: 'agents', label: 'AI Agents', description: 'Specialized agents working across tools' },
  { id: 'knowledge', label: 'Knowledge Hub', description: 'Documents your agents learn from' },
  { id: 'documents', label: 'Documents', description: 'Upload files to extract and verify' },
  { id: 'workflows', label: 'Workflows', description: 'Automated multi-step business pipelines' },
  { id: 'approvals', label: 'Approvals', description: 'Review items awaiting sign-off' },
  { id: 'activity', label: 'Activity', description: 'Timeline of agent and team actions' },
  { id: 'analytics', label: 'Analytics', description: 'Productivity & task completion metrics' },
  { id: 'integrations', label: 'Integrations', description: 'Connected business tools & apps' },
  { id: 'team', label: 'Team', description: 'Workspace members and roles' },
  { id: 'billing', label: 'Billing', description: 'Subscription plans, invoices & usage limits' },
  { id: 'settings', label: 'Settings', description: 'Workspace and account preferences' },
];

export const QUICK_ACTIONS: { label: string; route: RouteId }[] = [
  { label: 'Analyze documents', route: 'documents' },
  { label: 'Check compliance', route: 'approvals' },
  { label: 'Track shipment', route: 'activity' },
  { label: 'Generate report', route: 'analytics' },
];
