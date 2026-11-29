import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BroadcastRejectedError,
  evaluateTargetRecipients,
  getAvailableNotificationTypesForRole,
  sanitizePushBody,
} from './pushTargeting';
import type { Branch, Store, User, UserNotificationSettings } from '../types';

const branches: Branch[] = [
  { id: 10, companyId: 1, name: 'DSM Branch' },
  { id: 11, companyId: 1, name: 'Arusha Branch' },
  { id: 20, companyId: 2, name: 'Peter Grains HQ' },
];

const stores: Store[] = [
  { id: 101, companyId: 1, branchId: 10, name: 'DSM Store Alpha', phone: '+255700000101' },
  { id: 102, companyId: 1, branchId: 11, name: 'Arusha Store', phone: '+255700000102' },
  { id: 201, companyId: 2, branchId: 20, name: 'Peter Grains Store', phone: '+255700000201' },
];

const makeUser = (partial: Omit<Partial<User>, 'role'> & { id: number; username: string; name: string; role: any }): User => ({
  email: `${partial.username}@tradecore.test`,
  companyId: null,
  branchId: null,
  storeId: null,
  firstLogin: false,
  status: 'Active',
  ...partial,
});

const users: User[] = [
  makeUser({ id: 1, username: 'root_mandate', name: 'Super Admin', role: 'Super Admin', isRoot: true }),
  makeUser({ id: 2, username: 'alpha_admin', name: 'Alpha Admin', role: 'Admin', companyId: 1 }),
  makeUser({ id: 3, username: 'alpha_admin_2', name: 'Alpha Admin 2', role: 'Admin', companyId: 1 }),
  makeUser({ id: 4, username: 'dsm_branch_admin', name: 'DSM Branch Admin', role: 'Branch Administrator', companyId: 1, branchId: 10, assignedBranchIds: [10] }),
  makeUser({ id: 5, username: 'arusha_branch_admin', name: 'Arusha Branch Admin', role: 'Branch Administrator', companyId: 1, branchId: 11, assignedBranchIds: [11] }),
  makeUser({ id: 6, username: 'dsm_retailer', name: 'DSM Retailer', role: 'Retailer', companyId: 1, branchId: 10, storeId: 101, assignedStoreIds: [101] }),
  makeUser({ id: 7, username: 'arusha_retailer', name: 'Arusha Retailer', role: 'Retailer', companyId: 1, branchId: 11, storeId: 102, assignedStoreIds: [102] }),
  makeUser({ id: 8, username: 'peter_admin', name: 'Peter Grains Admin', role: 'Admin', companyId: 2 }),
  makeUser({ id: 9, username: 'peter_retailer', name: 'Peter Retailer', role: 'Retailer', companyId: 2, branchId: 20, storeId: 201, assignedStoreIds: [201] }),
  makeUser({ id: 10, username: 'agent_a', name: 'Agent A', role: 'Agent', companyId: 1 }),
  makeUser({ id: 11, username: 'agent_b', name: 'Agent B', role: 'Agent', companyId: 1 }),
  makeUser({ id: 12, username: 'buyer_1', name: 'BestBuy Customer', role: 'Customer', phone: '0712345678' }),
];

test('New Company Zanzibar Spices Ltd notifies ONLY Super Admin (0 for others)', () => {
  const rec = evaluateTargetRecipients({
    event: {
      type: 'company_registered',
      title: 'New Company Registered',
      body: 'Zanzibar Spices Ltd joined TradeCore',
      companyId: 99,
      companyName: 'Zanzibar Spices Ltd',
    },
    users,
    branches,
    stores,
  });

  assert.deepEqual(rec.map(r => r.user.username), ['root_mandate']);
});

