import { useCallback, useEffect, useState } from 'react';
import { AppShell } from './components/layout/AppShell';
import { CreateCompanyModal } from './components/workspace/CreateCompanyModal';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { WorkspaceProvider, useWorkspace } from './contexts/WorkspaceContext';
import { AgentsPage } from './pages/AgentsPage';
import { AIWorkspacePage } from './pages/AIWorkspacePage';
import { AuthRouter } from './pages/AuthPages';
import { CompanyWorkspacePage } from './pages/CompanyWorkspacePage';
import { DashboardPage } from './pages/DashboardPage';
import { DocumentsPage } from './pages/DocumentsPage';
import { IntegrationsPage } from './pages/IntegrationsPage';
import { KnowledgePage } from './pages/KnowledgePage';
import { ApprovalsPage } from './pages/ApprovalsPage';
import { WorkflowsPage } from './pages/WorkflowsPage';
import { ActivityPage } from './pages/ActivityPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { BillingPage } from './pages/BillingPage';
import { SalesPage } from './pages/SalesPage';
import { MarketingPage } from './pages/MarketingPage';
import { TeamPage } from './pages/TeamPage';
import {
  HelpPage,
  NotFoundPage,
  SettingsPage,
} from './pages/FoundationPages';
import {
  buildSalesSectionHash,
  getSalesSectionMeta,
  parseSalesSubroute,
} from './config/sales';
import type { PendingAiDraft, RouteId, SalesSectionId } from './types';

const VALID_ROUTES = new Set<RouteId>([
  'dashboard',
  'ai-workspace',
  'company-workspace',
  'sales-customers',
  'marketing',
  'agents',
  'knowledge',
  'documents',
  'workflows',
  'approvals',
  'activity',
  'analytics',
  'integrations',
  'team',
  'billing',
  'settings',
  'help',
]);

const AUTH_HASHES = new Set([
  'login',
  'signup',
  'forgot-password',
  'reset-password',
  'verify-email',
  'session-expired',
]);

const HASH_ALIASES: Record<string, RouteId> = {
  home: 'dashboard',
  chat: 'ai-workspace',
  workspace: 'company-workspace',
  sales: 'sales-customers',
  crm: 'sales-customers',
};

