import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import type {
  CompanySize,
  OrganizationBundle,
  OrganizationMembershipRecord,
  OrganizationPlan,
  OrganizationProfileRecord,
  OrganizationRecord,
  OrganizationStatus,
} from '../services/organizationStore.ts';
import { ForbiddenError, UnauthorizedError } from './errors.ts';
import { verifyFirebaseIdToken } from './firebase-admin.ts';
import {
  assertValidTenantId,
  isValidOrganizationRole,
  type OrganizationRole,
} from './tenant.ts';

interface FirestoreValue {
  stringValue?: string;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  timestampValue?: string;
  nullValue?: null;
  mapValue?: { fields?: Record<string, FirestoreValue> };
  arrayValue?: { values?: FirestoreValue[] };
}

interface FirestoreDocument {
  name: string;
  fields?: Record<string, FirestoreValue>;
  createTime?: string;
  updateTime?: string;
}

interface RunQueryRow {
  document?: FirestoreDocument;
}

export interface HydratedFirestoreWorkspaces {
  organizations: OrganizationBundle[];
  activeOrganizationId: string | null;
}

export type FirestoreOrgSyncFetcher = (params: {
  idToken: string;
  userId: string;
  requestedOrgIds?: string[];
}) => Promise<HydratedFirestoreWorkspaces>;

let customFirestoreSyncFetcher: FirestoreOrgSyncFetcher | null = null;

export function setFirestoreOrgSyncFetcherForTesting(
  fetcher: FirestoreOrgSyncFetcher | null
): void {
  customFirestoreSyncFetcher = fetcher;
}

function getFirestoreBaseUrl(): string {
  const cfg = firebaseConfig as {
    projectId?: string;
    firestoreDatabaseId?: string;
  };
  const projectId = cfg.projectId || '';
  const databaseId = cfg.firestoreDatabaseId || '(default)';
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents`;
}

function decodeValue(val: FirestoreValue | undefined): unknown {
  if (!val || typeof val !== 'object') return undefined;
  if (val.stringValue !== undefined) return val.stringValue;
  if (val.booleanValue !== undefined) return val.booleanValue;
  if (val.integerValue !== undefined) return Number(val.integerValue);
  if (val.doubleValue !== undefined) return val.doubleValue;
  if (val.timestampValue !== undefined) return val.timestampValue;
  if (val.nullValue !== undefined) return null;
  if (val.mapValue) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) {
      out[k] = decodeValue(v);
    }
    return out;
  }
  if (val.arrayValue) {
    return (val.arrayValue.values || []).map((item) => decodeValue(item));
  }
  return undefined;
}

function decodeDocumentFields(doc: FirestoreDocument): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.fields || {})) {
    out[k] = decodeValue(v);
  }
  return out;
}

function asString(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : fallback;
}

function asPlan(val: unknown): OrganizationPlan {
  if (val === 'business' || val === 'enterprise' || val === 'starter') return val;
  return 'starter';
}

function asStatus(val: unknown): OrganizationStatus {
  return val === 'archived' ? 'archived' : 'active';
}

function asCompanySize(val: unknown): CompanySize {
  if (
    val === '1-10' ||
    val === '11-50' ||
    val === '51-200' ||
    val === '201-500' ||
    val === '500+'
  ) {
    return val;
  }
  return '11-50';
}

function asRole(val: unknown): OrganizationRole {
  if (typeof val === 'string' && isValidOrganizationRole(val)) return val;
  return 'member';
}

async function fetchFirestoreDocument(
  idToken: string,
  docPath: string
): Promise<Record<string, unknown> | null> {
  const url = `${getFirestoreBaseUrl()}/${docPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/')}`;

  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
    signal: AbortSignal.timeout(8000),
  });

  if (res.status === 404 || res.status === 403) {
    return null;
  }
  if (!res.ok) {
    throw new Error(`Firestore read failed (${res.status})`);
  }

  const doc = (await res.json()) as FirestoreDocument;
  return decodeDocumentFields(doc);
}

