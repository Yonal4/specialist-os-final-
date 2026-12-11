import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MarketingStore } from '../services/marketingStore.ts';

test('marketing resource queries stay organization-scoped and paginated', () => {
  const store = new MarketingStore(false);
  const create = (organizationId: string, name: string) => store.create({
    organizationId,
    actorUserId: 'user_' + organizationId,
    kind: 'campaign',
    name,
    summary: '',
    status: 'draft',
    tags: [],
    referenceIds: [],
  });
  create('org_alpha', 'Alpha campaign');
  create('org_alpha', 'Another alpha');
  const foreign = create('org_beta', 'Beta campaign');

  const page = store.list({ organizationId: 'org_alpha', page: 1, pageSize: 1 });
  assert.equal(page.pagination.total, 2);
  assert.equal(page.items.length, 1);
  assert.notEqual(page.items[0]?.organizationId, 'org_beta');
  assert.throws(() => store.get('org_alpha', foreign.id));
});
