import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import { attachFinalErrorHandlers, createApiApp } from '../app.ts';
import { signSessionCookieValue } from '../lib/crypto.ts';
import { SESSION_COOKIE_NAME } from '../middleware/auth.ts';
import { agentStore } from '../services/agentStore.ts';
import { approvalStore } from '../services/approvalStore.ts';
import { conversationStore } from '../services/conversationStore.ts';
import { documentStore } from '../services/documentStore.ts';
import { integrationStore } from '../services/integrationStore.ts';
import { knowledgeStore } from '../services/knowledgeStore.ts';
import { orchestratorStore } from '../services/orchestratorStore.ts';
import { organizationStore } from '../services/organizationStore.ts';
import { sessionStore } from '../services/sessionStore.ts';
import { teamStore } from '../services/teamStore.ts';
import { workflowStore } from '../services/workflowStore.ts';

function jsonHeaders(cookie: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Cookie: cookie,
    'X-Requested-With': 'XMLHttpRequest',
  };
}

function getHeaders(cookie: string): Record<string, string> {
  return {
    Cookie: cookie,
  };
}

describe('Specialist OS Step 12 — Team & Permissions RBAC', () => {
  let server: http.Server;
  let baseUrl: string;

  let ownerCookie: string;
  let adminCookie: string;
  let inviteeCookie: string;
  let strangerCookie: string;
  let unverifiedCookie: string;
  let rivalCookie: string;

  let acmeOrgId: string;
  let rivalOrgId: string;

  before(async () => {
    const app = createApiApp();
    attachFinalErrorHandlers(app);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (address && typeof address === 'object') {
          baseUrl = `http://127.0.0.1:${address.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    sessionStore.clearAllForTesting();
    organizationStore.clearAllForTesting();
    teamStore.clearAllForTesting();
    conversationStore.clearAllForTesting();
    integrationStore.clearAllForTesting();
    orchestratorStore.clearAllForTesting();
    agentStore.clearAllForTesting();
    knowledgeStore.clearAllForTesting();
    documentStore.clearAllForTesting();
    approvalStore.clearAllForTesting();
    workflowStore.clearAllForTesting();

    const sOwner = sessionStore.createSession({
      userId: 'user_owner',
      email: 'owner@acme.test',
      displayName: 'Olivia Owner',
      emailVerified: true,
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    ownerCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sOwner.rawToken)}`;

    const sAdmin = sessionStore.createSession({
      userId: 'user_admin',
      email: 'admin@acme.test',
      displayName: 'Aaron Admin',
      emailVerified: true,
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    adminCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sAdmin.rawToken)}`;

    const sInvitee = sessionStore.createSession({
      userId: 'user_invitee',
      email: 'maya@acme.test',
      displayName: 'Maya Employee',
      emailVerified: true,
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    inviteeCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sInvitee.rawToken)}`;

    const sStranger = sessionStore.createSession({
      userId: 'user_stranger',
      email: 'other@external.test',
      displayName: 'Other User',
      emailVerified: true,
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    strangerCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sStranger.rawToken)}`;

    const sUnverified = sessionStore.createSession({
      userId: 'user_unverified',
      email: 'pending@acme.test',
      displayName: 'Unverified User',
      emailVerified: false,
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    unverifiedCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sUnverified.rawToken)}`;

    const sRival = sessionStore.createSession({
      userId: 'user_rival',
      email: 'ceo@rival.test',
      displayName: 'Rival Owner',
      emailVerified: true,
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    rivalCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sRival.rawToken)}`;

    const acme = organizationStore.createOrganization('user_owner', {
      name: 'Acme Logistics',
      industry: 'Logistics & Supply Chain',
      companySize: '51-200',
    });
    acmeOrgId = acme.organization.id;

    organizationStore.addMembershipForTesting({
      organizationId: acmeOrgId,
      userId: 'user_admin',
      role: 'admin',
      status: 'active',
    });

    const rival = organizationStore.createOrganization('user_rival', {
      name: 'Rival Corp',
      industry: 'Technology & SaaS',
      companySize: '11-50',
    });
    rivalOrgId = rival.organization.id;
  });

  it('requires authentication and verified email for team endpoints', async () => {
    const unauth = await fetch(
      `${baseUrl}/api/v1/team/overview?organizationId=${acmeOrgId}`
    );
    assert.equal(unauth.status, 401);

    const unverified = await fetch(
      `${baseUrl}/api/v1/team/overview?organizationId=${acmeOrgId}`,
      { headers: getHeaders(unverifiedCookie) }
    );
    assert.equal(unverified.status, 403);
  });

  it('handles full invitation lifecycle: create, duplicate 409, resend, revoke, wrong-email 403, and code acceptance', async () => {
    // Non-owner Admin cannot invite someone as owner
    const adminInviteOwnerRes = await fetch(`${baseUrl}/api/v1/team/invitations`, {
      method: 'POST',
      headers: jsonHeaders(adminCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        email: 'escalate@acme.test',
        role: 'owner',
      }),
    });
    assert.equal(adminInviteOwnerRes.status, 403);

    // Owner invites Maya as manager
    const inviteRes = await fetch(`${baseUrl}/api/v1/team/invitations`, {
      method: 'POST',
      headers: jsonHeaders(ownerCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        email: 'maya@acme.test',
        displayName: 'Maya Employee',
        role: 'manager',
        note: 'Joining procurement operations',
      }),
    });
    assert.equal(inviteRes.status, 201);
    const inviteData = await inviteRes.json();
    assert.equal(inviteData.invitation.status, 'pending');
    assert.ok(inviteData.invitation.inviteCode.startsWith('inv_'));

    // Duplicate invitation returns 409 Conflict
    const dupRes = await fetch(`${baseUrl}/api/v1/team/invitations`, {
      method: 'POST',
      headers: jsonHeaders(ownerCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        email: 'maya@acme.test',
        role: 'employee',
      }),
    });
    assert.equal(dupRes.status, 409);

    // Resend invitation issues fresh code
    const resendRes = await fetch(
      `${baseUrl}/api/v1/team/invitations/${inviteData.invitation.id}/resend`,
      {
        method: 'POST',
        headers: jsonHeaders(ownerCookie),
        body: JSON.stringify({ organizationId: acmeOrgId }),
      }
    );
    assert.equal(resendRes.status, 200);
    const resent = await resendRes.json();
    assert.ok(resent.invitation.inviteCode.startsWith('inv_'));
    assert.notEqual(
      resent.invitation.inviteCode,
      inviteData.invitation.inviteCode
    );

    // Wrong-email user trying to accept gets 403
    const wrongEmailAccept = await fetch(
      `${baseUrl}/api/v1/team/invitations/accept-token`,
      {
        method: 'POST',
        headers: jsonHeaders(strangerCookie),
        body: JSON.stringify({ inviteToken: resent.invitation.inviteCode }),
      }
    );
    assert.equal(wrongEmailAccept.status, 403);

    // Invitee lists her own incoming invitations
    const mineRes = await fetch(`${baseUrl}/api/v1/team/invitations/mine`, {
      headers: getHeaders(inviteeCookie),
    });
    assert.equal(mineRes.status, 200);
    const mineData = await mineRes.json();
    assert.equal(mineData.invitations.length, 1);
    assert.equal(mineData.invitations[0].organizationId, acmeOrgId);

    // Invitee accepts by code
    const acceptRes = await fetch(
      `${baseUrl}/api/v1/team/invitations/accept-token`,
      {
        method: 'POST',
        headers: jsonHeaders(inviteeCookie),
        body: JSON.stringify({ inviteToken: resent.invitation.inviteCode }),
      }
    );
    assert.equal(acceptRes.status, 200);
    const accepted = await acceptRes.json();
    assert.equal(accepted.bundle.organization.id, acmeOrgId);
    assert.equal(accepted.bundle.membership.role, 'manager');

    // Accepting a revoked invitation fails cleanly with 409
    const revInviteRes = await fetch(`${baseUrl}/api/v1/team/invitations`, {
      method: 'POST',
      headers: jsonHeaders(ownerCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        email: 'other@external.test',
        role: 'reviewer',
      }),
    });
    assert.equal(revInviteRes.status, 201);
    const revCreated = await revInviteRes.json();

    const revokeRes = await fetch(
      `${baseUrl}/api/v1/team/invitations/${revCreated.invitation.id}/revoke`,
      {
        method: 'POST',
        headers: jsonHeaders(ownerCookie),
        body: JSON.stringify({ organizationId: acmeOrgId }),
      }
    );
    assert.equal(revokeRes.status, 200);

    const acceptRevoked = await fetch(
      `${baseUrl}/api/v1/team/invitations/accept-token`,
      {
        method: 'POST',
        headers: jsonHeaders(strangerCookie),
        body: JSON.stringify({ inviteToken: revCreated.invitation.inviteCode }),
      }
    );
    assert.equal(acceptRevoked.status, 409);
  });

  it('enforces dynamic role policies, per-member overrides, and backend route authorization', async () => {
    organizationStore.addMembershipForTesting({
      organizationId: acmeOrgId,
      userId: 'user_invitee',
      role: 'employee',
      status: 'active',
    });

    // Employee initially cannot create workflows (403)
    const empCreateWfBefore = await fetch(`${baseUrl}/api/v1/workflows`, {
      method: 'POST',
      headers: jsonHeaders(inviteeCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        name: 'Denied Workflow',
        category: 'operations',
        triggerType: 'manual',
        failurePolicy: 'fail_fast',
        defaultMaxRetries: 1,
        steps: [
          {
            id: 'step_trig',
            type: 'trigger',
            title: 'Start',
            description: 'Trigger',
            position: { x: 40, y: 80 },
            config: {},
          },
          {
            id: 'step_out',
            type: 'output',
            title: 'Finish',
            description: 'Done',
            position: { x: 320, y: 80 },
            config: {},
          },
        ],
        edges: [
          {
            id: 'edge_1',
            sourceStepId: 'step_trig',
            targetStepId: 'step_out',
            label: 'Next',
            isDefault: true,
            matchMode: 'all',
            rules: [],
          },
        ],
      }),
    });
    assert.equal(empCreateWfBefore.status, 403);

    // Owner grants workflows:author override and revokes knowledge:manage from Maya
    const overrideRes = await fetch(
      `${baseUrl}/api/v1/team/members/user_invitee/permissions`,
      {
        method: 'PUT',
        headers: jsonHeaders(ownerCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          grantedPermissions: ['workflows:author'],
          revokedPermissions: ['knowledge:manage'],
          note: 'Allow workflow authoring without knowledge edits',
        }),
      }
    );
    assert.equal(overrideRes.status, 200);
    const overrideData = await overrideRes.json();
    assert.ok(overrideData.member.effectivePermissions.includes('workflows:author'));
    assert.ok(!overrideData.member.effectivePermissions.includes('knowledge:manage'));

    // Now Maya CAN author workflows (201)
    const empCreateWfAfter = await fetch(`${baseUrl}/api/v1/workflows`, {
      method: 'POST',
      headers: jsonHeaders(inviteeCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        name: 'Permitted Workflow',
        category: 'operations',
        triggerType: 'manual',
        failurePolicy: 'fail_fast',
        defaultMaxRetries: 1,
        steps: [
          {
            id: 'step_trig',
            type: 'trigger',
            title: 'Start',
            description: 'Trigger',
            position: { x: 40, y: 80 },
            config: {},
          },
          {
            id: 'step_out',
            type: 'output',
            title: 'Finish',
            description: 'Done',
            position: { x: 320, y: 80 },
            config: {},
          },
        ],
        edges: [
          {
            id: 'edge_1',
            sourceStepId: 'step_trig',
            targetStepId: 'step_out',
            label: 'Next',
            isDefault: true,
            matchMode: 'all',
            rules: [],
          },
        ],
      }),
    });
    assert.equal(empCreateWfAfter.status, 201);

    // And Maya CANNOT create knowledge collections because knowledge:manage was revoked (403)
    const empCreateColDenied = await fetch(
      `${baseUrl}/api/v1/knowledge/collections`,
      {
        method: 'POST',
        headers: jsonHeaders(inviteeCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          name: 'Blocked Collection',
        }),
      }
    );
    assert.equal(empCreateColDenied.status, 403);

    // Revoking team:view blocks /overview with 403, while allowing self-inspection
    await fetch(`${baseUrl}/api/v1/team/members/user_invitee/permissions`, {
      method: 'PUT',
      headers: jsonHeaders(ownerCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        grantedPermissions: [],
        revokedPermissions: ['team:view'],
      }),
    });

    const overviewDenied = await fetch(
      `${baseUrl}/api/v1/team/overview?organizationId=${acmeOrgId}`,
      { headers: getHeaders(inviteeCookie) }
    );
    assert.equal(overviewDenied.status, 403);

    const selfInspect = await fetch(
      `${baseUrl}/api/v1/team/members/user_invitee?organizationId=${acmeOrgId}`,
      { headers: getHeaders(inviteeCookie) }
    );
    assert.equal(selfInspect.status, 200);

    // Owner policy preserves mandatory governance permissions even if empty list sent
    const ownerPolicyRes = await fetch(
      `${baseUrl}/api/v1/team/roles/owner/policy`,
      {
        method: 'PUT',
        headers: jsonHeaders(ownerCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          permissions: ['workspace:view'],
        }),
      }
    );
    assert.equal(ownerPolicyRes.status, 200);
    const ownerPolicyData = await ownerPolicyRes.json();
    assert.ok(ownerPolicyData.policy.permissions.includes('team:manage_permissions'));
    assert.ok(ownerPolicyData.policy.permissions.includes('workspace:delete'));
  });

  it('protects the last authorized owner and supports clean ownership transfer and member removal', async () => {
    // Cannot remove the last owner (409)
    const removeLastOwnerRes = await fetch(
      `${baseUrl}/api/v1/team/members/user_owner?organizationId=${acmeOrgId}`,
      {
        method: 'DELETE',
        headers: jsonHeaders(ownerCookie),
      }
    );
    assert.equal(removeLastOwnerRes.status, 409);

    // Cannot demote the last owner (409)
    const demoteLastOwnerRes = await fetch(
      `${baseUrl}/api/v1/team/members/user_owner/role`,
      {
        method: 'PATCH',
        headers: jsonHeaders(ownerCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          role: 'admin',
        }),
      }
    );
    assert.equal(demoteLastOwnerRes.status, 409);

    // Cannot suspend the last owner (409)
    const suspendLastOwnerRes = await fetch(
      `${baseUrl}/api/v1/team/members/user_owner/status`,
      {
        method: 'PATCH',
        headers: jsonHeaders(ownerCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          status: 'suspended',
        }),
      }
    );
    assert.equal(suspendLastOwnerRes.status, 409);

    // Non-owner Admin cannot transfer ownership (403)
    const nonOwnerTransfer = await fetch(
      `${baseUrl}/api/v1/team/ownership/transfer`,
      {
        method: 'POST',
        headers: jsonHeaders(adminCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          targetUserId: 'user_owner',
          previousOwnerNewRole: 'admin',
        }),
      }
    );
    assert.equal(nonOwnerTransfer.status, 403);

    // Owner transfers ownership to Aaron Admin
    const transferRes = await fetch(
      `${baseUrl}/api/v1/team/ownership/transfer`,
      {
        method: 'POST',
        headers: jsonHeaders(ownerCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          targetUserId: 'user_admin',
          previousOwnerNewRole: 'manager',
        }),
      }
    );
    assert.equal(transferRes.status, 200);
    const transferred = await transferRes.json();
    assert.equal(transferred.newOwner.userId, 'user_admin');
    assert.equal(transferred.newOwner.effectiveRole, 'owner');
    assert.equal(transferred.previousOwner.effectiveRole, 'manager');

    // New owner can remove previous owner safely now
    const removeOldOwner = await fetch(
      `${baseUrl}/api/v1/team/members/user_owner?organizationId=${acmeOrgId}`,
      {
        method: 'DELETE',
        headers: jsonHeaders(adminCookie),
      }
    );
    assert.equal(removeOldOwner.status, 200);

    // Removed user loses org access (403)
    const removedOverview = await fetch(
      `${baseUrl}/api/v1/team/overview?organizationId=${acmeOrgId}`,
      { headers: getHeaders(ownerCookie) }
    );
    assert.equal(removedOverview.status, 403);
  });

  it('prevents cross-organization access on all team routes', async () => {
    const crossOverview = await fetch(
      `${baseUrl}/api/v1/team/overview?organizationId=${acmeOrgId}`,
      { headers: getHeaders(rivalCookie) }
    );
    assert.equal(crossOverview.status, 403);

    const crossInvite = await fetch(`${baseUrl}/api/v1/team/invitations`, {
      method: 'POST',
      headers: jsonHeaders(rivalCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        email: 'spy@rival.test',
        role: 'admin',
      }),
    });
    assert.equal(crossInvite.status, 403);

    const rivalOverview = await fetch(
      `${baseUrl}/api/v1/team/overview?organizationId=${rivalOrgId}`,
      { headers: getHeaders(rivalCookie) }
    );
    assert.equal(rivalOverview.status, 200);
  });
});
