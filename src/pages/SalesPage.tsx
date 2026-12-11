import React, { useCallback, useEffect, useState } from 'react';
import { SalesModuleShell } from '../components/sales/SalesModuleShell';
import {
  SalesCustomersView,
  SalesFollowUpsView,
  SalesLeadsView,
  SalesMessagesView,
  SalesOverviewView,
  SalesPipelineView,
  SalesReportsView,
} from '../components/sales/SalesSectionViews';
import { SkeletonCard } from '../components/ui';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { ApiClientError, apiClient } from '../lib/api';
import type {
  RouteId,
  SalesArchitectureResponse,
  SalesCustomersListResponse,
  SalesFollowUpsListResponse,
  SalesLeadsListResponse,
  SalesOverviewResponse,
  SalesPipelineResponse,
  SalesReportsResponse,
  SalesSectionId,
  SalesThreadsListResponse,
} from '../types';

interface SalesPageProps {
  section: SalesSectionId;
  onSelectSection: (section: SalesSectionId) => void;
  onNavigate: (route: RouteId) => void;
}

export function SalesPage({
  section,
  onSelectSection,
  onNavigate,
}: SalesPageProps) {
  const { activeOrganizationId, activeBundle, hasPermission } = useWorkspace();
  const canViewSales = hasPermission('sales:view');
  const canViewReports = hasPermission('sales:reports');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [architecture, setArchitecture] =
    useState<SalesArchitectureResponse | null>(null);
  const [overview, setOverview] = useState<SalesOverviewResponse | null>(null);
  const [customers, setCustomers] =
    useState<SalesCustomersListResponse | null>(null);
  const [leads, setLeads] = useState<SalesLeadsListResponse | null>(null);
  const [pipeline, setPipeline] = useState<SalesPipelineResponse | null>(null);
  const [threads, setThreads] = useState<SalesThreadsListResponse | null>(null);
  const [followUps, setFollowUps] =
    useState<SalesFollowUpsListResponse | null>(null);
  const [reports, setReports] = useState<SalesReportsResponse | null>(null);

  const loadSectionData = useCallback(async () => {
    if (!activeOrganizationId || !canViewSales) return;
    if (section === 'reports' && !canViewReports) {
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      switch (section) {
        case 'overview': {
          const [overviewData, archData] = await Promise.all([
            apiClient.sales.overview(activeOrganizationId),
            apiClient.sales.architecture(activeOrganizationId),
          ]);
          setOverview(overviewData);
          setArchitecture(archData);
          break;
        }
        case 'customers': {
          const res = await apiClient.sales.customers({
            organizationId: activeOrganizationId,
          });
          setCustomers(res);
          break;
        }
        case 'leads': {
          const res = await apiClient.sales.leads({
            organizationId: activeOrganizationId,
          });
          setLeads(res);
          break;
        }
        case 'pipeline': {
          const res = await apiClient.sales.pipeline({
            organizationId: activeOrganizationId,
          });
          setPipeline(res);
          break;
        }
        case 'messages': {
          const res = await apiClient.sales.messages({
            organizationId: activeOrganizationId,
          });
          setThreads(res);
          break;
        }
        case 'follow-ups': {
          const res = await apiClient.sales.followUps({
            organizationId: activeOrganizationId,
          });
          setFollowUps(res);
          break;
        }
        case 'reports': {
          const res = await apiClient.sales.reports(activeOrganizationId);
          setReports(res);
          break;
        }
      }
    } catch (err) {
      const msg =
        err instanceof ApiClientError
          ? err.message
          : 'Unable to load Sales & Customers data.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [activeOrganizationId, canViewReports, canViewSales, section]);

  useEffect(() => {
    void loadSectionData();
  }, [loadSectionData]);

  const renderSection = () => {
    if (loading) {
      return (
        <div className="sos-sales-stack">
          <SkeletonCard lines={4} />
          <SkeletonCard lines={4} />
        </div>
      );
    }

    switch (section) {
      case 'overview':
        return overview ? (
          <SalesOverviewView
            overview={overview}
            architecture={architecture}
            onSelectSection={onSelectSection}
            onNavigate={onNavigate}
          />
        ) : null;
      case 'customers':
        return customers ? (
          <SalesCustomersView
            data={customers}
            onSelectSection={onSelectSection}
          />
        ) : null;
      case 'leads':
        return leads ? (
          <SalesLeadsView data={leads} onSelectSection={onSelectSection} />
        ) : null;
      case 'pipeline':
        return pipeline ? <SalesPipelineView data={pipeline} /> : null;
      case 'messages':
        return threads ? (
          <SalesMessagesView data={threads} onNavigate={onNavigate} />
        ) : null;
      case 'follow-ups':
        return followUps ? (
          <SalesFollowUpsView data={followUps} onNavigate={onNavigate} />
        ) : null;
      case 'reports':
        return (
          <SalesReportsView
            data={reports}
            canViewReports={canViewReports}
            onNavigate={onNavigate}
          />
        );
    }
  };

  return (
    <SalesModuleShell
      activeSection={section}
      organizationName={activeBundle?.organization.name || 'Company Workspace'}
      hasWorkspace={Boolean(activeBundle)}
      canViewSales={canViewSales}
      canViewReports={canViewReports}
      loading={loading}
      error={error}
      onSelectSection={onSelectSection}
      onRefresh={() => void loadSectionData()}
      onNavigate={onNavigate}
    >
      {renderSection()}
    </SalesModuleShell>
  );
}
