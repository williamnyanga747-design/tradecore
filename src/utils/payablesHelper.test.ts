import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSupplierPayableSummary, allocateSupplierPayment } from './payablesHelper';
import { Branch, PurchaseOrder, Store, Supplier } from '../types';

const supplier: Supplier = { id: 1, name: 'Azam Flour Mills', contact: 'John', phone: '0711000111', companyId: 1 };
const branches: Branch[] = [{ id: 10, companyId: 1, name: 'HQ', location: 'DSM', manager: 'M', isDeleted: false }];
const stores: Store[] = [{ id: 101, branchId: 10, companyId: 1, name: 'DSM Store', address: 'DSM', phone: '0711' }];

const pos: PurchaseOrder[] = [
  {
    id: 1,
    poNumber: 'PO-001',
    supplierId: 1,
    companyId: 'alpha',
    storeId: 101,
    date: '2026-01-01',
    dueDate: '2026-01-15',
    items: [{ productId: 50, qty: 10, cost: 100 }],
    total: 1000,
    amountPaid: 400,
    balanceDue: 600,
    paymentStatus: 'Partially Paid',
    paymentTerms: 'Partial Deposit',
    status: 'Received'
  },
  {
    id: 2,
    poNumber: 'PO-002',
    supplierId: 1,
    companyId: 'alpha',
    storeId: 101,
    date: '2026-02-01',
    dueDate: '2026-12-31',
    items: [{ productId: 50, qty: 5, cost: 100 }],
    total: 500,
    amountPaid: 0,
    balanceDue: 500,
    paymentStatus: 'Credit',
    paymentTerms: 'Credit / On Account',
    status: 'Received'
  },
  {
    id: 3,
    poNumber: 'PO-BETA',
    supplierId: 1,
    companyId: 'beta',
    storeId: 999,
    date: '2026-01-10',
    dueDate: '2026-01-15',
    items: [{ productId: 50, qty: 9, cost: 100 }],
    total: 900,
    amountPaid: 0,
    balanceDue: 900,
    paymentStatus: 'Credit',
    paymentTerms: 'Credit / On Account',
    status: 'Received'
  }
];

test('buildSupplierPayableSummary enforces tenant isolation and aggregates PO payables accurately', () => {
  const summary = buildSupplierPayableSummary({
    supplier,
    purchaseOrders: pos,
    stores,
    branches,
    productNameResolver: id => `Product ${id}`,
    companyIdFilter: 'alpha',
    todayStr: '2026-03-01'
  });

  assert.equal(summary.totalPayable, 1500);
  assert.equal(summary.paidSoFar, 400);
  assert.equal(summary.remainingBalance, 1100);
  assert.equal(summary.overdue, true);
  assert.equal(summary.unpaidPOs.length, 2);
});

test('allocateSupplierPayment settles oldest PO first (FIFO) and updates statuses cleanly', () => {
  const summary = buildSupplierPayableSummary({
    supplier,
    purchaseOrders: pos,
    stores,
    branches,
    productNameResolver: id => `Product ${id}`,
    companyIdFilter: 'alpha',
    todayStr: '2026-03-01'
  });

  const alloc = allocateSupplierPayment({
    mode: 'fifo',
    amount: 800,
    unpaidPOs: summary.unpaidPOs,
    method: 'Bank',
    reference: 'CRDB-99881',
    paymentDate: '2026-03-01',
    paidBy: 'Alpha Admin',
    companyId: 'alpha',
    supplierId: 1
  });

  assert.equal(alloc.appliedTotal, 800);
  assert.equal(alloc.newRemainingBalance, 300);
  assert.equal(alloc.createdPayments.length, 2);
  assert.equal(alloc.updatedPOsMap.get('1')?.paymentStatus, 'Paid');
  assert.equal(alloc.updatedPOsMap.get('1')?.balanceDue, 0);
  assert.equal(alloc.updatedPOsMap.get('2')?.paymentStatus, 'Partially Paid');
  assert.equal(alloc.updatedPOsMap.get('2')?.amountPaid, 200);
  assert.equal(alloc.updatedPOsMap.get('2')?.balanceDue, 300);

  assert.throws(() => {
    allocateSupplierPayment({
      mode: 'fifo',
      amount: 5000,
      unpaidPOs: summary.unpaidPOs,
      method: 'Cash',
      reference: '',
      paymentDate: '2026-03-01',
      paidBy: 'Alpha Admin',
      companyId: 'alpha',
      supplierId: 1
    });
  }, /exceeds remaining payable balance/);
});
