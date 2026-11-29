import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyApprovedExpansionToEntities,
  calculateExpansionPrice,
  FREE_BRANCHES_PER_COMPANY,
  FREE_STORES_PER_BRANCH,
  getBranchStoreQuota,
  getCompanyBranchQuota,
  validateBranchCreationQuota,
  validateStoreCreationQuota,
} from './quotaHelper';
import type { Branch, Company, Currency, ExpansionPaymentRequest, Settings, Store } from '../types';

const currencies: Currency[] = [
  { id: 1, code: 'TZS', symbol: 'TZS', name: 'Tanzanian Shilling', exchangeRate: 1, isActive: true },
  { id: 2, code: 'USD', symbol: '$', name: 'US Dollar', exchangeRate: 2500, isActive: true },
];

const mkBranch = (id: number, companyId: number, isDeleted = false): Branch => ({
  id,
  companyId,
  name: `Branch ${id}`,
  isDeleted,
});

const mkStore = (id: number, branchId: number, companyId: number, isDeleted = false): Store => ({
  id,
  branchId,
  companyId,
  name: `Store ${id}`,
  phone: '+255700000000',
  isDeleted,
});

test('Company gets 5 free branches and blocks 6th until paid', () => {
  const company: Company = { id: 1, name: 'Alpha', currency: 'TZS', exchangeRate: 1 };
  const branches5 = [1, 2, 3, 4, 5].map(i => mkBranch(i, 1));

  const q4 = getCompanyBranchQuota({ company, branches: branches5.slice(0, 4) });
  assert.equal(q4.limit, FREE_BRANCHES_PER_COMPANY);
  assert.equal(q4.remaining, 1);
  assert.equal(q4.isLimitReached, false);

  const q5 = getCompanyBranchQuota({ company, branches: branches5 });
  assert.equal(q5.used, 5);
  assert.equal(q5.remaining, 0);
  assert.equal(q5.isLimitReached, true);

  const checkBlocked = validateBranchCreationQuota({
    isNewBranch: true,
    company,
    companyId: 1,
    branches: branches5,
  });
  assert.equal(checkBlocked.allowed, false);
  assert.match(checkBlocked.reason || '', /20,000 TZS/);
});

test('Branch gets 3 free stores independently; Branch A payment does not affect Branch B', () => {
  const company: Company = { id: 1, name: 'Alpha', currency: 'TZS', exchangeRate: 1 };
  const branchA = mkBranch(10, 1);
  const branchB = mkBranch(11, 1);
  const stores = [
    mkStore(1, 10, 1),
    mkStore(2, 10, 1),
    mkStore(3, 10, 1),
    mkStore(4, 11, 1),
  ];

  // Branch A has 3/3 -> blocked
  const checkA = validateStoreCreationQuota({
    isNewStore: true,
    branch: branchA,
    company,
    stores,
  });
  assert.equal(checkA.allowed, false);
  assert.equal(checkA.quota.limit, FREE_STORES_PER_BRANCH);

  // Branch B has 1/3 -> still free
  const checkB = validateStoreCreationQuota({
    isNewStore: true,
    branch: branchB,
    company,
    stores,
  });
  assert.equal(checkB.allowed, true);
  assert.equal(checkB.quota.remaining, 2);

  // Approve 10,000 TZS payment for Branch A
  const req: ExpansionPaymentRequest = {
    id: 'EXP-1',
    type: 'extra_store',
    companyId: 1,
    companyName: 'Alpha',
    branchId: 10,
    branchName: 'Branch 10',
    amount: 10000,
    amountTzs: 10000,
    currencyCode: 'TZS',
    exchangeRateUsed: 1,
    paymentMethod: 'M-Pesa',
    transactionId: 'MPESA123',
    status: 'Pending',
    requestedById: 1,
    requestedByName: 'Admin',
    requestedByRole: 'Admin',
    paidByName: 'Admin',
    requestedAt: new Date().toISOString(),
    oldLimit: 3,
    newLimit: 4,
  };
  const applied = applyApprovedExpansionToEntities({
    request: req,
    companies: [company],
    branches: [branchA, branchB],
    stores,
  });
  assert.equal(applied.oldLimit, 3);
  assert.equal(applied.newLimit, 4);

  const afterA = getBranchStoreQuota({
    branch: applied.branches[0],
    company: applied.companies[0],
    stores,
  });
  const afterB = getBranchStoreQuota({
    branch: applied.branches[1],
    company: applied.companies[0],
    stores,
  });
  assert.equal(afterA.limit, 4);
  assert.equal(afterA.remaining, 1);
  assert.equal(afterB.limit, 3);
});