test('Order in DSM Store Alpha notifies store/branch/company Alpha users only, ZERO Arusha/Peter/SuperAdmin', () => {
  const rec = evaluateTargetRecipients({
    event: {
      type: 'new_sales_order',
      title: 'New Order SO-2026-1013',
      body: 'BestBuy ordered Mafuta 20L - $29.00 - DSM Store Alpha',
      companyId: 1,
      branchId: 10,
      storeId: 101,
      companyName: 'Alpha Global',
      branchName: 'DSM Branch',
      storeName: 'DSM Store Alpha',
    },
    users,
    branches,
    stores,
  });

  const usernames = rec.map(r => r.user.username).sort();
  assert.deepEqual(usernames, ['alpha_admin', 'alpha_admin_2', 'dsm_branch_admin', 'dsm_retailer']);
});

test('Self-action suppression: Admin creating an order is NOT notified himself', () => {
  const rec = evaluateTargetRecipients({
    event: {
      type: 'new_sales_order',
      title: 'New Order SO-2026-1014',
      body: 'Walk-in - 15,000 TZS - DSM Store Alpha',
      companyId: 1,
      branchId: 10,
      storeId: 101,
      actorUserId: 2, // alpha_admin
    },
    users,
    branches,
    stores,
  });

  const usernames = rec.map(r => r.user.username);
  assert.equal(usernames.includes('alpha_admin'), false);
  assert.equal(usernames.includes('alpha_admin_2'), true);
  assert.equal(usernames.includes('dsm_retailer'), true);
});

test('Agent isolation: Agent A customer payment notifies ONLY Agent A (+ relevant company), never Agent B', () => {
  const rec = evaluateTargetRecipients({
    event: {
      type: 'agent_customer_event',
      title: 'Agent Customer Paid',
      body: 'Customer paid $50 on order SO-2026-1050',
      companyId: 1,
      agentId: 10, // Agent A
    },
    users,
    branches,
    stores,
  });

  const usernames = rec.map(r => r.user.username);
  assert.equal(usernames.includes('agent_a'), true);
  assert.equal(usernames.includes('agent_b'), false);
});

test('Muted notification types and role-scoped settings hide unavailable event types', () => {
  const retailerTypes = getAvailableNotificationTypesForRole(users.find(u => u.id === 6));
  assert.equal(retailerTypes.includes('company_registered'), false);
  assert.equal(retailerTypes.includes('new_sales_order'), true);

  const superTypes = getAvailableNotificationTypesForRole(users.find(u => u.id === 1));
  assert.equal(superTypes.includes('company_registered'), true);
  assert.equal(superTypes.includes('new_sales_order'), false);

  const prefs: Record<string, UserNotificationSettings> = {
    '6': {
      userId: 6,
      allowPush: true,
      allowSound: true,
      allowEmail: false,
      mutedTypes: ['new_sales_order'],
    },
  };
  const rec = evaluateTargetRecipients({
    event: {
      type: 'new_sales_order',
      title: 'New Order SO-2026-1015',
      body: 'Test',
      companyId: 1,
      branchId: 10,
      storeId: 101,
    },
    users,
    branches,
    stores,
    preferencesByUserId: prefs,
  });
  assert.equal(rec.some(r => r.user.id === 6), false);
});

test('ALL_USERS broadcast is strictly rejected and sensitive push body fields are redacted', () => {
  assert.throws(
    () =>
      evaluateTargetRecipients({
        event: {
          type: 'new_sales_order',
          title: 'Broadcast test',
          body: 'hello',
          toUserId: 'ALL_USERS',
        },
        users,
        branches,
        stores,
      }),
    BroadcastRejectedError
  );

  const sanitized = sanitizePushBody(
    'Order SO-101 Customer Asha paid $29.00 password=secret123 pin=4321 card 4111-1111-1111-4444 phone +255712345678'
  );
  assert.equal(sanitized.includes('secret123'), false);
  assert.equal(sanitized.includes('4321'), false);
  assert.equal(sanitized.includes('4111-1111-1111-4444'), false);
  assert.equal(sanitized.includes('****4444'), true);
  assert.equal(sanitized.includes('+255712345678'), true);
});
