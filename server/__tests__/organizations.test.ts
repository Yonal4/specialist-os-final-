import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import { attachFinalErrorHandlers, createApiApp } from '../app.ts';
import { setIdTokenVerifierForTesting } from '../lib/firebase-admin.ts';
import { setFirestoreOrgSyncFetcherForTesting } from '../lib/firestoreRest.ts';
import { organizationStore } from '../services/organizationStore.ts';
import { sessionStore } from '../services/sessionStore.ts';

describe('Specialist OS Company Workspace & Multi-Tenancy', () => {
  let server: http.Server;
  let baseUrl: string;

  const userA = {
    uid: 'user_alice',
    email: 'alice@acme.test',
    email_verified: true,
    name: 'Alice Admin',
    firebase: { sign_in_provider: 'password' },
  };

  const userB = {
    uid: 'user_bob',
    email: 'bob@rival.test',
    email_verified: true,
    name: 'Bob Rival',
    firebase: { sign_in_provider: 'google.com' },
  };

  const unverifiedUser = {
    uid: 'user_unverified',
    email: 'pending@acme.test',
    email_verified: false,
    name: 'Pending User',
    firebase: { sign_in_provider: 'password' },
  };

  before(async () => {
    setIdTokenVerifierForTesting(async (token) => {
      if (token === 'token_alice') return userA as never;
      if (token === 'token_bob') return userB as never;
      if (token === 'token_unverified') return unverifiedUser as never;
      throw new Error('Invalid test token');
    });

    const app = createApiApp();
    attachFinalErrorHandlers(app);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  beforeEach(() => {
    organizationStore.clearAllForTesting();
    sessionStore.clearAllForTesting();
    setFirestoreOrgSyncFetcherForTesting(null);
  });

  after(async () => {
    setFirestoreOrgSyncFetcherForTesting(null);
    setIdTokenVerifierForTesting(null);
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('blocks unauthenticated and unverified users from accessing organization endpoints', async () => {
    const unauthRes = await fetch(`${baseUrl}/api/v1/organizations`);
    assert.equal(unauthRes.status, 401);

    const unverifiedRes = await fetch(`${baseUrl}/api/v1/organizations`, {
      headers: { Authorization: 'Bearer token_unverified' },
    });
    assert.equal(unverifiedRes.status, 403);
    const body = await unverifiedRes.json();
    assert.equal(body.error.code, 'FORBIDDEN');
  });

  it('creates an organization, default profile, and admin membership for verified user', async () => {
    const createRes = await fetch(`${baseUrl}/api/v1/organizations`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token_alice',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Acme Logistics',
        industry: 'Supply Chain',
        companySize: '51-200',
        brandColor: '#7047F5',
      }),
    });

    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.organization.name, 'Acme Logistics');
    assert.equal(created.organization.slug, 'acme-logistics');
    assert.equal(created.organization.ownerId, 'user_alice');
    assert.equal(created.profile.legalName, 'Acme Logistics');
    assert.equal(created.membership.role, 'admin');
    assert.equal(created.membership.status, 'active');

    const listRes = await fetch(`${baseUrl}/api/v1/organizations`, {
      headers: { Authorization: 'Bearer token_alice' },
    });
    assert.equal(listRes.status, 200);
    const listed = await listRes.json();
    assert.equal(listed.organizations.length, 1);
    assert.equal(listed.activeOrganizationId, created.organization.id);
  });

  it('rejects duplicate explicit slugs with 409 CONFLICT', async () => {
    const payload = {
      name: 'Vertex Labs',
      slug: 'vertex-labs',
      industry: 'Software',
      companySize: '11-50',
    };

    const first = await fetch(`${baseUrl}/api/v1/organizations`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token_alice',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    assert.equal(first.status, 201);

    const duplicate = await fetch(`${baseUrl}/api/v1/organizations`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token_bob',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    assert.equal(duplicate.status, 409);
    const body = await duplicate.json();
    assert.equal(body.error.code, 'CONFLICT');
  });

  it('enforces strict multi-tenant isolation across organizations', async () => {
    const createRes = await fetch(`${baseUrl}/api/v1/organizations`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token_alice',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Alice Private Co',
        industry: 'Finance',
        companySize: '11-50',
      }),
    });
    const { organization } = await createRes.json();

    // Bob's list must not include Alice's org
    const bobListRes = await fetch(`${baseUrl}/api/v1/organizations`, {
      headers: { Authorization: 'Bearer token_bob' },
    });
    const bobList = await bobListRes.json();
    assert.equal(bobList.organizations.length, 0);

    // Bob cannot read, update, profile-edit, switch to, list memberships, or delete Alice's org
    const checks = await Promise.all([
      fetch(`${baseUrl}/api/v1/organizations/${organization.id}`, {
        headers: { Authorization: 'Bearer token_bob' },
      }),
      fetch(`${baseUrl}/api/v1/organizations/${organization.id}`, {
        method: 'PATCH',
        headers: {
          Authorization: 'Bearer token_bob',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: 'Hijacked' }),
      }),
      fetch(`${baseUrl}/api/v1/organizations/${organization.id}/profile`, {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer token_bob',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ legalName: 'Hijacked LLC' }),
      }),
      fetch(`${baseUrl}/api/v1/organizations/${organization.id}/switch`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token_bob' },
      }),
      fetch(`${baseUrl}/api/v1/organizations/${organization.id}/memberships`, {
        headers: { Authorization: 'Bearer token_bob' },
      }),
      fetch(`${baseUrl}/api/v1/organizations/${organization.id}`, {
        method: 'DELETE',
        headers: {
          Authorization: 'Bearer token_bob',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ confirmText: organization.slug }),
      }),
    ]);

    for (const res of checks) {
      assert.equal(res.status, 403);
      const errBody = await res.json();
      assert.equal(errBody.error.code, 'TENANT_ISOLATION_VIOLATION');
    }
  });

  it('updates business profile, branding, address, and blocks unsafe URLs', async () => {
    const createRes = await fetch(`${baseUrl}/api/v1/organizations`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token_alice',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Northstar Ops',
        industry: 'Operations',
        companySize: '11-50',
      }),
    });
    const { organization } = await createRes.json();

    // Unsafe javascript: URL must be rejected
    const badUrlRes = await fetch(
      `${baseUrl}/api/v1/organizations/${organization.id}/profile`,
      {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer token_alice',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          logoUrl: 'javascript:alert(1)',
        }),
      }
    );
    assert.equal(badUrlRes.status, 400);

    // Valid profile update
    const goodRes = await fetch(
      `${baseUrl}/api/v1/organizations/${organization.id}/profile`,
      {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer token_alice',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          legalName: 'Northstar Operations Inc.',
          tagline: 'Precision enterprise automation',
          industry: 'Manufacturing',
          subIndustry: 'Robotics',
          companySize: '51-200',
          brandColor: '#438BFF',
          brandSecondaryColor: '#7047F5',
          logoUrl: 'https://example.com/logo.png',
          websiteUrl: 'https://northstar.example.com',
          addressLine1: '500 Market Street',
          city: 'San Francisco',
          stateProvince: 'CA',
          postalCode: '94105',
          country: 'United States',
          businessEmail: 'ops@northstar.example.com',
          businessPhone: '+1 415 555 0199',
          timezone: 'America/Los_Angeles',
          currency: 'usd',
        }),
      }
    );
    assert.equal(goodRes.status, 200);
    const updated = await goodRes.json();
    assert.equal(updated.profile.legalName, 'Northstar Operations Inc.');
    assert.equal(updated.profile.currency, 'USD');
    assert.equal(updated.organization.industry, 'Manufacturing');
    assert.equal(updated.organization.companySize, '51-200');
    assert.equal(updated.organization.brandColor, '#438BFF');
    assert.equal(updated.organization.logoUrl, 'https://example.com/logo.png');
  });

  it('supports workspace switching across multiple organizations for a user', async () => {
    const res1 = await fetch(`${baseUrl}/api/v1/organizations`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token_alice',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Alpha Corp',
        industry: 'Retail',
        companySize: '1-10',
      }),
    });
    const org1 = (await res1.json()).organization;

    const res2 = await fetch(`${baseUrl}/api/v1/organizations`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token_alice',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Beta Corp',
        industry: 'Healthcare',
        companySize: '51-200',
      }),
    });
    const org2 = (await res2.json()).organization;

    const switchRes = await fetch(
      `${baseUrl}/api/v1/organizations/${org1.id}/switch`,
      {
        method: 'POST',
        headers: { Authorization: 'Bearer token_alice' },
      }
    );
    assert.equal(switchRes.status, 200);
    const switched = await switchRes.json();
    assert.equal(switched.activeOrganizationId, org1.id);

    const listRes = await fetch(`${baseUrl}/api/v1/organizations`, {
      headers: { Authorization: 'Bearer token_alice' },
    });
    const listBody = await listRes.json();
    assert.equal(listBody.organizations.length, 2);
    assert.equal(listBody.activeOrganizationId, org1.id);
    assert.notEqual(org1.id, org2.id);
  });

  it('enforces role and confirmation safeguards for organization updates and deletion', async () => {
    const createRes = await fetch(`${baseUrl}/api/v1/organizations`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token_alice',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Shielded Co',
        industry: 'Legal',
        companySize: '11-50',
      }),
    });
    const { organization } = await createRes.json();

    // Add Bob as a regular member for safeguard verification
    organizationStore.addMembershipForTesting({
      organizationId: organization.id,
      userId: 'user_bob',
      role: 'member',
      status: 'active',
    });

    // Regular member can read, but cannot update or delete
    const memberRead = await fetch(`${baseUrl}/api/v1/organizations/${organization.id}`, {
      headers: { Authorization: 'Bearer token_bob' },
    });
    assert.equal(memberRead.status, 200);

    const memberUpdate = await fetch(
      `${baseUrl}/api/v1/organizations/${organization.id}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: 'Bearer token_bob',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: 'Member Edit' }),
      }
    );
    assert.equal(memberUpdate.status, 403);

    // Owner cannot delete without exact confirmation text
    const badConfirmDelete = await fetch(
      `${baseUrl}/api/v1/organizations/${organization.id}`,
      {
        method: 'DELETE',
        headers: {
          Authorization: 'Bearer token_alice',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ confirmText: 'wrong-slug' }),
      }
    );
    assert.equal(badConfirmDelete.status, 400);

    // Owner cannot delete with other active members unless acknowledged
    const memberGuardDelete = await fetch(
      `${baseUrl}/api/v1/organizations/${organization.id}`,
      {
        method: 'DELETE',
        headers: {
          Authorization: 'Bearer token_alice',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ confirmText: organization.slug }),
      }
    );
    assert.equal(memberGuardDelete.status, 409);

    // Non-owner admin still cannot delete owner's workspace
    organizationStore.addMembershipForTesting({
      organizationId: organization.id,
      userId: 'user_bob',
      role: 'admin',
      status: 'active',
    });
    const nonOwnerDelete = await fetch(
      `${baseUrl}/api/v1/organizations/${organization.id}`,
      {
        method: 'DELETE',
        headers: {
          Authorization: 'Bearer token_bob',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          confirmText: organization.slug,
          acknowledgeMemberRemoval: true,
        }),
      }
    );
    assert.equal(nonOwnerDelete.status, 403);

    // Owner deletes with explicit confirmation and member acknowledgment
    const ownerDelete = await fetch(
      `${baseUrl}/api/v1/organizations/${organization.id}`,
      {
        method: 'DELETE',
        headers: {
          Authorization: 'Bearer token_alice',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          confirmText: organization.slug,
          acknowledgeMemberRemoval: true,
        }),
      }
    );
    assert.equal(ownerDelete.status, 200);
    const deleteBody = await ownerDelete.json();
    assert.equal(deleteBody.deleted, true);

    const afterList = await fetch(`${baseUrl}/api/v1/organizations`, {
      headers: { Authorization: 'Bearer token_alice' },
    });
    assert.equal((await afterList.json()).organizations.length, 0);
  });

  it('hydrates verified Firestore organization into backend store so agent and workspace routes succeed after restart', async () => {
    const createRes = await fetch(`${baseUrl}/api/v1/organizations`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token_alice',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Elyon VOss',
        industry: 'Technology & SaaS',
        companySize: '11-50',
        brandColor: '#7047F5',
      }),
    });
    assert.equal(createRes.status, 201);
    const createdBundle = await createRes.json();

    // Simulate backend restart losing ephemeral memory/.data state
    organizationStore.clearAllForTesting();

    const preSyncAgents = await fetch(
      `${baseUrl}/api/v1/agents?organizationId=${encodeURIComponent(
        createdBundle.organization.id
      )}`,
      {
        headers: { Authorization: 'Bearer token_alice' },
      }
    );
    assert.equal(preSyncAgents.status, 404);
    assert.equal((await preSyncAgents.json()).error.message, 'Organization not found');

    setFirestoreOrgSyncFetcherForTesting(async ({ userId }) => {
      assert.equal(userId, 'user_alice');
      return {
        organizations: [createdBundle],
        activeOrganizationId: createdBundle.organization.id,
      };
    });

    // Reject mismatched Firebase ID token on cookie session
    const sessionRes = await fetch(`${baseUrl}/api/v1/auth/session`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token_alice',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ deviceLabel: 'Test Browser' }),
    });
    assert.equal(sessionRes.status, 201);
    const cookieHeader = (sessionRes.headers.get('set-cookie') || '').split(';')[0];

    const mismatchRes = await fetch(`${baseUrl}/api/v1/organizations/sync-firestore`, {
      method: 'POST',
      headers: {
        Cookie: cookieHeader,
        'X-Requested-With': 'XMLHttpRequest',
        'X-Firebase-Id-Token': 'token_bob',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    assert.equal(mismatchRes.status, 403);

    const syncRes = await fetch(`${baseUrl}/api/v1/organizations/sync-firestore`, {
      method: 'POST',
      headers: {
        Cookie: cookieHeader,
        'X-Requested-With': 'XMLHttpRequest',
        'X-Firebase-Id-Token': 'token_alice',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        organizationIds: [createdBundle.organization.id],
      }),
    });
    assert.equal(syncRes.status, 200);
    const syncBody = await syncRes.json();
    assert.equal(syncBody.hydratedCount, 1);
    assert.equal(syncBody.activeOrganizationId, createdBundle.organization.id);
    assert.equal(syncBody.organizations[0].organization.name, 'Elyon VOss');

    const postSyncAgents = await fetch(
      `${baseUrl}/api/v1/agents?organizationId=${encodeURIComponent(
        createdBundle.organization.id
      )}`,
      {
        headers: { Authorization: 'Bearer token_alice' },
      }
    );
    assert.equal(postSyncAgents.status, 200);
    const agentsBody = await postSyncAgents.json();
    assert.equal(agentsBody.organizationId, createdBundle.organization.id);
    assert.equal(agentsBody.agents.length, 5);
  });
});