test('Approved extra branch unlocks 6th branch and new branch automatically gets 3 free stores', () => {
  const company: Company = { id: 1, name: 'Alpha', currency: 'TZS', exchangeRate: 1 };
  const branches5 = [1, 2, 3, 4, 5].map(i => mkBranch(i, 1));
  const req: ExpansionPaymentRequest = {
    id: 'EXP-2',
    type: 'extra_branch',
    companyId: 1,
    companyName: 'Alpha',
    amount: 20000,
    amountTzs: 20000,
    currencyCode: 'TZS',
    exchangeRateUsed: 1,
    paymentMethod: 'Bank Transfer',
    transactionId: 'BANK999',
    status: 'Pending',
    requestedById: 1,
    requestedByName: 'Admin',
    requestedByRole: 'Admin',
    paidByName: 'Admin',
    requestedAt: new Date().toISOString(),
    oldLimit: 5,
    newLimit: 6,
  };
  const applied = applyApprovedExpansionToEntities({
    request: req,
    companies: [company],
    branches: branches5,
    stores: [],
  });
  const check6 = validateBranchCreationQuota({
    isNewBranch: true,
    company: applied.companies[0],
    companyId: 1,
    branches: branches5,
  });
  assert.equal(check6.allowed, true);
  assert.equal(check6.quota.limit, 6);

  const branch6 = mkBranch(6, 1);
  const storeQuotaB6 = getBranchStoreQuota({
    branch: branch6,
    company: applied.companies[0],
    stores: [],
  });
  assert.equal(storeQuotaB6.limit, 3);
  assert.equal(storeQuotaB6.remaining, 3);
});

test('Company isolation, grandfathered companies, and USD currency pricing', () => {
  const companyA: Company = { id: 1, name: 'Alpha', currency: 'USD', exchangeRate: 2500, extraBranchSlots: 2 };
  const companyB: Company = { id: 2, name: 'Beta', currency: 'USD', exchangeRate: 2500 };

  const qA = getCompanyBranchQuota({ company: companyA, branches: [] });
  const qB = getCompanyBranchQuota({ company: companyB, branches: [] });
  assert.equal(qA.limit, 7);
  assert.equal(qB.limit, 5);

  const usdBranchQuote = calculateExpansionPrice({
    type: 'extra_branch',
    company: companyB,
    currencies,
  });
  assert.equal(usdBranchQuote.currencyCode, 'USD');
  assert.equal(usdBranchQuote.amount, 8);
  assert.equal(usdBranchQuote.formatted, '$ 8');

  // Grandfathered company with 7 existing branches keeps them, requires pay for 8th, unlocks 8th upon approval
  const gfCompany: Company = { id: 3, name: 'Legacy', currency: 'TZS', exchangeRate: 1 };
  const gfBranches = [1, 2, 3, 4, 5, 6, 7].map(i => mkBranch(i, 3));
  const checkGf = validateBranchCreationQuota({
    isNewBranch: true,
    company: gfCompany,
    companyId: 3,
    branches: gfBranches,
  });
  assert.equal(checkGf.allowed, false);
  assert.equal(checkGf.quota.isGrandfathered, true);

  const gfApplied = applyApprovedExpansionToEntities({
    request: {
      id: 'EXP-GF',
      type: 'extra_branch',
      companyId: 3,
      companyName: 'Legacy',
      amount: 20000,
      amountTzs: 20000,
      currencyCode: 'TZS',
      exchangeRateUsed: 1,
      paymentMethod: 'M-Pesa',
      transactionId: 'GF1',
      status: 'Pending',
      requestedById: 1,
      requestedByName: 'Admin',
      requestedByRole: 'Admin',
      paidByName: 'Admin',
      requestedAt: new Date().toISOString(),
      oldLimit: 7,
      newLimit: 8,
    },
    companies: [gfCompany],
    branches: gfBranches,
    stores: [],
  });
  assert.equal(gfApplied.newLimit, 8);
  const checkGfAfter = validateBranchCreationQuota({
    isNewBranch: true,
    company: gfApplied.companies[0],
    companyId: 3,
    branches: gfBranches,
  });
  assert.equal(checkGfAfter.allowed, true);
});