async function listUserOrgIdsViaQuery(
  idToken: string,
  userId: string
): Promise<string[]> {
  const url = `${getFirestoreBaseUrl()}/users/${encodeURIComponent(userId)}:runQuery`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'organizations' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'userId' },
            op: 'EQUAL',
            value: { stringValue: userId },
          },
        },
        limit: 50,
      },
    }),
    signal: AbortSignal.timeout(8000),
  });

  if (res.status === 404 || res.status === 403) {
    return [];
  }
  if (!res.ok) {
    throw new Error(`Firestore query failed (${res.status})`);
  }

  const rows = (await res.json()) as RunQueryRow[];
  const orgIds: string[] = [];
  for (const row of rows) {
    if (!row.document) continue;
    const fields = decodeDocumentFields(row.document);
    if (fields.status !== 'active') continue;
    const docIdFromName = row.document.name.split('/').pop() || '';
    const candidateId = asString(fields.organizationId, docIdFromName);
    if (candidateId) {
      try {
        assertValidTenantId(candidateId, 'organizationId');
        orgIds.push(candidateId);
      } catch {
        // Skip invalid IDs
      }
    }
  }
  return orgIds;
}

async function fetchSingleVerifiedOrganizationBundle(
  idToken: string,
  userId: string,
  organizationId: string
): Promise<OrganizationBundle | null> {
  assertValidTenantId(organizationId, 'organizationId');

  const [orgData, profileData, memberData] = await Promise.all([
    fetchFirestoreDocument(idToken, `organizations/${organizationId}`),
    fetchFirestoreDocument(idToken, `organizations/${organizationId}/profile/main`),
    fetchFirestoreDocument(
      idToken,
      `organizations/${organizationId}/memberships/${userId}`
    ),
  ]);

  if (!orgData || !profileData || !memberData) {
    return null;
  }

  const membershipStatus = asString(memberData.status);
  if (membershipStatus !== 'active') {
    return null;
  }
  if (asString(memberData.userId) !== userId) {
    return null;
  }

  const nowIso = new Date().toISOString();

  const organization: OrganizationRecord = {
    id: asString(orgData.id, organizationId),
    name: asString(orgData.name, 'Workspace'),
    slug: asString(orgData.slug, organizationId.toLowerCase()),
    ownerId: asString(orgData.ownerId, userId),
    plan: asPlan(orgData.plan),
    industry: asString(orgData.industry, 'Other'),
    companySize: asCompanySize(orgData.companySize),
    brandColor: asString(orgData.brandColor, '#7047F5'),
    logoUrl: asString(orgData.logoUrl, ''),
    status: asStatus(orgData.status),
    createdAt: asString(orgData.createdAt, nowIso),
    updatedAt: asString(orgData.updatedAt, nowIso),
  };

  const profile: OrganizationProfileRecord = {
    id: 'main',
    organizationId,
    legalName: asString(profileData.legalName, organization.name),
    tagline: asString(profileData.tagline, ''),
    description: asString(profileData.description, ''),
    industry: asString(profileData.industry, organization.industry),
    subIndustry: asString(profileData.subIndustry, ''),
    companySize: asCompanySize(profileData.companySize ?? organization.companySize),
    foundedYear: asString(profileData.foundedYear, ''),
    websiteUrl: asString(profileData.websiteUrl, ''),
    taxId: asString(profileData.taxId, ''),
    registrationNumber: asString(profileData.registrationNumber, ''),
    logoUrl: asString(profileData.logoUrl, organization.logoUrl),
    brandColor: asString(profileData.brandColor, organization.brandColor),
    brandSecondaryColor: asString(profileData.brandSecondaryColor, '#438BFF'),
    addressLine1: asString(profileData.addressLine1, ''),
    addressLine2: asString(profileData.addressLine2, ''),
    city: asString(profileData.city, ''),
    stateProvince: asString(profileData.stateProvince, ''),
    postalCode: asString(profileData.postalCode, ''),
    country: asString(profileData.country, ''),
    businessEmail: asString(profileData.businessEmail, ''),
    businessPhone: asString(profileData.businessPhone, ''),
    supportEmail: asString(profileData.supportEmail, ''),
    timezone: asString(profileData.timezone, 'UTC'),
    currency: asString(profileData.currency, 'USD'),
    fiscalYearStart: asString(profileData.fiscalYearStart, 'January'),
    defaultLocale: asString(profileData.defaultLocale, 'en-US'),
    createdAt: asString(profileData.createdAt, organization.createdAt),
    updatedAt: asString(profileData.updatedAt, organization.updatedAt),
  };

  const membership: OrganizationMembershipRecord = {
    id: asString(memberData.id, userId),
    organizationId,
    userId,
    role: asRole(memberData.role),
    status: 'active',
    createdAt: asString(memberData.createdAt, nowIso),
    updatedAt: asString(memberData.updatedAt, nowIso),
  };

  return { organization, profile, membership };
}