function getRouteStateFromHash(): {
  route: RouteId | null;
  salesSection: SalesSectionId;
} {
  const rawHash = window.location.hash.replace(/^#/, '');
  const salesMatch = parseSalesSubroute(rawHash);
  if (salesMatch.matched) {
    return salesMatch.valid
      ? { route: 'sales-customers', salesSection: salesMatch.section }
      : { route: null, salesSection: 'overview' };
  }

  const [hashPath] = rawHash.split('?');
  if (!hashPath || AUTH_HASHES.has(hashPath)) {
    return { route: 'dashboard', salesSection: 'overview' };
  }
  const mapped = HASH_ALIASES[hashPath] ?? (hashPath as RouteId);
  return {
    route: VALID_ROUTES.has(mapped) ? mapped : null,
    salesSection: 'overview',
  };
}

const DEFAULT_SEO_TITLE =
  'Specialist OS | AI-Powered Specialist Management Platform';

const ROUTE_TITLES: Record<RouteId, string> = {
  dashboard: 'Dashboard | Specialist OS',
  'ai-workspace': 'AI Workspace | Specialist OS',
  'company-workspace': 'Company Workspace | Specialist OS',
  'sales-customers': 'Sales & Customers | Specialist OS',
  marketing: 'Marketing | Specialist OS',
  agents: 'AI Agents | Specialist OS',
  knowledge: 'Knowledge Hub | Specialist OS',
  documents: 'Documents | Specialist OS',
  workflows: 'Workflows | Specialist OS',
  approvals: 'Approvals | Specialist OS',
  activity: 'Activity | Specialist OS',
  analytics: 'Analytics | Specialist OS',
  integrations: 'Integrations | Specialist OS',
  team: 'Team | Specialist OS',
  billing: 'Billing | Specialist OS',
  settings: 'Settings | Specialist OS',
  help: 'Help Center | Specialist OS',
};

function AuthenticatedApp() {
  const { authStatus } = useAuth();
  const { activeBundle } = useWorkspace();
  const [routeState, setRouteState] = useState<{
    route: RouteId | null;
    salesSection: SalesSectionId;
  }>(() => getRouteStateFromHash());
  const [pendingAiDraft, setPendingAiDraft] = useState<PendingAiDraft | null>(null);

  const { route, salesSection } = routeState;

  useEffect(() => {
    const onHashChange = () => {
      setRouteState(getRouteStateFromHash());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    if (authStatus !== 'authenticated') {
      document.title = DEFAULT_SEO_TITLE;
      return;
    }
    if (route === 'sales-customers') {
      const sectionMeta = getSalesSectionMeta(salesSection);
      document.title = `${sectionMeta.label} — Sales & Customers | Specialist OS`;
      return;
    }
    const activeTitle = route
      ? ROUTE_TITLES[route] || DEFAULT_SEO_TITLE
      : 'Page Not Found | Specialist OS';
    document.title = activeTitle;
  }, [authStatus, route, salesSection]);

  const navigate = useCallback((nextRoute: RouteId) => {
    if (nextRoute === 'sales-customers') {
      const nextHash = buildSalesSectionHash('overview');
      window.location.hash = nextHash;
      setRouteState({ route: 'sales-customers', salesSection: 'overview' });
      return;
    }
    window.location.hash = nextRoute;
    setRouteState({ route: nextRoute, salesSection: 'overview' });
  }, []);

  const navigateSalesSection = useCallback((section: SalesSectionId) => {
    window.location.hash = buildSalesSectionHash(section);
    setRouteState({ route: 'sales-customers', salesSection: section });
  }, []);

  const handleStartAiChat = useCallback(
    (draft: PendingAiDraft) => {
      setPendingAiDraft(draft);
      navigate('ai-workspace');
    },
    [navigate]
  );

  const handleConsumePendingDraft = useCallback(() => {
    setPendingAiDraft(null);
  }, []);

  if (authStatus !== 'authenticated') {
    return <AuthRouter />;
  }

  const activeWorkspace = activeBundle?.organization.name || '';
  const activeNavRoute: RouteId = route ?? 'dashboard';

  const renderPage = () => {
    switch (route) {
      case 'dashboard':
        return (
          <DashboardPage
            onNavigate={navigate}
            onStartAiChat={handleStartAiChat}
          />
        );
      case 'ai-workspace':
        return (
          <AIWorkspacePage
            pendingDraft={pendingAiDraft}
            onConsumePendingDraft={handleConsumePendingDraft}
            onNavigate={navigate}
          />
        );
      case 'company-workspace':
        return <CompanyWorkspacePage onNavigate={navigate} />;
      case 'sales-customers':
        return (
          <SalesPage
            section={salesSection}
            onSelectSection={navigateSalesSection}
            onNavigate={navigate}
          />
        );
      case 'marketing':
        return <MarketingPage onNavigate={navigate} />;
      case 'agents':
        return <AgentsPage />;
      case 'knowledge':
        return <KnowledgePage />;
      case 'documents':
        return <DocumentsPage onNavigate={navigate} />;
      case 'workflows':
        return <WorkflowsPage onNavigate={navigate} />;
      case 'approvals':
        return <ApprovalsPage onNavigate={navigate} />;
      case 'activity':
        return <ActivityPage onNavigate={navigate} />;
      case 'analytics':
        return <AnalyticsPage onNavigate={navigate} />;
      case 'integrations':
        return <IntegrationsPage />;
      case 'team':
        return <TeamPage onNavigate={navigate} />;
      case 'billing':
        return <BillingPage onNavigate={navigate} />;
      case 'settings':
        return <SettingsPage activeWorkspace={activeWorkspace} />;
      case 'help':
        return <HelpPage />;
      default:
        return <NotFoundPage onNavigate={navigate} />;
    }
  };

  return (
    <>
      <AppShell
        currentRoute={activeNavRoute}
        activeWorkspace={activeWorkspace}
        onNavigate={navigate}
      >
        {renderPage()}
      </AppShell>
      <CreateCompanyModal onCreated={navigate} />
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <WorkspaceProvider>
        <AuthenticatedApp />
      </WorkspaceProvider>
    </AuthProvider>
  );
}
