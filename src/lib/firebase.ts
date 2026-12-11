import { initializeApp } from 'firebase/app';
import { GoogleAuthProvider, getAuth } from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type {
  AiConversation,
  AiMessage,
  AiUsageRecord,
  ApprovalAuditRecord,
  ApprovalCommentRecord,
  ApprovalNotificationRecord,
  ApprovalRequestRecord,
  AuthUser,
  DocumentProcessingJob,
  DocumentRecord,
  IntegrationActivityLogRecord,
  IntegrationApprovalRecord,
  IntegrationConnectionView,
  KnowledgeChunkRecord,
  KnowledgeCollectionRecord,
  KnowledgeProcessingRecord,
  KnowledgeSourceRecord,
  MessageFeedback,
  OrchestrationExecutionLog,
  OrchestrationTaskBundle,
  OrchestrationTaskRecord,
  Organization,
  OrganizationBundle,
  OrganizationMembership,
  OrganizationProfile,
  SpecialistAgentConfigRecord,
  SpecialistAgentExecutionRecord,
  SpecialistAgentVersionRecord,
  UserSessionView,
  WorkflowAuditLogRecord,
  WorkflowDefinitionRecord,
  WorkflowRunRecord,
  WorkflowStepRunRecord,
  WorkflowVersionRecord,
} from '../types';
import { OperationType, handleFirestoreError } from './firestoreErrors';

const app = initializeApp(firebaseConfig);
const typedFirebaseConfig = firebaseConfig as { firestoreDatabaseId?: string };

export const db = typedFirebaseConfig.firestoreDatabaseId
  ? getFirestore(app, typedFirebaseConfig.firestoreDatabaseId)
  : getFirestore(app);
export const auth = getAuth(app);

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

export const GOOGLE_WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
] as const;

export const googleWorkspaceProvider = new GoogleAuthProvider();
for (const scope of GOOGLE_WORKSPACE_SCOPES) {
  googleWorkspaceProvider.addScope(scope);
}
googleWorkspaceProvider.setCustomParameters({
  prompt: 'consent',
  include_granted_scopes: 'true',
});

function normalizeProvider(providerId?: string | null): 'password' | 'google.com' {
  return providerId === 'google.com' ? 'google.com' : 'password';
}

