import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeRole,
  getRoleDisplayLabel,
  getAllowedStoresForUser,
  isUserStoreLocked,
  canViewCostAndProfit,
  canManageStockItems,
  canApproveExpenses,
  canManageSellerWallet,
  canBypassCreditLimit,
  canProcessReturnsWithoutPin,
  getMaxDiscountPercentWithoutPin,
  resolveEffectiveAllowedPages
} from './rbacHelper';
import { Branch, Settings, Store, User } from '../types';

const branches: Branch[] = [
  { id: 10, companyId: 1, name: 'Alpha HQ', location: 'DSM', manager: 'M1', isDeleted: false },
  { id: 20, companyId: 1, name: 'Alpha North', location: 'Arusha', manager: 'M2', isDeleted: false },
  { id: 30, companyId: 2, name: 'Beta HQ', location: 'Mwanza', manager: 'M3', isDeleted: false }
];

const stores: Store[] = [
  { id: 101, branchId: 10, companyId: 1, name: 'Store A1', address: 'A1', phone: '111' },
  { id: 102, branchId: 10, companyId: 1, name: 'Store A2', address: 'A2', phone: '222' },
  { id: 201, branchId: 20, companyId: 1, name: 'Store N1', address: 'N1', phone: '333' },
  { id: 301, branchId: 30, companyId: 2, name: 'Store B1', address: 'B1', phone: '444' }
];

test('normalizeRole and display labels cover all 6 roles accurately', () => {
  assert.equal(normalizeRole({ username: 'root_mandate', role: 'Admin', isRoot: false }), 'Super Admin');
  assert.equal(normalizeRole({ username: 'u1', role: 'Store Admin' }), 'Store Admin');
  assert.equal(normalizeRole('Store Manager'), 'Store Admin');
  assert.equal(normalizeRole('Branch Manager'), 'Branch Administrator');
  assert.equal(normalizeRole({ username: 'u2', role: 'Wholesaler' }), 'Wholesaler');
  assert.equal(normalizeRole('Cashier'), 'Retailer');
  assert.equal(getRoleDisplayLabel('Store Admin'), 'Store Manager (Store Admin)');
});

test('Wholesaler and Retailer are strictly locked to assigned stores and cannot switch across branches', () => {
  const wholesaler: Partial<User> = {
    id: 5,
    role: 'Wholesaler',
    companyId: 1,
    assignedStoreIds: [101],
    branchId: 10
  };
  const allowedW = getAllowedStoresForUser({ user: wholesaler, stores, branches, activeCompanyId: 1 });
  assert.deepEqual(allowedW.map(s => s.id), [101]);
  assert.equal(isUserStoreLocked(wholesaler), true);

  const branchAdmin: Partial<User> = {
    id: 6,
    role: 'Branch Administrator',
    companyId: 1,
    assignedBranchIds: [10]
  };
  const allowedBA = getAllowedStoresForUser({ user: branchAdmin, stores, branches, activeCompanyId: 1 });
  assert.deepEqual(allowedBA.map(s => s.id), [101, 102]);
  assert.equal(isUserStoreLocked(branchAdmin), false);
});

test('Cost & Profit visibility and sensitive action permissions follow least privilege', () => {
  const retailer: Partial<User> = { role: 'Retailer' };
  const wholesaler: Partial<User> = { role: 'Wholesaler' };
  const storeMgr: Partial<User> = { role: 'Store Admin' };
  const admin: Partial<User> = { role: 'Admin' };

  assert.equal(canViewCostAndProfit(retailer), false);
  assert.equal(canViewCostAndProfit(wholesaler), false);
  assert.equal(canViewCostAndProfit(storeMgr), true);

  assert.equal(canManageStockItems(retailer), false);
  assert.equal(canManageStockItems(wholesaler), false);
  assert.equal(canManageStockItems(storeMgr), true);

  assert.equal(canApproveExpenses(retailer), false);
  assert.equal(canApproveExpenses(wholesaler), false);
  assert.equal(canApproveExpenses(storeMgr), true);

  assert.equal(canManageSellerWallet(retailer), false);
  assert.equal(canManageSellerWallet(storeMgr), false);
  assert.equal(canManageSellerWallet(admin), true);

  assert.equal(canBypassCreditLimit(wholesaler), false);
  assert.equal(canBypassCreditLimit(storeMgr), false);
  assert.equal(canBypassCreditLimit(admin), true);

  assert.equal(canProcessReturnsWithoutPin(retailer), false);
  assert.equal(canProcessReturnsWithoutPin(storeMgr), true);

  assert.equal(getMaxDiscountPercentWithoutPin(retailer), 5);
  assert.equal(getMaxDiscountPercentWithoutPin(wholesaler), 10);
  assert.equal(getMaxDiscountPercentWithoutPin(storeMgr), 15);
  assert.equal(getMaxDiscountPercentWithoutPin(admin), 100);
});

test('resolveEffectiveAllowedPages fails closed on custom allowedPages and respects company feature flags', () => {
  const allFull = ['dashboard', 'pos', 'quotations', 'sales-returns', 'stocktake', 'accounting', 'tally', 'ai-copilot', 'report-tax-vat', 'seller-wallet', 'profile'];
  const rolePerms = {
    Admin: allFull,
    Retailer: ['dashboard', 'pos', 'sales-order', 'customers', 'profile']
  };

  // Explicit restricted list must fail closed
  const restrictedUser: Partial<User> = {
    role: 'Retailer',
    companyId: 1,
    allowedPages: ['pos']
  };
  const restrictedPages = resolveEffectiveAllowedPages({
    user: restrictedUser,
    rolePermissions: rolePerms,
    allFullAccessPages: allFull,
    companyId: 1
  });
  assert.deepEqual(restrictedPages.sort(), ['pos', 'profile'].sort());

  // Company feature flags disable accounting & quotations even for Admin
  const settings = {
    companyFeatureFlags: {
      1: ['accounting', 'quotations']
    }
  } as unknown as Settings;

  const companyAdmin: Partial<User> = { role: 'Admin', companyId: 1 };
  const adminPages = resolveEffectiveAllowedPages({
    user: companyAdmin,
    rolePermissions: rolePerms,
    allFullAccessPages: allFull,
    settings,
    companyId: 1
  });
  assert.equal(adminPages.includes('quotations'), false);
  assert.equal(adminPages.includes('accounting'), false);
  assert.equal(adminPages.includes('tally'), false);
  assert.equal(adminPages.includes('pos'), true);
});
