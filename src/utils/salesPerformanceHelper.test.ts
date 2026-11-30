import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSalesComparisonRows,
  canUserSeeSalesComparison,
  computeCashBasisSalesMetrics,
  computeWalletBreakdownBySource,
  filterSavedComparisonsForUser,
  reconcileWalletCreditIdempotent
} from './salesPerformanceHelper';
import { Branch, OrderPayment, SalesOrder, SavedSalesComparison, SellerWallet, Store, User, WalletTransaction } from '../types';

const branches: Branch[] = [
  { id: 1, companyId: 1, name: 'DSM HQ Main Branch' },
  { id: 2, companyId: 1, name: 'DSM Northern Hub' },
  { id: 3, companyId: 2, name: 'Beta Arusha Depot' }
];

const stores: Store[] = [
  { id: 1, branchId: 1, companyId: 1, name: 'DSM Store Alpha' },
  { id: 2, branchId: 2, companyId: 1, name: 'DSM Store Beta' },
  { id: 3, branchId: 3, companyId: 2, name: 'Arusha Warehouse' }
];

test('Cash-basis math handles partial sale ($100 billed, $50 paid, $50 outstanding, full COGS)', () => {
  const orders: SalesOrder[] = [
    {
      id: 101,
      soNumber: 'SO-2026-0101',
      customerId: 1,
      storeId: 1,
      branchId: 1,
      companyId: 1,
      date: '2026-11-30',
      priceType: 'Retail',
      items: [{ productId: 1, qty: 2, price: 50, cost: 35 }],
      total: 100,
      amountPaid: 50,
      balanceDue: 50,
      profit: 30,
      status: 'Completed',
      paymentMethod: 'Cash',
      paymentStatus: 'Partially Paid'
    }
  ];

  const metrics = computeCashBasisSalesMetrics({
    salesOrders: orders,
    orderPayments: [],
    stores,
    branches,
    startDate: '2026-11-30',
    endDate: '2026-11-30',
    companyId: 1
  });

  assert.equal(metrics.revenue, 50);
  assert.equal(metrics.cogs, 70);
  assert.equal(metrics.profit, -20);
  assert.equal(metrics.outstanding, 50);
  assert.equal(metrics.billedTotal, 100);
  assert.equal(metrics.ordersCount, 1);
});

test('TEST 1: POS $36,185 + debt $2,440 = $38,625 Revenue, COGS $31,438, Profit $7,187, Outstanding $2,320, Billed $40,945', () => {
  const orders: SalesOrder[] = [
    {
      id: 201,
      soNumber: 'SO-2026-0201',
      customerId: 1,
      storeId: 1,
      branchId: 1,
      companyId: 1,
      date: '2026-11-30',
      priceType: 'Wholesale',
      items: [{ productId: 1, qty: 1, price: 38505, cost: 31438 }],
      total: 38505,
      amountPaid: 36185,
      balanceDue: 2320,
      profit: 7067,
      status: 'Completed',
      paymentMethod: 'Mobile Money',
      paymentStatus: 'Partially Paid'
    }
  ];
  const payments: OrderPayment[] = [
    {
      id: 'pay_init_1',
      orderId: 201,
      soNumber: 'SO-2026-0201',
      customerId: 1,
      companyId: 1,
      branchId: 1,
      storeId: 1,
      amount: 36185,
      method: 'M-Pesa',
      paymentType: 'initial',
      paymentDate: '2026-11-30',
      createdAt: '2026-11-30T09:00:00Z'
    },
    {
      id: 'pay_debt_1',
      orderId: '__opening__',
      soNumber: 'OPENING-BAL',
      customerId: 2,
      companyId: 1,
      branchId: 1,
      storeId: 1,
      amount: 2440,
      method: 'Cash',
      paymentType: 'repayment',
      paymentDate: '2026-11-30',
      receiptNumber: 'DRCP-2440',
      createdAt: '2026-11-30T10:00:00Z'
    }
  ];

  const metrics = computeCashBasisSalesMetrics({
    salesOrders: orders,
    orderPayments: payments,
    stores,
    branches,
    startDate: '2026-11-30',
    endDate: '2026-11-30',
    companyId: 1
  });

  assert.equal(metrics.posCashCollected, 36185);
  assert.equal(metrics.debtRepaymentsCollected, 2440);
  assert.equal(metrics.revenue, 38625);
  assert.equal(metrics.cogs, 31438);
  assert.equal(metrics.profit, 7187);
  assert.equal(metrics.outstanding, 2320);
  assert.equal(metrics.billedTotal, 40945);

  // Wallet reconciliation matches exact $38,625 with zero double-counting
  let wallets: SellerWallet[] = [];
  let txns: WalletTransaction[] = [];

  const r1 = reconcileWalletCreditIdempotent({
    wallets,
    walletTransactions: txns,
    companyId: 1,
    amount: 36185,
    description: 'POS Digital SO-2026-0201',
    sourceCategory: 'pos_digital',
    idempotencyKey: 'pos_digital:201',
    orderId: 201
  });
  wallets = r1.wallets;
  txns = r1.walletTransactions;

  // Replay same key must be ignored
  const r1Dup = reconcileWalletCreditIdempotent({
    wallets,
    walletTransactions: txns,
    companyId: 1,
    amount: 36185,
    description: 'POS Digital SO-2026-0201',
    sourceCategory: 'pos_digital',
    idempotencyKey: 'pos_digital:201',
    orderId: 201
  });
  assert.equal(r1Dup.applied, false);

  const r2 = reconcileWalletCreditIdempotent({
    wallets,
    walletTransactions: txns,
    companyId: 1,
    amount: 2440,
    description: 'Debt Repayment DRCP-2440',
    sourceCategory: 'debt_repayment',
    idempotencyKey: 'debt_repay:DRCP-2440'
  });
  wallets = r2.wallets;
  txns = r2.walletTransactions;

  const breakdown = computeWalletBreakdownBySource(txns, 1);
  assert.equal(breakdown.posDigital, 36185);
  assert.equal(breakdown.debtRepayment, 2440);
  assert.equal(breakdown.totalCredits, 38625);
  assert.equal(wallets[0].balance, 38625);
});