export async function fetchVerifiedUserOrganizationsFromFirestore(params: {
  idToken: string;
  userId: string;
  requestedOrgIds?: string[];
}): Promise<HydratedFirestoreWorkspaces> {
  assertValidTenantId(params.userId, 'userId');
  const trimmedToken = params.idToken.trim();
  if (!trimmedToken) {
    throw new UnauthorizedError('Missing Firebase ID token');
  }

  let decoded;
  try {
    decoded = await verifyFirebaseIdToken(trimmedToken);
  } catch {
    throw new UnauthorizedError('Invalid or expired Firebase ID token');
  }

  if (decoded.uid !== params.userId) {
    throw new ForbiddenError('Firebase ID token does not match the signed-in user');
  }
  if (!decoded.email_verified) {
    throw new ForbiddenError('Email verification is required before syncing workspaces');
  }

  if (customFirestoreSyncFetcher) {
    return customFirestoreSyncFetcher({
      idToken: trimmedToken,
      userId: params.userId,
      requestedOrgIds: params.requestedOrgIds,
    });
  }

  const cleanRequestedIds = Array.from(
    new Set(
      (params.requestedOrgIds || [])
        .map((id) => id.trim())
        .filter(Boolean)
        .slice(0, 25)
    )
  );
  for (const id of cleanRequestedIds) {
    assertValidTenantId(id, 'organizationId');
  }

  const [discoveredIds, userDoc] = await Promise.all([
    cleanRequestedIds.length > 0
      ? Promise.resolve(cleanRequestedIds)
      : listUserOrgIdsViaQuery(trimmedToken, params.userId),
    fetchFirestoreDocument(trimmedToken, `users/${params.userId}`).catch(() => null),
  ]);

  const targetIds = Array.from(new Set(discoveredIds));
  const defaultOrgId = userDoc ? asString(userDoc.defaultOrganizationId, '') : '';
  if (defaultOrgId) {
    try {
      assertValidTenantId(defaultOrgId, 'organizationId');
      if (!targetIds.includes(defaultOrgId) && cleanRequestedIds.length === 0) {
        targetIds.push(defaultOrgId);
      }
    } catch {
      // Ignore invalid defaultOrganizationId
    }
  }

  const results = await Promise.all(
    targetIds.map((orgId) =>
      fetchSingleVerifiedOrganizationBundle(trimmedToken, params.userId, orgId)
    )
  );

  const bundles = results.filter((b): b is OrganizationBundle => b !== null);
  const activeValid =
    Boolean(defaultOrgId) &&
    bundles.some((b) => b.organization.id === defaultOrgId);

  return {
    organizations: bundles,
    activeOrganizationId: activeValid
      ? defaultOrgId
      : bundles[0]?.organization.id ?? null,
  };
}
