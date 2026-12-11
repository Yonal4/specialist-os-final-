import firebaseBlueprint from '../../../firebase-blueprint.json' with { type: 'json' };
import firebaseConfig from '../../../firebase-applet-config.json' with { type: 'json' };
import { logger } from '../../lib/logger.ts';
import {
  migration001InitialFoundation,
  type MigrationDefinition,
} from './001_initial_foundation.ts';
import { migration002AuthAndSessions } from './002_auth_and_sessions.ts';
import { migration003CompanyWorkspace } from './003_company_workspace.ts';
import { migration004AiWorkspace } from './004_ai_workspace.ts';
import { migration005Integrations } from './005_integrations.ts';
import { migration006AiOrchestrator } from './006_ai_orchestrator.ts';
import { migration007SpecialistAgents } from './007_specialist_agents.ts';
import { migration008KnowledgeHub } from './008_knowledge_hub.ts';
import { migration009DocumentIntelligence } from './009_document_intelligence.ts';
import { migration010HumanApprovalCenter } from './010_human_approval_center.ts';
import { migration011WorkflowEngine } from './011_workflow_engine.ts';
import { migration012TeamPermissions } from './012_team_permissions.ts';
import { migration013AnalyticsActivity } from './013_analytics_activity.ts';
import { migration014BillingSubscriptions } from './014_billing_subscriptions.ts';
import { migration015SalesCustomers } from './015_sales_customers.ts';
import { migration016MarketingFoundation } from './016_marketing_foundation.ts';

export const MIGRATIONS: MigrationDefinition[] = [
  migration001InitialFoundation,
  migration002AuthAndSessions,
  migration003CompanyWorkspace,
  migration004AiWorkspace,
  migration005Integrations,
  migration006AiOrchestrator,
  migration007SpecialistAgents,
  migration008KnowledgeHub,
  migration009DocumentIntelligence,
  migration010HumanApprovalCenter,
  migration011WorkflowEngine,
  migration012TeamPermissions,
  migration013AnalyticsActivity,
  migration014BillingSubscriptions,
  migration015SalesCustomers,
  migration016MarketingFoundation,
];

export interface MigrationRunResult {
  projectId: string;
  firestoreDatabaseId: string;
  appliedVersions: string[];
  latestVersion: string;
}

export function getDatabaseMetadata() {
  const cfg = firebaseConfig as { projectId?: string; firestoreDatabaseId?: string };
  const projectId = cfg.projectId || '';
  const firestoreDatabaseId = cfg.firestoreDatabaseId || '(default)';
  const configured =
    Boolean(projectId) &&
    projectId !== 'remixed-project-id' &&
    firestoreDatabaseId !== 'remixed-firestore-database-id';

  return {
    provider: 'firestore' as const,
    configured,
    projectId: configured ? projectId : null,
    databaseId: configured ? firestoreDatabaseId : null,
  };
}

export function runSchemaMigrations(): MigrationRunResult {
  const dbMeta = getDatabaseMetadata();
  if (!dbMeta.configured || !dbMeta.projectId || !dbMeta.databaseId) {
    throw new Error(
      'Database is not provisioned. Run Firebase provisioning before running migrations.'
    );
  }

  const blueprintCollections = Object.keys(firebaseBlueprint.firestore || {});
  const seenVersions = new Set<string>();
  const appliedVersions: string[] = [];

  for (const migration of MIGRATIONS) {
    if (seenVersions.has(migration.version)) {
      throw new Error(`Duplicate migration version detected: ${migration.version}`);
    }
    seenVersions.add(migration.version);
    migration.verify(blueprintCollections);
    appliedVersions.push(migration.version);
  }

  logger.info('Schema migrations verified against blueprint', {
    projectId: dbMeta.projectId,
    databaseId: dbMeta.databaseId,
    appliedVersions,
  });

  return {
    projectId: dbMeta.projectId,
    firestoreDatabaseId: dbMeta.databaseId,
    appliedVersions,
    latestVersion: appliedVersions[appliedVersions.length - 1] || '000',
  };
}
