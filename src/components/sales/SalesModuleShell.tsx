import React from 'react';
import {
  BarChart3,
  Briefcase,
  Building2,
  CalendarClock,
  Kanban,
  LayoutDashboard,
  Lock,
  MessageSquare,
  RefreshCw,
  UserPlus,
  Users,
} from 'lucide-react';
import { SALES_SECTIONS, getSalesSectionMeta } from '../../config/sales';
import type { RouteId, SalesSectionId } from '../../types';
import { Button, EmptyState, PageHeader, StatusTag } from '../ui';

const SECTION_ICONS: Record<SalesSectionId, React.ReactNode> = {
  overview: <LayoutDashboard size={15} />,
  customers: <Users size={15} />,
  leads: <UserPlus size={15} />,
  pipeline: <Kanban size={15} />,
  messages: <MessageSquare size={15} />,
  'follow-ups': <CalendarClock size={15} />,
  reports: <BarChart3 size={15} />,
};

interface SalesModuleShellProps {
  activeSection: SalesSectionId;
  organizationName: string;
  hasWorkspace: boolean;
  canViewSales: boolean;
  canViewReports: boolean;
  loading: boolean;
  error: string | null;
  onSelectSection: (section: SalesSectionId) => void;
  onRefresh: () => void;
  onNavigate: (route: RouteId) => void;
  children: React.ReactNode;
}

export function SalesModuleShell({
  activeSection,
  organizationName,
  hasWorkspace,
  canViewSales,
  canViewReports,
  loading,
  error,
  onSelectSection,
  onRefresh,
  onNavigate,
  children,
}: SalesModuleShellProps) {
  if (!hasWorkspace) {
    return (
      <div className="sos-sales-wrap">
        <PageHeader
          title="Sales & Customers"
          subtitle="Select or create a Company Workspace to access tenant-isolated CRM records."
        />
        <EmptyState
          icon={<Building2 size={22} />}
          title="No active Company Workspace"
          description="Sales & Customers records, pipelines, messages, and reports are scoped to your active company organization."
          actionLabel="Open Company Workspace"
          onAction={() => onNavigate('company-workspace')}
        />
      </div>
    );
  }

  if (!canViewSales) {
    return (
      <div className="sos-sales-wrap">
        <PageHeader
          title="Sales & Customers"
          subtitle={`Organization: ${organizationName}`}
        />
        <EmptyState
          icon={<Lock size={22} />}
          title="Sales & Customers access required"
          description="Your current role does not include the sales:view permission in this organization. Ask an Owner or Admin to update your Team permissions."
          actionLabel="View Team & Permissions"
          onAction={() => onNavigate('team')}
        />
      </div>
    );
  }

  const activeMeta = getSalesSectionMeta(activeSection);

  return (
    <div className="sos-sales-wrap">
      <PageHeader
        title="Sales & Customers"
        subtitle={`${organizationName} · ${activeMeta.description}`}
        actions={
          <>
            <StatusTag status="ok" label="Tenant Isolated" />
            <Button
              variant="secondary"
              onClick={onRefresh}
              disabled={loading}
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
              Refresh
            </Button>
          </>
        }
      />

      <nav
        className="sos-sales-subnav"
        aria-label="Sales & Customers sections"
      >
        {SALES_SECTIONS.map((sec) => {
          const isActive = sec.id === activeSection;
          const isRestricted = sec.id === 'reports' && !canViewReports;
          return (
            <a
              key={sec.id}
              href={sec.routePath}
              aria-current={isActive ? 'page' : undefined}
              className={`sos-sales-tab ${isActive ? 'on' : ''} ${
                isRestricted ? 'restricted' : ''
              }`.trim()}
              onClick={(e) => {
                e.preventDefault();
                onSelectSection(sec.id);
              }}
            >
              {SECTION_ICONS[sec.id] || <Briefcase size={15} />}
              <span>{sec.label}</span>
              {isRestricted && <Lock size={12} aria-label="Permission gated" />}
            </a>
          );
        })}
      </nav>

      {error && (
        <div className="sos-sales-error" role="alert">
          <span>{error}</span>
          <Button variant="secondary" onClick={onRefresh}>
            Retry
          </Button>
        </div>
      )}

      <div className="sos-sales-body">{children}</div>
    </div>
  );
}