function toIsoTimestamp(value: unknown, fallback: string): string {
  if (
    value &&
    typeof value === 'object' &&
    'toDate' in value &&
    typeof (value as { toDate: () => Date }).toDate === 'function'
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return fallback;
}

export async function syncUserProfileToFirestore(user: AuthUser): Promise<void> {
  const path = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);
  const safeEmail = (user.email || `${user.uid}@user.local`).trim().slice(0, 254);
  const safeDisplayName = (
    user.displayName?.trim() ||
    safeEmail.split('@')[0]?.trim() ||
    'User'
  ).slice(0, 120);
  const authProvider = normalizeProvider(user.authProvider);

  try {
    let tokenEmailVerified = Boolean(user.emailVerified);
    if (auth.currentUser && auth.currentUser.uid === user.uid) {
      let tokenResult = await auth.currentUser.getIdTokenResult();
      if (Boolean(tokenResult.claims.email_verified) !== Boolean(user.emailVerified)) {
        tokenResult = await auth.currentUser.getIdTokenResult(true);
      }
      tokenEmailVerified = Boolean(tokenResult.claims.email_verified);
    }

    const existingSnap = await getDoc(userRef);
    if (!existingSnap.exists()) {
      await setDoc(userRef, {
        uid: user.uid,
        email: safeEmail,
        displayName: safeDisplayName,
        emailVerified: tokenEmailVerified,
        authProvider,
        lastLoginAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingData = existingSnap.data();
      const allowedExistingKeys = new Set([
        'uid',
        'email',
        'displayName',
        'emailVerified',
        'authProvider',
        'defaultOrganizationId',
        'lastLoginAt',
        'createdAt',
        'updatedAt',
      ]);
      const hasUnexpectedKey = Object.keys(existingData).some(
        (k) => !allowedExistingKeys.has(k)
      );
      const hasValidDefaultOrg =
        !('defaultOrganizationId' in existingData) ||
        (typeof existingData.defaultOrganizationId === 'string' &&
          existingData.defaultOrganizationId.length <= 128 &&
          /^[a-zA-Z0-9_\-]*$/.test(existingData.defaultOrganizationId));
      const hasValidCreatedAt = existingData.createdAt instanceof Timestamp;
      const hasValidLastLoginAt = existingData.lastLoginAt instanceof Timestamp;
      const hasValidUpdatedAt = existingData.updatedAt instanceof Timestamp;
      const hasValidEmail =
        typeof existingData.email === 'string' &&
        existingData.email.length >= 3 &&
        existingData.email.length <= 254;
      const hasValidDisplayName =
        typeof existingData.displayName === 'string' &&
        existingData.displayName.length >= 1 &&
        existingData.displayName.length <= 120;
      const hasValidAuthProvider =
        existingData.authProvider === 'password' ||
        existingData.authProvider === 'google.com';
      const hasValidEmailVerified = typeof existingData.emailVerified === 'boolean';
      const hasValidUid = existingData.uid === user.uid;

      const isExistingProfileValid =
        !hasUnexpectedKey &&
        hasValidDefaultOrg &&
        hasValidCreatedAt &&
        hasValidLastLoginAt &&
        hasValidUpdatedAt &&
        hasValidEmail &&
        hasValidDisplayName &&
        hasValidAuthProvider &&
        hasValidEmailVerified &&
        hasValidUid;

      if (!isExistingProfileValid) {
        const normalizedPayload: Record<string, unknown> = {
          uid: user.uid,
          email: safeEmail,
          displayName: safeDisplayName,
          emailVerified: tokenEmailVerified,
          authProvider,
          lastLoginAt: serverTimestamp(),
          createdAt: hasValidCreatedAt ? existingData.createdAt : serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (
          typeof existingData.defaultOrganizationId === 'string' &&
          existingData.defaultOrganizationId.length <= 128 &&
          /^[a-zA-Z0-9_\-]*$/.test(existingData.defaultOrganizationId)
        ) {
          normalizedPayload.defaultOrganizationId = existingData.defaultOrganizationId;
        }
        await setDoc(userRef, normalizedPayload);
      } else {
        await updateDoc(userRef, {
          email: safeEmail,
          displayName: safeDisplayName,
          emailVerified: tokenEmailVerified,
          authProvider,
          lastLoginAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function recordUserSessionInFirestore(
  userId: string,
  session: {
    id: string;
    deviceLabel: string;
    expiresAt: string;
  }
): Promise<void> {
  const path = `users/${userId}/sessions/${session.id}`;
  const sessionRef = doc(db, 'users', userId, 'sessions', session.id);

  try {
    await setDoc(sessionRef, {
      id: session.id,
      userId,
      deviceLabel: session.deviceLabel.slice(0, 120),
      status: 'active',
      expiresAt: Timestamp.fromDate(new Date(session.expiresAt)),
      lastActiveAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateFirestoreSessionStatus(
  userId: string,
  sessionId: string,
  status: 'active' | 'revoked' | 'expired'
): Promise<void> {
  const path = `users/${userId}/sessions/${sessionId}`;
  const sessionRef = doc(db, 'users', userId, 'sessions', sessionId);

  try {
    const existingSnap = await getDoc(sessionRef);
    if (!existingSnap.exists()) return;
    await updateDoc(sessionRef, {
      status,
      lastActiveAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function listUserSessionsFromFirestore(
  userId: string,
  currentSessionId?: string | null
): Promise<UserSessionView[]> {
  const path = `users/${userId}/sessions`;
  try {
    const q = query(
      collection(db, 'users', userId, 'sessions'),
      where('userId', '==', userId)
    );
    const snap = await getDocs(q);
    const now = Date.now();

    const items: UserSessionView[] = snap.docs.map((docSnap) => {
      const data = docSnap.data();
      const createdMs = data.createdAt?.toDate ? data.createdAt.toDate().getTime() : now;
      const lastActiveMs = data.lastActiveAt?.toDate
        ? data.lastActiveAt.toDate().getTime()
        : now;
      const expiresMs = data.expiresAt?.toDate ? data.expiresAt.toDate().getTime() : now;
      const rawStatus = data.status as 'active' | 'revoked' | 'expired';
      const status =
        rawStatus === 'active' && expiresMs <= now ? 'expired' : rawStatus;

      return {
        id: String(data.id || docSnap.id),
        deviceLabel: String(data.deviceLabel || 'Web Browser'),
        status,
        createdAt: new Date(createdMs).toISOString(),
        lastActiveAt: new Date(lastActiveMs).toISOString(),
        expiresAt: new Date(expiresMs).toISOString(),
        isCurrent: Boolean(currentSessionId && docSnap.id === currentSessionId),
      };
    });

    return items.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createOrganizationInFirestore(
  userId: string,
  bundle: OrganizationBundle
): Promise<void> {
  const { organization, profile, membership } = bundle;
  const orgId = organization.id;
  const path = `organizations/${orgId}`;

  try {
    const batch = writeBatch(db);
    const orgRef = doc(db, 'organizations', orgId);
    const profileRef = doc(db, 'organizations', orgId, 'profile', 'main');
    const membershipRef = doc(db, 'organizations', orgId, 'memberships', userId);
    const userOrgRef = doc(db, 'users', userId, 'organizations', orgId);
    const userProfileRef = doc(db, 'users', userId);

    batch.set(orgRef, {
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      ownerId: organization.ownerId,
      plan: organization.plan,
      industry: organization.industry,
      companySize: organization.companySize,
      brandColor: organization.brandColor,
      logoUrl: organization.logoUrl,
      status: organization.status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(profileRef, {
      id: 'main',
      organizationId: orgId,
      legalName: profile.legalName,
      tagline: profile.tagline,
      description: profile.description,
      industry: profile.industry,
      subIndustry: profile.subIndustry,
      companySize: profile.companySize,
      foundedYear: profile.foundedYear,
      websiteUrl: profile.websiteUrl,
      taxId: profile.taxId,
      registrationNumber: profile.registrationNumber,
      logoUrl: profile.logoUrl,
      brandColor: profile.brandColor,
      brandSecondaryColor: profile.brandSecondaryColor,
      addressLine1: profile.addressLine1,
      addressLine2: profile.addressLine2,
      city: profile.city,
      stateProvince: profile.stateProvince,
      postalCode: profile.postalCode,
      country: profile.country,
      businessEmail: profile.businessEmail,
      businessPhone: profile.businessPhone,
      supportEmail: profile.supportEmail,
      timezone: profile.timezone,
      currency: profile.currency,
      fiscalYearStart: profile.fiscalYearStart,
      defaultLocale: profile.defaultLocale,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(membershipRef, {
      id: membership.id,
      organizationId: orgId,
      userId,
      role: membership.role,
      status: membership.status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(userOrgRef, {
      organizationId: orgId,
      userId,
      organizationName: organization.name,
      organizationSlug: organization.slug,
      brandColor: organization.brandColor,
      role: membership.role,
      status: membership.status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.update(userProfileRef, {
      defaultOrganizationId: orgId,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateOrganizationInFirestore(
  userId: string,
  bundle: OrganizationBundle
): Promise<void> {
  const { organization, profile, membership } = bundle;
  const orgId = organization.id;
  const path = `organizations/${orgId}`;

  try {
    const batch = writeBatch(db);
    const orgRef = doc(db, 'organizations', orgId);
    const profileRef = doc(db, 'organizations', orgId, 'profile', 'main');
    const userOrgRef = doc(db, 'users', userId, 'organizations', orgId);

    batch.update(orgRef, {
      name: organization.name,
      slug: organization.slug,
      industry: organization.industry,
      companySize: organization.companySize,
      brandColor: organization.brandColor,
      logoUrl: organization.logoUrl,
      status: organization.status,
      updatedAt: serverTimestamp(),
    });

    batch.update(profileRef, {
      legalName: profile.legalName,
      tagline: profile.tagline,
      description: profile.description,
      industry: profile.industry,
      subIndustry: profile.subIndustry,
      companySize: profile.companySize,
      foundedYear: profile.foundedYear,
      websiteUrl: profile.websiteUrl,
      taxId: profile.taxId,
      registrationNumber: profile.registrationNumber,
      logoUrl: profile.logoUrl,
      brandColor: profile.brandColor,
      brandSecondaryColor: profile.brandSecondaryColor,
      addressLine1: profile.addressLine1,
      addressLine2: profile.addressLine2,
      city: profile.city,
      stateProvince: profile.stateProvince,
      postalCode: profile.postalCode,
      country: profile.country,
      businessEmail: profile.businessEmail,
      businessPhone: profile.businessPhone,
      supportEmail: profile.supportEmail,
      timezone: profile.timezone,
      currency: profile.currency,
      fiscalYearStart: profile.fiscalYearStart,
      defaultLocale: profile.defaultLocale,
      updatedAt: serverTimestamp(),
    });

    batch.update(userOrgRef, {
      organizationName: organization.name,
      organizationSlug: organization.slug,
      brandColor: organization.brandColor,
      role: membership.role,
      status: membership.status,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateDefaultOrganizationInFirestore(
  userId: string,
  organizationId: string
): Promise<void> {
  const path = `users/${userId}`;
  try {
    await updateDoc(doc(db, 'users', userId), {
      defaultOrganizationId: organizationId,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteOrganizationInFirestore(
  userId: string,
  organizationId: string,
  nextOrganizationId: string | null
): Promise<void> {
  const path = `organizations/${organizationId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'organizations', organizationId, 'profile', 'main'));
    batch.delete(doc(db, 'organizations', organizationId, 'memberships', userId));
    batch.delete(doc(db, 'organizations', organizationId));
    batch.delete(doc(db, 'users', userId, 'organizations', organizationId));
    batch.update(doc(db, 'users', userId), {
      defaultOrganizationId: nextOrganizationId || '',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listOrganizationsFromFirestore(userId: string): Promise<{
  organizations: OrganizationBundle[];
  activeOrganizationId: string | null;
}> {
  const path = `users/${userId}/organizations`;
  try {
    const [refsSnap, userSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, 'users', userId, 'organizations'),
          where('userId', '==', userId)
        )
      ),
      getDoc(doc(db, 'users', userId)),
    ]);

    const nowIso = new Date().toISOString();
    const bundles: OrganizationBundle[] = [];

    for (const refDoc of refsSnap.docs) {
      const refData = refDoc.data();
      if (refData.status !== 'active') continue;
      const orgId = String(refData.organizationId || refDoc.id);

      const [orgSnap, profileSnap, memSnap] = await Promise.all([
        getDoc(doc(db, 'organizations', orgId)),
        getDoc(doc(db, 'organizations', orgId, 'profile', 'main')),
        getDoc(doc(db, 'organizations', orgId, 'memberships', userId)),
      ]);

      if (!orgSnap.exists() || !profileSnap.exists() || !memSnap.exists()) {
        continue;
      }

      const o = orgSnap.data();
      const p = profileSnap.data();
      const m = memSnap.data();

      const organization: Organization = {
        id: String(o.id),
        name: String(o.name),
        slug: String(o.slug),
        ownerId: String(o.ownerId),
        plan: o.plan,
        industry: String(o.industry),
        companySize: o.companySize,
        brandColor: String(o.brandColor),
        logoUrl: String(o.logoUrl || ''),
        status: o.status,
        createdAt: toIsoTimestamp(o.createdAt, nowIso),
        updatedAt: toIsoTimestamp(o.updatedAt, nowIso),
      };

      const profile: OrganizationProfile = {
        id: 'main',
        organizationId: orgId,
        legalName: String(p.legalName),
        tagline: String(p.tagline || ''),
        description: String(p.description || ''),
        industry: String(p.industry),
        subIndustry: String(p.subIndustry || ''),
        companySize: p.companySize,
        foundedYear: String(p.foundedYear || ''),
        websiteUrl: String(p.websiteUrl || ''),
        taxId: String(p.taxId || ''),
        registrationNumber: String(p.registrationNumber || ''),
        logoUrl: String(p.logoUrl || ''),
        brandColor: String(p.brandColor),
        brandSecondaryColor: String(p.brandSecondaryColor || '#438BFF'),
        addressLine1: String(p.addressLine1 || ''),
        addressLine2: String(p.addressLine2 || ''),
        city: String(p.city || ''),
        stateProvince: String(p.stateProvince || ''),
        postalCode: String(p.postalCode || ''),
        country: String(p.country || ''),
        businessEmail: String(p.businessEmail || ''),
        businessPhone: String(p.businessPhone || ''),
        supportEmail: String(p.supportEmail || ''),
        timezone: String(p.timezone || 'UTC'),
        currency: String(p.currency || 'USD'),
        fiscalYearStart: String(p.fiscalYearStart || 'January'),
        defaultLocale: String(p.defaultLocale || 'en-US'),
        createdAt: toIsoTimestamp(p.createdAt, nowIso),
        updatedAt: toIsoTimestamp(p.updatedAt, nowIso),
      };

      const membership: OrganizationMembership = {
        id: String(m.id),
        organizationId: orgId,
        userId: String(m.userId),
        role: m.role,
        status: m.status,
        createdAt: toIsoTimestamp(m.createdAt, nowIso),
        updatedAt: toIsoTimestamp(m.updatedAt, nowIso),
      };

      bundles.push({ organization, profile, membership });
    }

    bundles.sort(
      (a, b) =>
        new Date(b.organization.updatedAt).getTime() -
        new Date(a.organization.updatedAt).getTime()
    );

    const savedDefault = userSnap.exists()
      ? String(userSnap.data().defaultOrganizationId || '')
      : '';
    const activeValid = savedDefault
      ? bundles.some((b) => b.organization.id === savedDefault)
      : false;

    return {
      organizations: bundles,
      activeOrganizationId: activeValid
        ? savedDefault
        : bundles[0]?.organization.id ?? null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

function getConversationDocRef(conversation: AiConversation) {
  if (conversation.scope === 'organization') {
    return doc(
      db,
      'organizations',
      conversation.organizationId,
      'conversations',
      conversation.id
    );
  }
  return doc(db, 'users', conversation.userId, 'conversations', conversation.id);
}

function getMessageDocRef(conversation: AiConversation, messageId: string) {
  if (conversation.scope === 'organization') {
    return doc(
      db,
      'organizations',
      conversation.organizationId,
      'conversations',
      conversation.id,
      'messages',
      messageId
    );
  }
  return doc(
    db,
    'users',
    conversation.userId,
    'conversations',
    conversation.id,
    'messages',
    messageId
  );
}

function getUsageDocRef(conversation: AiConversation, usageId: string) {
  if (conversation.scope === 'organization') {
    return doc(db, 'organizations', conversation.organizationId, 'ai_usage', usageId);
  }
  return doc(db, 'users', conversation.userId, 'ai_usage', usageId);
}

function toFirestoreMessagePayload(message: AiMessage, isNew: boolean) {
  const safeStatus = message.status === 'error' ? 'error' : 'completed';
  const base = {
    id: message.id,
    conversationId: message.conversationId,
    organizationId: message.organizationId,
    userId: message.userId,
    role: message.role,
    content: message.content.slice(0, 32000),
    attachmentCount: Math.min(10, Math.max(0, Math.round(message.attachmentCount || 0))),
    attachmentSummary: (message.attachmentSummary || '').slice(0, 500),
    provider: (message.provider || '').slice(0, 40),
    model: (message.model || '').slice(0, 80),
    status: safeStatus,
    feedback: message.feedback || 'none',
    errorMessage: (message.errorMessage || '').slice(0, 500),
    promptTokens: Math.max(0, Math.round(message.promptTokens || 0)),
    completionTokens: Math.max(0, Math.round(message.completionTokens || 0)),
    totalTokens: Math.max(0, Math.round(message.totalTokens || 0)),
    updatedAt: serverTimestamp(),
  };
  return isNew ? { ...base, createdAt: serverTimestamp() } : base;
}

export async function syncConversationToFirestore(
  conversation: AiConversation
): Promise<void> {
  if (!auth.currentUser) return;
  const convRef = getConversationDocRef(conversation);
  const path = convRef.path;

  try {
    const snap = await getDoc(convRef);
    if (!snap.exists()) {
      await setDoc(convRef, {
        id: conversation.id,
        organizationId: conversation.organizationId,
        userId: conversation.userId,
        scope: conversation.scope,
        title: (conversation.title || 'New conversation').slice(0, 160),
        lastMessagePreview: (conversation.lastMessagePreview || '').slice(0, 280),
        messageCount: Math.max(0, Math.round(conversation.messageCount || 0)),
        status: conversation.status || 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(convRef, {
        title: (conversation.title || 'New conversation').slice(0, 160),
        lastMessagePreview: (conversation.lastMessagePreview || '').slice(0, 280),
        messageCount: Math.max(0, Math.round(conversation.messageCount || 0)),
        status: conversation.status || 'active',
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncChatTurnToFirestore(params: {
  conversation: AiConversation;
  userMessage?: AiMessage;
  assistantMessage: AiMessage;
  usageRecord?: AiUsageRecord;
}): Promise<void> {
  if (!auth.currentUser) return;
  const { conversation, userMessage, assistantMessage, usageRecord } = params;
  const convRef = getConversationDocRef(conversation);
  const path = convRef.path;

  try {
    const batch = writeBatch(db);
    const convSnap = await getDoc(convRef);

    if (!convSnap.exists()) {
      batch.set(convRef, {
        id: conversation.id,
        organizationId: conversation.organizationId,
        userId: conversation.userId,
        scope: conversation.scope,
        title: (conversation.title || 'New conversation').slice(0, 160),
        lastMessagePreview: (conversation.lastMessagePreview || '').slice(0, 280),
        messageCount: Math.max(0, Math.round(conversation.messageCount || 0)),
        status: conversation.status || 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(convRef, {
        title: (conversation.title || 'New conversation').slice(0, 160),
        lastMessagePreview: (conversation.lastMessagePreview || '').slice(0, 280),
        messageCount: Math.max(0, Math.round(conversation.messageCount || 0)),
        status: conversation.status || 'active',
        updatedAt: serverTimestamp(),
      });
    }

    if (userMessage) {
      const userMsgRef = getMessageDocRef(conversation, userMessage.id);
      const userMsgSnap = convSnap.exists() ? await getDoc(userMsgRef) : null;
      if (!userMsgSnap || !userMsgSnap.exists()) {
        batch.set(userMsgRef, toFirestoreMessagePayload(userMessage, true));
      }
    }

    const assistantMsgRef = getMessageDocRef(conversation, assistantMessage.id);
    const assistantMsgSnap = convSnap.exists() ? await getDoc(assistantMsgRef) : null;
    if (!assistantMsgSnap || !assistantMsgSnap.exists()) {
      batch.set(assistantMsgRef, toFirestoreMessagePayload(assistantMessage, true));
    } else {
      batch.update(assistantMsgRef, {
        content: assistantMessage.content.slice(0, 32000),
        status: assistantMessage.status === 'error' ? 'error' : 'completed',
        feedback: assistantMessage.feedback || 'none',
        errorMessage: (assistantMessage.errorMessage || '').slice(0, 500),
        provider: (assistantMessage.provider || '').slice(0, 40),
        model: (assistantMessage.model || '').slice(0, 80),
        promptTokens: Math.max(0, Math.round(assistantMessage.promptTokens || 0)),
        completionTokens: Math.max(0, Math.round(assistantMessage.completionTokens || 0)),
        totalTokens: Math.max(0, Math.round(assistantMessage.totalTokens || 0)),
        updatedAt: serverTimestamp(),
      });
    }

    if (usageRecord) {
      const usageRef = getUsageDocRef(conversation, usageRecord.id);
      batch.set(usageRef, {
        id: usageRecord.id,
        organizationId: usageRecord.organizationId,
        userId: usageRecord.userId,
        conversationId: usageRecord.conversationId,
        messageId: usageRecord.messageId,
        provider: usageRecord.provider.slice(0, 40),
        model: usageRecord.model.slice(0, 80),
        status: usageRecord.status,
        promptTokens: Math.max(0, Math.round(usageRecord.promptTokens || 0)),
        completionTokens: Math.max(0, Math.round(usageRecord.completionTokens || 0)),
        totalTokens: Math.max(0, Math.round(usageRecord.totalTokens || 0)),
        latencyMs: Math.max(0, Math.round(usageRecord.latencyMs || 0)),
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateMessageFeedbackInFirestore(
  conversation: AiConversation,
  messageId: string,
  feedback: MessageFeedback
): Promise<void> {
  if (!auth.currentUser) return;
  const msgRef = getMessageDocRef(conversation, messageId);
  try {
    const snap = await getDoc(msgRef);
    if (!snap.exists()) return;
    await updateDoc(msgRef, {
      feedback,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, msgRef.path);
  }
}

export async function deleteConversationInFirestore(
  conversation: AiConversation
): Promise<void> {
  if (!auth.currentUser) return;
  const convRef = getConversationDocRef(conversation);
  try {
    const convSnap = await getDoc(convRef);
    if (!convSnap.exists()) return;

    const msgCollection =
      conversation.scope === 'organization'
        ? collection(
            db,
            'organizations',
            conversation.organizationId,
            'conversations',
            conversation.id,
            'messages'
          )
        : collection(
            db,
            'users',
            conversation.userId,
            'conversations',
            conversation.id,
            'messages'
          );

    const msgsSnap = await getDocs(
      query(
        msgCollection,
        where('userId', '==', conversation.userId),
        where('organizationId', '==', conversation.organizationId),
        where('conversationId', '==', conversation.id)
      )
    );

    const batch = writeBatch(db);
    for (const msgDoc of msgsSnap.docs) {
      batch.delete(msgDoc.ref);
    }
    batch.delete(convRef);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, convRef.path);
  }
}

export async function syncIntegrationToFirestore(
  connection: IntegrationConnectionView
): Promise<void> {
  if (!auth.currentUser || !connection.organizationId) return;
  const status =
    connection.status === 'not_configured' ? 'disconnected' : connection.status;
  const ref = doc(
    db,
    'organizations',
    connection.organizationId,
    'integrations',
    connection.providerId
  );

  try {
    const snap = await getDoc(ref);
    const payload = {
      id: connection.providerId,
      organizationId: connection.organizationId,
      providerId: connection.providerId,
      status,
      accountLabel: (connection.accountLabel || '').slice(0, 160),
      accountEmail: (connection.accountEmail || '').slice(0, 254),
      externalAccountId: (connection.externalAccountId || '').slice(0, 160),
      scopesSummary: connection.scopes.join(', ').slice(0, 800),
      consentAccepted: Boolean(connection.consentAccepted),
      connectedBy: connection.connectedBy || auth.currentUser.uid,
      lastSyncedAt: (connection.lastSyncedAt || '').slice(0, 40),
      lastError: (connection.lastError || '').slice(0, 500),
      updatedAt: serverTimestamp(),
    };

    if (!snap.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, ref.path);
  }
}

export async function syncIntegrationApprovalToFirestore(
  approval: IntegrationApprovalRecord
): Promise<void> {
  if (!auth.currentUser || !approval.organizationId) return;
  const ref = doc(
    db,
    'organizations',
    approval.organizationId,
    'integration_approvals',
    approval.id
  );

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: approval.id,
        organizationId: approval.organizationId,
        providerId: approval.providerId,
        actionId: approval.actionId.slice(0, 80),
        actionLabel: approval.actionLabel.slice(0, 120),
        requestedBy: approval.requestedBy,
        requestedByEmail: (approval.requestedByEmail || '').slice(0, 254),
        summary: approval.summary.slice(0, 500),
        payloadPreview: (approval.payloadPreview || '').slice(0, 1000),
        status: 'pending',
        reviewedBy: '',
        decisionNote: '',
        resultSummary: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        status: approval.status,
        reviewedBy: (approval.reviewedBy || '').slice(0, 128),
        decisionNote: (approval.decisionNote || '').slice(0, 500),
        resultSummary: (approval.resultSummary || '').slice(0, 500),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, ref.path);
  }
}

export async function syncIntegrationLogToFirestore(
  log: IntegrationActivityLogRecord
): Promise<void> {
  if (!auth.currentUser || !log.organizationId) return;
  const ref = doc(
    db,
    'organizations',
    log.organizationId,
    'integration_logs',
    log.id
  );

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) return;
    await setDoc(ref, {
      id: log.id,
      organizationId: log.organizationId,
      providerId: log.providerId,
      actorUserId: auth.currentUser.uid,
      eventType: log.eventType,
      status: log.status,
      message: log.message.slice(0, 500),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, ref.path);
  }
}

function getOrchestratorTaskRef(task: OrchestrationTaskRecord) {
  if (task.scope === 'organization') {
    return doc(db, 'organizations', task.organizationId, 'orchestrator_tasks', task.id);
  }
  return doc(db, 'users', task.userId, 'orchestrator_tasks', task.id);
}

function getOrchestratorStepRef(
  task: OrchestrationTaskRecord,
  stepId: string
) {
  if (task.scope === 'organization') {
    return doc(
      db,
      'organizations',
      task.organizationId,
      'orchestrator_tasks',
      task.id,
      'steps',
      stepId
    );
  }
  return doc(db, 'users', task.userId, 'orchestrator_tasks', task.id, 'steps', stepId);
}

function getOrchestratorLogRef(task: OrchestrationTaskRecord, logId: string) {
  if (task.scope === 'organization') {
    return doc(
      db,
      'organizations',
      task.organizationId,
      'orchestrator_tasks',
      task.id,
      'logs',
      logId
    );
  }
  return doc(db, 'users', task.userId, 'orchestrator_tasks', task.id, 'logs', logId);
}

export async function syncOrchestrationTaskToFirestore(
  bundle: OrchestrationTaskBundle
): Promise<void> {
  if (!auth.currentUser) return;
  const { task, steps, logs } = bundle;
  const taskRef = getOrchestratorTaskRef(task);
  const path = taskRef.path;

  try {
    const batch = writeBatch(db);
    const taskSnap = await getDoc(taskRef);

    const safeTitle = (task.title || 'Orchestrated task').slice(0, 180);
    const safePrompt = (task.userPrompt || 'Task request').slice(0, 16000);
    const safeAgentId = (task.selectedAgentId || 'general-coordinator').slice(0, 80);
    const safeAgentLabel = (
      task.selectedAgentLabel || 'General Workspace Coordinator'
    ).slice(0, 120);

    if (!taskSnap.exists()) {
      batch.set(taskRef, {
        id: task.id,
        organizationId: task.organizationId,
        userId: task.userId,
        conversationId: (task.conversationId || '').slice(0, 128),
        scope: task.scope,
        title: safeTitle,
        userPrompt: safePrompt,
        status: task.status,
        intentCategory: task.intentCategory,
        intentSummary: (task.intentSummary || '').slice(0, 600),
        selectedAgentId: safeAgentId,
        selectedAgentLabel: safeAgentLabel,
        confidenceScore: Math.min(100, Math.max(0, Math.round(task.confidenceScore || 0))),
        uncertaintyLevel: task.uncertaintyLevel || 'medium',
        uncertaintyReason: (task.uncertaintyReason || '').slice(0, 600),
        requiresHumanEscalation: Boolean(task.requiresHumanEscalation),
        escalationReason: (task.escalationReason || '').slice(0, 600),
        escalationStatus:
          task.escalationStatus === 'pending' || task.escalationStatus === 'none'
            ? task.escalationStatus
            : 'none',
        totalSteps: Math.min(20, Math.max(0, Math.round(task.totalSteps || 0))),
        completedSteps: Math.min(20, Math.max(0, Math.round(task.completedSteps || 0))),
        retryCount: Math.min(10, Math.max(0, Math.round(task.retryCount || 0))),
        finalSummary: (task.finalSummary || '').slice(0, 32000),
        errorMessage: (task.errorMessage || '').slice(0, 500),
        reviewedBy: '',
        decisionNote: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (task.userId === auth.currentUser.uid) {
      batch.update(taskRef, {
        status: task.status,
        intentCategory: task.intentCategory,
        intentSummary: (task.intentSummary || '').slice(0, 600),
        selectedAgentId: safeAgentId,
        selectedAgentLabel: safeAgentLabel,
        confidenceScore: Math.min(100, Math.max(0, Math.round(task.confidenceScore || 0))),
        uncertaintyLevel: task.uncertaintyLevel || 'medium',
        uncertaintyReason: (task.uncertaintyReason || '').slice(0, 600),
        requiresHumanEscalation: Boolean(task.requiresHumanEscalation),
        escalationReason: (task.escalationReason || '').slice(0, 600),
        totalSteps: Math.min(20, Math.max(0, Math.round(task.totalSteps || 0))),
        completedSteps: Math.min(20, Math.max(0, Math.round(task.completedSteps || 0))),
        retryCount: Math.min(10, Math.max(0, Math.round(task.retryCount || 0))),
        finalSummary: (task.finalSummary || '').slice(0, 32000),
        errorMessage: (task.errorMessage || '').slice(0, 500),
        updatedAt: serverTimestamp(),
      });
    }

    for (const step of steps.slice(0, 20)) {
      const stepRef = getOrchestratorStepRef(task, step.id);
      const stepSnap = taskSnap.exists() ? await getDoc(stepRef) : null;
      if (!stepSnap || !stepSnap.exists()) {
        batch.set(stepRef, {
          id: step.id,
          taskId: task.id,
          organizationId: task.organizationId,
          userId: step.userId,
          stepIndex: Math.min(20, Math.max(0, Math.round(step.stepIndex))),
          title: (step.title || 'Step').slice(0, 180),
          description: (step.description || 'Execute step').slice(0, 600),
          targetAgentId: (step.targetAgentId || 'general-coordinator').slice(0, 80),
          targetAgentLabel: (
            step.targetAgentLabel || 'General Workspace Coordinator'
          ).slice(0, 120),
          toolId: (step.toolId || 'none').slice(0, 80),
          riskLevel: step.riskLevel,
          permissionStatus: step.permissionStatus,
          status: step.status,
          attemptCount: Math.min(10, Math.max(0, Math.round(step.attemptCount))),
          maxAttempts: Math.min(10, Math.max(1, Math.round(step.maxAttempts || 2))),
          outputSummary: (step.outputSummary || '').slice(0, 2000),
          errorMessage: (step.errorMessage || '').slice(0, 500),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.update(stepRef, {
          status: step.status,
          attemptCount: Math.min(10, Math.max(0, Math.round(step.attemptCount))),
          outputSummary: (step.outputSummary || '').slice(0, 2000),
          errorMessage: (step.errorMessage || '').slice(0, 500),
          updatedAt: serverTimestamp(),
        });
      }
    }

    for (const log of logs.slice(-25)) {
      const logRef = getOrchestratorLogRef(task, log.id);
      const logSnap = taskSnap.exists() ? await getDoc(logRef) : null;
      if (!logSnap || !logSnap.exists()) {
        batch.set(logRef, {
          id: log.id,
          taskId: task.id,
          organizationId: task.organizationId,
          userId: auth.currentUser.uid,
          level: log.level,
          phase: log.phase,
          message: (log.message || 'Event').slice(0, 600),
          createdAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncOrchestratorDecisionToFirestore(
  bundle: OrchestrationTaskBundle
): Promise<void> {
  if (!auth.currentUser) return;
  const { task, steps, logs } = bundle;
  const taskRef = getOrchestratorTaskRef(task);

  try {
    const taskSnap = await getDoc(taskRef);
    if (!taskSnap.exists()) return;

    const batch = writeBatch(db);
    batch.update(taskRef, {
      status: task.status,
      escalationStatus: task.escalationStatus,
      reviewedBy: (task.reviewedBy || auth.currentUser.uid).slice(0, 128),
      decisionNote: (task.decisionNote || '').slice(0, 500),
      finalSummary: (task.finalSummary || '').slice(0, 32000),
      updatedAt: serverTimestamp(),
    });

    for (const step of steps.slice(0, 20)) {
      const stepRef = getOrchestratorStepRef(task, step.id);
      const stepSnap = await getDoc(stepRef);
      if (stepSnap.exists()) {
        batch.update(stepRef, {
          status: step.status,
          attemptCount: Math.min(10, Math.max(0, Math.round(step.attemptCount))),
          outputSummary: (step.outputSummary || '').slice(0, 2000),
          errorMessage: (step.errorMessage || '').slice(0, 500),
          updatedAt: serverTimestamp(),
        });
      }
    }

    const latestLogs: OrchestrationExecutionLog[] = logs.slice(-5);
    for (const log of latestLogs) {
      const logRef = getOrchestratorLogRef(task, log.id);
      const logSnap = await getDoc(logRef);
      if (!logSnap.exists()) {
        batch.set(logRef, {
          id: log.id,
          taskId: task.id,
          organizationId: task.organizationId,
          userId: auth.currentUser.uid,
          level: log.level,
          phase: log.phase,
          message: (log.message || 'Review decision').slice(0, 600),
          createdAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, taskRef.path);
  }
}

export async function syncAgentConfigAndVersionToFirestore(params: {
  config: SpecialistAgentConfigRecord;
  version?: SpecialistAgentVersionRecord;
}): Promise<void> {
  if (!auth.currentUser) return;
  const { config, version } = params;
  if (!config.organizationId || config.organizationId === 'personal') return;

  const agentRef = doc(
    db,
    'organizations',
    config.organizationId,
    'specialist_agents',
    config.agentId
  );

  try {
    const batch = writeBatch(db);
    const agentSnap = await getDoc(agentRef);
    const allowedToolsSummary = (config.allowedTools || [])
      .join(', ')
      .slice(0, 800);

    if (!agentSnap.exists()) {
      batch.set(agentRef, {
        id: config.agentId,
        organizationId: config.organizationId,
        agentId: config.agentId,
        status: config.status,
        activeVersionId: config.activeVersionId.slice(0, 128),
        activeVersionNumber: Math.min(
          10000,
          Math.max(1, Math.round(config.activeVersionNumber || 1))
        ),
        confidenceThreshold: Math.min(
          100,
          Math.max(0, Math.round(config.confidenceThreshold || 0))
        ),
        requireHumanApproval: Boolean(config.requireHumanApproval),
        allowedToolsSummary,
        updatedBy: auth.currentUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(agentRef, {
        status: config.status,
        activeVersionId: config.activeVersionId.slice(0, 128),
        activeVersionNumber: Math.min(
          10000,
          Math.max(1, Math.round(config.activeVersionNumber || 1))
        ),
        confidenceThreshold: Math.min(
          100,
          Math.max(0, Math.round(config.confidenceThreshold || 0))
        ),
        requireHumanApproval: Boolean(config.requireHumanApproval),
        allowedToolsSummary,
        updatedBy: auth.currentUser.uid,
        updatedAt: serverTimestamp(),
      });
    }

    if (version && version.systemInstruction.trim().length >= 10) {
      const versionRef = doc(
        db,
        'organizations',
        config.organizationId,
        'specialist_agents',
        config.agentId,
        'versions',
        version.id
      );
      const versionSnap = await getDoc(versionRef);
      if (!versionSnap.exists()) {
        batch.set(versionRef, {
          id: version.id,
          organizationId: config.organizationId,
          agentId: config.agentId,
          versionNumber: Math.min(
            10000,
            Math.max(1, Math.round(version.versionNumber || 1))
          ),
          systemInstruction: version.systemInstruction.trim().slice(0, 8000),
          changeNote: (version.changeNote || '').slice(0, 300),
          createdBy: auth.currentUser.uid,
          createdAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, agentRef.path);
  }
}

export async function syncAgentExecutionToFirestore(
  execution: SpecialistAgentExecutionRecord
): Promise<void> {
  if (!auth.currentUser) return;
  if (!execution.organizationId || execution.organizationId === 'personal') return;

  const execRef = doc(
    db,
    'organizations',
    execution.organizationId,
    'agent_executions',
    execution.id
  );

  try {
    const snap = await getDoc(execRef);
    if (snap.exists()) return;
    await setDoc(execRef, {
      id: execution.id,
      organizationId: execution.organizationId,
      agentId: execution.agentId,
      versionId: execution.versionId.slice(0, 128),
      versionNumber: Math.min(
        10000,
        Math.max(1, Math.round(execution.versionNumber || 1))
      ),
      userId: auth.currentUser.uid,
      orchestrationTaskId: (execution.orchestrationTaskId || '').slice(0, 128),
      triggerSource: execution.triggerSource,
      status: execution.status,
      inputSummary: (execution.inputSummary || 'Agent execution').slice(0, 1000),
      outputSummary: (execution.outputSummary || '').slice(0, 4000),
      toolsUsedSummary: (execution.toolsUsed || []).join(', ').slice(0, 500),
      confidenceScore: Math.min(
        100,
        Math.max(0, Math.round(execution.confidenceScore || 0))
      ),
      requiresHumanApproval: Boolean(execution.requiresHumanApproval),
      approvalReason: (execution.approvalReason || '').slice(0, 500),
      errorMessage: (execution.errorMessage || '').slice(0, 500),
      provider: (execution.provider || '').slice(0, 40),
      model: (execution.model || '').slice(0, 80),
      promptTokens: Math.max(0, Math.round(execution.promptTokens || 0)),
      completionTokens: Math.max(0, Math.round(execution.completionTokens || 0)),
      totalTokens: Math.max(0, Math.round(execution.totalTokens || 0)),
      latencyMs: Math.min(600000, Math.max(0, Math.round(execution.latencyMs || 0))),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, execRef.path);
  }
}

export async function syncKnowledgeCollectionToFirestore(
  col: KnowledgeCollectionRecord
): Promise<void> {
  if (!auth.currentUser || !col.organizationId || col.organizationId === 'personal') {
    return;
  }
  const ref = doc(
    db,
    'organizations',
    col.organizationId,
    'knowledge_collections',
    col.id
  );

  try {
    const snap = await getDoc(ref);
    const safeName = (col.name || 'Collection').slice(0, 120);
    const safeDesc = (col.description || '').slice(0, 600);
    const safeCount = Math.min(100000, Math.max(0, Math.round(col.sourceCount || 0)));

    if (!snap.exists()) {
      await setDoc(ref, {
        id: col.id,
        organizationId: col.organizationId,
        name: safeName,
        description: safeDesc,
        status: col.status,
        sourceCount: safeCount,
        createdBy: auth.currentUser.uid,
        updatedBy: auth.currentUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        name: safeName,
        description: safeDesc,
        status: col.status,
        sourceCount: safeCount,
        updatedBy: auth.currentUser.uid,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, ref.path);
  }
}

export async function deleteKnowledgeCollectionInFirestore(
  organizationId: string,
  collectionId: string
): Promise<void> {
  if (!auth.currentUser || !organizationId || organizationId === 'personal') return;
  const ref = doc(
    db,
    'organizations',
    organizationId,
    'knowledge_collections',
    collectionId
  );
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    await deleteDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, ref.path);
  }
}

export async function syncKnowledgeSourcePackageToFirestore(params: {
  source: KnowledgeSourceRecord;
  collection?: KnowledgeCollectionRecord | null;
  processingJob?: KnowledgeProcessingRecord | null;
  chunks?: KnowledgeChunkRecord[];
  replaceChunks?: boolean;
}): Promise<void> {
  if (!auth.currentUser) return;
  const { source, collection: colRecord, processingJob, chunks, replaceChunks } = params;
  if (!source.organizationId || source.organizationId === 'personal') return;

  const sourceRef = doc(
    db,
    'organizations',
    source.organizationId,
    'knowledge_sources',
    source.id
  );

  try {
    const safeTitle = (source.title || source.fileName || 'Reference').slice(0, 180);
    const safeDesc = (source.description || '').slice(0, 1000);
    const safeTagsSummary = (source.tags || []).join(', ').slice(0, 400);
    const safeChunkCount = Math.min(10000, Math.max(0, Math.round(source.chunkCount || 0)));
    const safeExtractedCharCount = Math.min(
      5000000,
      Math.max(0, Math.round(source.extractedCharCount || 0))
    );
    const safeStatus =
      source.processingStatus === 'indexed' &&
      (safeChunkCount < 1 || safeExtractedCharCount < 1)
        ? 'failed'
        : source.processingStatus;

    const sourceSnap = await getDoc(sourceRef);
    if (!sourceSnap.exists()) {
      await setDoc(sourceRef, {
        id: source.id,
        organizationId: source.organizationId,
        collectionId: source.collectionId,
        title: safeTitle,
        description: safeDesc,
        tagsSummary: safeTagsSummary,
        fileName: source.fileName.slice(0, 200),
        mimeType: source.mimeType.slice(0, 120),
        sizeBytes: Math.min(20000000, Math.max(1, Math.round(source.sizeBytes || 1))),
        sha256: source.sha256,
        storageKey: source.storageKey.slice(0, 200),
        processingStatus: safeStatus,
        status: source.status,
        chunkCount: safeChunkCount,
        extractedCharCount: safeExtractedCharCount,
        errorMessage: (source.errorMessage || '').slice(0, 500),
        uploadedBy: auth.currentUser.uid,
        updatedBy: auth.currentUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(sourceRef, {
        collectionId: source.collectionId,
        title: safeTitle,
        description: safeDesc,
        tagsSummary: safeTagsSummary,
        processingStatus: safeStatus,
        status: source.status,
        chunkCount: safeChunkCount,
        extractedCharCount: safeExtractedCharCount,
        errorMessage: (source.errorMessage || '').slice(0, 500),
        updatedBy: auth.currentUser.uid,
        updatedAt: serverTimestamp(),
      });
    }

    if (colRecord) {
      await syncKnowledgeCollectionToFirestore(colRecord);
    }

    if (processingJob) {
      const jobRef = doc(
        db,
        'organizations',
        source.organizationId,
        'knowledge_processing_jobs',
        processingJob.id
      );
      const jobSnap = await getDoc(jobRef);
      const safeJobChunkCount = Math.min(
        10000,
        Math.max(0, Math.round(processingJob.chunkCount || 0))
      );
      if (!jobSnap.exists()) {
        await setDoc(jobRef, {
          id: processingJob.id,
          organizationId: source.organizationId,
          sourceId: source.id,
          status: processingJob.status,
          stage: processingJob.stage,
          errorMessage: (processingJob.errorMessage || '').slice(0, 500),
          chunkCount: safeJobChunkCount,
          triggeredBy: auth.currentUser.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(jobRef, {
          status: processingJob.status,
          stage: processingJob.stage,
          errorMessage: (processingJob.errorMessage || '').slice(0, 500),
          chunkCount: safeJobChunkCount,
          updatedAt: serverTimestamp(),
        });
      }
    }

    if (replaceChunks) {
      const existingChunksSnap = await getDocs(
        query(
          collection(
            db,
            'organizations',
            source.organizationId,
            'knowledge_chunks'
          ),
          where('organizationId', '==', source.organizationId),
          where('sourceId', '==', source.id)
        )
      );

      for (let i = 0; i < existingChunksSnap.docs.length; i += 400) {
        const batch = writeBatch(db);
        for (const chunkDoc of existingChunksSnap.docs.slice(i, i + 400)) {
          batch.delete(chunkDoc.ref);
        }
        await batch.commit();
      }
    }

    if (chunks && chunks.length > 0) {
      for (let i = 0; i < chunks.length; i += 400) {
        const batch = writeBatch(db);
        for (const chunk of chunks.slice(i, i + 400)) {
          const safeContent = chunk.content.slice(0, 4000);
          if (!safeContent) continue;
          const chunkRef = doc(
            db,
            'organizations',
            source.organizationId,
            'knowledge_chunks',
            chunk.id
          );
          batch.set(chunkRef, {
            id: chunk.id,
            organizationId: source.organizationId,
            sourceId: source.id,
            collectionId: chunk.collectionId,
            chunkIndex: Math.min(10000, Math.max(0, Math.round(chunk.chunkIndex))),
            content: safeContent,
            charCount: safeContent.length,
            tokenEstimate: Math.min(
              2000,
              Math.max(1, Math.round(chunk.tokenEstimate || 1))
            ),
            createdAt: serverTimestamp(),
          });
        }
        await batch.commit();
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, sourceRef.path);
  }
}

export async function deleteKnowledgeSourceInFirestore(
  organizationId: string,
  sourceId: string
): Promise<void> {
  if (!auth.currentUser || !organizationId || organizationId === 'personal') return;
  const sourceRef = doc(
    db,
    'organizations',
    organizationId,
    'knowledge_sources',
    sourceId
  );

  try {
    const existingChunksSnap = await getDocs(
      query(
        collection(db, 'organizations', organizationId, 'knowledge_chunks'),
        where('organizationId', '==', organizationId),
        where('sourceId', '==', sourceId)
      )
    );
    for (let i = 0; i < existingChunksSnap.docs.length; i += 400) {
      const batch = writeBatch(db);
      for (const chunkDoc of existingChunksSnap.docs.slice(i, i + 400)) {
        batch.delete(chunkDoc.ref);
      }
      await batch.commit();
    }

    const sourceSnap = await getDoc(sourceRef);
    if (sourceSnap.exists()) {
      await deleteDoc(sourceRef);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, sourceRef.path);
  }
}

export async function syncDocumentRecordPackageToFirestore(params: {
  document: DocumentRecord;
  processingJob?: DocumentProcessingJob | null;
}): Promise<void> {
  const { document: docRecord, processingJob } = params;
  if (
    !auth.currentUser ||
    !docRecord.organizationId ||
    docRecord.organizationId === 'personal'
  ) {
    return;
  }

  const docRef = doc(
    db,
    'organizations',
    docRecord.organizationId,
    'documents',
    docRecord.id
  );

  try {
    const safeTitle = (docRecord.title || docRecord.fileName || 'Document').slice(
      0,
      180
    );
    const safeDesc = (docRecord.description || '').slice(0, 1000);
    const safeTagsSummary = (docRecord.tags || []).join(', ').slice(0, 400);
    const safeDocType = (docRecord.aiAnalysis?.documentType || '').slice(0, 120);
    const safeCompliance =
      docRecord.validationResult?.complianceStatus || 'not_applicable';
    const safeConfidence = Math.min(
      100,
      Math.max(0, Math.round(docRecord.aiAnalysis?.overallConfidence ?? 0))
    );
    const safeFactCount = Math.min(
      500,
      Math.max(0, docRecord.extractedFacts?.length ?? 0)
    );
    const safeWarningCount = Math.min(
      200,
      Math.max(0, docRecord.validationResult?.warnings?.length ?? 0)
    );
    const safeMissingCount = Math.min(
      200,
      Math.max(0, docRecord.missingInformation?.length ?? 0)
    );
    const safeSummary = (docRecord.aiAnalysis?.summary || '').slice(0, 4000);
    const safeLinkedKnowledge = (docRecord.linkedKnowledgeSourceId || '').slice(
      0,
      128
    );
    const safeError = (docRecord.errorMessage || '').slice(0, 500);

    const docSnap = await getDoc(docRef);
    if (!docSnap.exists()) {
      await setDoc(docRef, {
        id: docRecord.id,
        organizationId: docRecord.organizationId,
        title: safeTitle,
        category: docRecord.category,
        description: safeDesc,
        tagsSummary: safeTagsSummary,
        fileName: docRecord.fileName.slice(0, 200),
        mimeType: docRecord.mimeType.slice(0, 120),
        sizeBytes: Math.min(
          8388608,
          Math.max(1, Math.round(docRecord.sizeBytes || 1))
        ),
        sha256: docRecord.sha256,
        storageKey: docRecord.storageKey.slice(0, 200),
        status: docRecord.status,
        processingStage: docRecord.processingStage,
        documentType: safeDocType,
        complianceStatus: safeCompliance,
        overallConfidence: safeConfidence,
        factCount: safeFactCount,
        warningCount: safeWarningCount,
        missingInfoCount: safeMissingCount,
        summary: safeSummary,
        linkedKnowledgeSourceId: safeLinkedKnowledge,
        errorMessage: safeError,
        uploadedBy: auth.currentUser.uid,
        updatedBy: auth.currentUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(docRef, {
        title: safeTitle,
        category: docRecord.category,
        description: safeDesc,
        tagsSummary: safeTagsSummary,
        status: docRecord.status,
        processingStage: docRecord.processingStage,
        documentType: safeDocType,
        complianceStatus: safeCompliance,
        overallConfidence: safeConfidence,
        factCount: safeFactCount,
        warningCount: safeWarningCount,
        missingInfoCount: safeMissingCount,
        summary: safeSummary,
        linkedKnowledgeSourceId: safeLinkedKnowledge,
        errorMessage: safeError,
        updatedBy: auth.currentUser.uid,
        updatedAt: serverTimestamp(),
      });
    }

    if (processingJob) {
      const jobRef = doc(
        db,
        'organizations',
        docRecord.organizationId,
        'document_jobs',
        processingJob.id
      );
      const jobSnap = await getDoc(jobRef);
      const safeTotalTokens = Math.min(
        20000000,
        Math.max(0, Math.round(processingJob.totalTokens || 0))
      );
      if (!jobSnap.exists()) {
        await setDoc(jobRef, {
          id: processingJob.id,
          organizationId: docRecord.organizationId,
          documentId: docRecord.id,
          status: processingJob.status,
          stage: processingJob.stage,
          errorMessage: (processingJob.errorMessage || '').slice(0, 500),
          provider: (processingJob.provider || '').slice(0, 40),
          model: (processingJob.model || '').slice(0, 80),
          totalTokens: safeTotalTokens,
          triggeredBy: auth.currentUser.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(jobRef, {
          status: processingJob.status,
          stage: processingJob.stage,
          errorMessage: (processingJob.errorMessage || '').slice(0, 500),
          provider: (processingJob.provider || '').slice(0, 40),
          model: (processingJob.model || '').slice(0, 80),
          totalTokens: safeTotalTokens,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docRef.path);
  }
}

export async function deleteDocumentRecordInFirestore(
  organizationId: string,
  documentId: string
): Promise<void> {
  if (!auth.currentUser || !organizationId || organizationId === 'personal') return;
  const docRef = doc(db, 'organizations', organizationId, 'documents', documentId);
  try {
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      await deleteDoc(docRef);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docRef.path);
  }
}

export async function syncApprovalRequestToFirestore(params: {
  approval: ApprovalRequestRecord;
  comments?: ApprovalCommentRecord[];
  auditRecords?: ApprovalAuditRecord[];
  notifications?: ApprovalNotificationRecord[];
}): Promise<void> {
  const { approval, comments, auditRecords, notifications } = params;
  if (
    !auth.currentUser ||
    !approval.organizationId ||
    approval.organizationId === 'personal'
  ) {
    return;
  }

  const currentUid = auth.currentUser.uid;
  const reqRef = doc(
    db,
    'organizations',
    approval.organizationId,
    'approval_requests',
    approval.id
  );

  try {
    const reqSnap = await getDoc(reqRef);
    if (!reqSnap.exists()) {
      if (approval.requestedBy === currentUid) {
        await setDoc(reqRef, {
          id: approval.id,
          organizationId: approval.organizationId,
          sourceType: approval.sourceType,
          sourceTaskId: (approval.sourceTaskId || '').slice(0, 128),
          sourceDocumentId: (approval.sourceDocumentId || '').slice(0, 128),
          sourceExecutionId: (approval.sourceExecutionId || '').slice(0, 128),
          sourceIntegrationApprovalId: (
            approval.sourceIntegrationApprovalId || ''
          ).slice(0, 128),
          sourceWorkflowRunId: (approval.sourceWorkflowRunId || '').slice(0, 128),
          title: (approval.title || 'Approval Request').slice(0, 180),
          actionSummary: (approval.actionSummary || 'Review requested').slice(0, 600),
          riskLevel: approval.riskLevel,
          requiredReviewerRole: approval.requiredReviewerRole,
          status: 'pending',
          requestedBy: currentUid,
          requestedByEmail: (approval.requestedByEmail || '').slice(0, 254),
          assignedReviewerId: (approval.assignedReviewerId || '').slice(0, 128),
          reviewedBy: '',
          aiConfidenceScore: Math.min(
            100,
            Math.max(0, Math.round(approval.aiConfidenceScore ?? 75))
          ),
          aiExplanation: (approval.aiExplanation || '').slice(0, 2000),
          originalPreview: (approval.originalPreview || '').slice(0, 2000),
          proposedPreview: (approval.proposedPreview || '').slice(0, 2000),
          decisionNote: (approval.decisionNote || '').slice(0, 1000),
          changeRequestNote: (approval.changeRequestNote || '').slice(0, 1000),
          executionSummary: (approval.executionSummary || '').slice(0, 1000),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } else {
      const existingData = reqSnap.data() as { status?: string };
      const terminalInFirestore =
        existingData.status === 'rejected' ||
        existingData.status === 'executed' ||
        existingData.status === 'cancelled';

      if (!terminalInFirestore) {
        await updateDoc(reqRef, {
          status: approval.status,
          assignedReviewerId: (approval.assignedReviewerId || '').slice(0, 128),
          reviewedBy: (approval.reviewedBy || '').slice(0, 128),
          decisionNote: (approval.decisionNote || '').slice(0, 1000),
          changeRequestNote: (approval.changeRequestNote || '').slice(0, 1000),
          executionSummary: (approval.executionSummary || '').slice(0, 1000),
          proposedPreview: (approval.proposedPreview || '').slice(0, 2000),
          updatedAt: serverTimestamp(),
        });
      }
    }

    if (comments && comments.length > 0) {
      for (const comment of comments.slice(-15)) {
        if (comment.authorId !== currentUid) continue;
        const cRef = doc(
          db,
          'organizations',
          approval.organizationId,
          'approval_requests',
          approval.id,
          'comments',
          comment.id
        );
        const cSnap = await getDoc(cRef);
        if (!cSnap.exists()) {
          await setDoc(cRef, {
            id: comment.id,
            organizationId: approval.organizationId,
            approvalId: approval.id,
            authorId: currentUid,
            authorName: (comment.authorName || currentUid).slice(0, 120) || 'Member',
            authorRole: comment.authorRole,
            commentType: comment.commentType,
            body: (comment.body || 'Comment').slice(0, 2000) || 'Comment',
            createdAt: serverTimestamp(),
          });
        }
      }
    }

    if (auditRecords && auditRecords.length > 0) {
      for (const audit of auditRecords.slice(-15)) {
        if (audit.actorId !== currentUid) continue;
        const aRef = doc(
          db,
          'organizations',
          approval.organizationId,
          'approval_requests',
          approval.id,
          'audit',
          audit.id
        );
        const aSnap = await getDoc(aRef);
        if (!aSnap.exists()) {
          await setDoc(aRef, {
            id: audit.id,
            organizationId: approval.organizationId,
            approvalId: approval.id,
            actorId: currentUid,
            actorEmail: (audit.actorEmail || '').slice(0, 254),
            actorRole: audit.actorRole,
            eventType: audit.eventType,
            fromStatus: (audit.fromStatus || '').slice(0, 40),
            toStatus: (audit.toStatus || 'pending').slice(0, 40) || 'pending',
            note: (audit.note || '').slice(0, 1000),
            createdAt: serverTimestamp(),
          });
        }
      }
    }

    if (notifications && notifications.length > 0) {
      for (const notif of notifications.slice(0, 20)) {
        const nRef = doc(
          db,
          'organizations',
          approval.organizationId,
          'approval_notifications',
          notif.id
        );
        const nSnap = await getDoc(nRef);
        if (!nSnap.exists()) {
          await setDoc(nRef, {
            id: notif.id,
            organizationId: approval.organizationId,
            approvalId: notif.approvalId,
            recipientUserId: notif.recipientUserId,
            eventType: notif.eventType,
            title: (notif.title || 'Approval update').slice(0, 160),
            message: (notif.message || 'Approval update recorded.').slice(0, 500),
            severity: notif.severity,
            read: Boolean(notif.read),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, reqRef.path);
  }
}

export async function markApprovalNotificationsReadInFirestore(
  organizationId: string,
  notifications: ApprovalNotificationRecord[]
): Promise<void> {
  if (!auth.currentUser || !organizationId || organizationId === 'personal') return;
  const currentUid = auth.currentUser.uid;
  try {
    for (const notif of notifications) {
      if (notif.recipientUserId !== currentUid) continue;
      const nRef = doc(
        db,
        'organizations',
        organizationId,
        'approval_notifications',
        notif.id
      );
      const nSnap = await getDoc(nRef);
      if (nSnap.exists() && nSnap.data().read !== Boolean(notif.read)) {
        await updateDoc(nRef, {
          read: Boolean(notif.read),
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `organizations/${organizationId}/approval_notifications`
    );
  }
}

export async function syncWorkflowDefinitionToFirestore(params: {
  workflow: WorkflowDefinitionRecord;
  version?: WorkflowVersionRecord | null;
}): Promise<void> {
  const { workflow, version } = params;
  if (
    !auth.currentUser ||
    !workflow.organizationId ||
    workflow.organizationId === 'personal'
  ) {
    return;
  }

  const currentUid = auth.currentUser.uid;
  const wfRef = doc(
    db,
    'organizations',
    workflow.organizationId,
    'workflows',
    workflow.id
  );

  try {
    const batch = writeBatch(db);
    const wfSnap = await getDoc(wfRef);

    const payload = {
      name: (workflow.name || 'Workflow').slice(0, 140),
      description: (workflow.description || '').slice(0, 1000),
      category: workflow.category,
      status: workflow.status,
      triggerType: workflow.triggerType,
      activeVersionId: workflow.activeVersionId.slice(0, 128),
      activeVersionNumber: Math.min(
        10000,
        Math.max(1, Math.round(workflow.activeVersionNumber || 1))
      ),
      stepCount: Math.min(100, Math.max(1, Math.round(workflow.stepCount || 1))),
      failurePolicy: workflow.failurePolicy,
      defaultMaxRetries: Math.min(
        5,
        Math.max(0, Math.round(workflow.defaultMaxRetries ?? 1))
      ),
      preventDuplicateActiveRuns: Boolean(workflow.preventDuplicateActiveRuns),
      deduplicationWindowSeconds: Math.min(
        86400,
        Math.max(0, Math.round(workflow.deduplicationWindowSeconds ?? 120))
      ),
      maxConcurrentRuns: Math.min(
        25,
        Math.max(1, Math.round(workflow.maxConcurrentRuns ?? 3))
      ),
      updatedBy: currentUid,
      updatedAt: serverTimestamp(),
    };

    if (!wfSnap.exists()) {
      batch.set(wfRef, {
        id: workflow.id,
        organizationId: workflow.organizationId,
        createdBy: currentUid,
        createdAt: serverTimestamp(),
        ...payload,
      });
    } else {
      batch.update(wfRef, payload);
    }

    if (version) {
      const verRef = doc(
        db,
        'organizations',
        workflow.organizationId,
        'workflows',
        workflow.id,
        'versions',
        version.id
      );
      const verSnap = await getDoc(verRef);
      if (!verSnap.exists()) {
        batch.set(verRef, {
          id: version.id,
          organizationId: workflow.organizationId,
          workflowId: workflow.id,
          versionNumber: Math.min(
            10000,
            Math.max(1, Math.round(version.versionNumber || 1))
          ),
          changeNote: (version.changeNote || '').slice(0, 300),
          stepCount: Math.min(
            100,
            Math.max(1, Math.round(version.stepCount || 1))
          ),
          stepsSummary: (version.stepsSummary || '').slice(0, 1000),
          createdBy: currentUid,
          createdAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, wfRef.path);
  }
}

export async function deleteWorkflowInFirestore(
  organizationId: string,
  workflowId: string
): Promise<void> {
  if (!auth.currentUser || !organizationId || organizationId === 'personal') return;
  const wfRef = doc(db, 'organizations', organizationId, 'workflows', workflowId);
  try {
    const snap = await getDoc(wfRef);
    if (snap.exists()) {
      await deleteDoc(wfRef);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, wfRef.path);
  }
}

export async function syncWorkflowRunPackageToFirestore(params: {
  run: WorkflowRunRecord;
  stepRuns?: WorkflowStepRunRecord[];
  auditLogs?: WorkflowAuditLogRecord[];
}): Promise<void> {
  const { run, stepRuns, auditLogs } = params;
  if (!auth.currentUser || !run.organizationId || run.organizationId === 'personal') {
    return;
  }

  const currentUid = auth.currentUser.uid;
  const runRef = doc(
    db,
    'organizations',
    run.organizationId,
    'workflow_runs',
    run.id
  );

  try {
    const runSnap = await getDoc(runRef);
    const existingTerminal =
      runSnap.exists() &&
      ((runSnap.data() as { status?: string }).status === 'completed' ||
        (runSnap.data() as { status?: string }).status === 'cancelled');

    const safePayload = {
      status: run.status,
      currentStepId: (run.currentStepId || '').slice(0, 128),
      pendingApprovalId: (run.pendingApprovalId || '').slice(0, 128),
      completedStepCount: Math.min(
        200,
        Math.max(0, Math.round(run.completedStepCount || 0))
      ),
      totalStepCount: Math.min(
        200,
        Math.max(0, Math.round(run.totalStepCount || 0))
      ),
      retryCount: Math.min(50, Math.max(0, Math.round(run.retryCount || 0))),
      finalSummary: (run.finalSummary || '').slice(0, 8000),
      errorMessage: (run.errorMessage || '').slice(0, 500),
      updatedAt: serverTimestamp(),
    };

    if (!runSnap.exists()) {
      await setDoc(runRef, {
        id: run.id,
        organizationId: run.organizationId,
        workflowId: run.workflowId,
        workflowVersionId: run.workflowVersionId,
        workflowName: (run.workflowName || 'Workflow').slice(0, 140),
        versionNumber: Math.min(
          10000,
          Math.max(1, Math.round(run.versionNumber || 1))
        ),
        triggerSource: run.triggerSource,
        triggeredBy: currentUid,
        idempotencyKey: (run.idempotencyKey || '').slice(0, 128),
        createdAt: serverTimestamp(),
        ...safePayload,
      });
    } else if (!existingTerminal) {
      await updateDoc(runRef, safePayload);
    }

    if (stepRuns && stepRuns.length > 0) {
      for (const sr of stepRuns.slice(0, 40)) {
        const srRef = doc(
          db,
          'organizations',
          run.organizationId,
          'workflow_runs',
          run.id,
          'step_runs',
          sr.id
        );
        const srSnap = await getDoc(srRef);
        const srPatch = {
          status: sr.status,
          attemptCount: Math.min(20, Math.max(0, Math.round(sr.attemptCount || 0))),
          approvalId: (sr.approvalId || '').slice(0, 128),
          branchTaken: (sr.branchTaken || '').slice(0, 160),
          outputSummary: (sr.outputSummary || '').slice(0, 4000),
          errorMessage: (sr.errorMessage || '').slice(0, 500),
          totalTokens: Math.min(
            20000000,
            Math.max(0, Math.round(sr.totalTokens || 0))
          ),
          updatedAt: serverTimestamp(),
        };
        if (!srSnap.exists()) {
          await setDoc(srRef, {
            id: sr.id,
            organizationId: run.organizationId,
            workflowId: run.workflowId,
            runId: run.id,
            stepId: sr.stepId,
            stepType: sr.stepType,
            stepTitle: (sr.stepTitle || sr.stepId).slice(0, 140),
            maxRetries: Math.min(5, Math.max(0, Math.round(sr.maxRetries || 0))),
            agentId: (sr.agentId || '').slice(0, 80),
            createdAt: serverTimestamp(),
            ...srPatch,
          });
        } else {
          await updateDoc(srRef, srPatch);
        }
      }
    }

    if (auditLogs && auditLogs.length > 0) {
      for (const log of auditLogs.slice(-25)) {
        const aRef = doc(
          db,
          'organizations',
          run.organizationId,
          'workflow_runs',
          run.id,
          'audit',
          log.id
        );
        const aSnap = await getDoc(aRef);
        if (!aSnap.exists()) {
          await setDoc(aRef, {
            id: log.id,
            organizationId: run.organizationId,
            workflowId: run.workflowId,
            runId: run.id,
            actorId: currentUid,
            actorRole: log.actorRole,
            eventType: log.eventType,
            stepId: (log.stepId || '').slice(0, 128),
            message: (log.message || log.eventType).slice(0, 600),
            createdAt: serverTimestamp(),
          });
        }
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, runRef.path);
  }
}