test('TEST 2 & 4: Comparison hidden for single-store roles and Company B never sees Company A sales', () => {
  const retailer: User = {
    id: 2, username: 'retailer', role: 'Retailer', name: 'Sarah', email: 'r@t.com',
    companyId: 1, branchId: 1, storeId: 1, firstLogin: false, status: 'Active'
  };
  const companyAdmin: User = {
    id: 1, username: 'admin', role: 'Admin', name: 'Admin', email: 'a@t.com',
    companyId: 1, branchId: null, storeId: null, firstLogin: false, status: 'Active'
  };
  const branchAdmin: User = {
    id: 6, username: 'badmin', role: 'Branch Administrator', name: 'Branch', email: 'b@t.com',
    companyId: 1, branchId: 1, storeId: null, firstLogin: false, status: 'Active'
  };

  assert.equal(canUserSeeSalesComparison(retailer), false);
  assert.equal(canUserSeeSalesComparison({ ...retailer, role: 'Wholesaler' }), false);
  assert.equal(canUserSeeSalesComparison({ ...retailer, role: 'Store Admin' }), false);
  assert.equal(canUserSeeSalesComparison({ ...retailer, role: 'Agent' }), false);
  assert.equal(canUserSeeSalesComparison(companyAdmin), true);
  assert.equal(canUserSeeSalesComparison(branchAdmin), true);

  const orders: SalesOrder[] = [
    {
      id: 1, soNumber: 'SO-A', customerId: 1, storeId: 1, branchId: 1, companyId: 1,
      date: '2026-11-30', priceType: 'Retail', items: [{ productId: 1, qty: 1, price: 500, cost: 300 }],
      total: 500, amountPaid: 500, balanceDue: 0, profit: 200, status: 'Completed'
    },
    {
      id: 2, soNumber: 'SO-B', customerId: 2, storeId: 3, branchId: 3, companyId: 2,
      date: '2026-11-30', priceType: 'Retail', items: [{ productId: 2, qty: 1, price: 900, cost: 600 }],
      total: 900, amountPaid: 900, balanceDue: 0, profit: 300, status: 'Completed'
    }
  ];

  const coAMetrics = computeCashBasisSalesMetrics({ salesOrders: orders, stores, branches, companyId: 1 });
  const coBMetrics = computeCashBasisSalesMetrics({ salesOrders: orders, stores, branches, companyId: 2 });
  assert.equal(coAMetrics.revenue, 500);
  assert.equal(coBMetrics.revenue, 900);

  const branchRows = buildSalesComparisonRows({
    mode: 'branch_vs_branch',
    salesOrders: orders,
    stores,
    branches,
    companyId: 1
  });
  assert.equal(branchRows.length, 2);
  assert.equal(branchRows[0].metrics.revenue, 500);
  assert.equal(branchRows[1].metrics.revenue, 0);
});

test('TEST 3: Saved comparisons stay scoped per user and company', () => {
  const saved: SavedSalesComparison[] = [
    { id: 'c1', name: 'Nov Review', userId: 1, companyId: 1, mode: 'month_vs_last_month', createdAt: '2026-11-30T08:00:00Z' },
    { id: 'c2', name: 'Other User', userId: 2, companyId: 1, mode: 'today_vs_yesterday', createdAt: '2026-11-30T09:00:00Z' },
    { id: 'c3', name: 'Other Co', userId: 1, companyId: 2, mode: 'branch_vs_branch', createdAt: '2026-11-30T10:00:00Z' }
  ];
  const mine = filterSavedComparisonsForUser(saved, 1, 1);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].id, 'c1');
});
