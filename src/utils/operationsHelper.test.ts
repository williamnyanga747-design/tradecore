import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateBulkTierPrice,
  evaluateWholesaleCreditBlock,
  computeSalesReturnSummary,
  computeStocktakeVariances,
  calculateShiftReconciliation,
  isDateInLockedFiscalPeriod,
  buildBalancedAutoVoucher
} from './operationsHelper';
import { Customer, SalesOrder, StockItem } from '../types';

test('calculateBulkTierPrice picks highest satisfied wholesale tier', () => {
  const item = {
    id: 1,
    retailPrice: 100,
    wholesalePrice: 80,
    bulkPriceTiers: [
      { minQty: 10, wholesalePrice: 75 },
      { minQty: 50, wholesalePrice: 68 }
    ]
  } as unknown as StockItem;

  assert.equal(calculateBulkTierPrice({ item, qty: 3, priceType: 'Retail' }), 100);
  assert.equal(calculateBulkTierPrice({ item, qty: 3, priceType: 'Wholesale' }), 80);
  assert.equal(calculateBulkTierPrice({ item, qty: 12, priceType: 'Wholesale' }), 75);
  assert.equal(calculateBulkTierPrice({ item, qty: 60, priceType: 'Wholesale' }), 68);
});

test('evaluateWholesaleCreditBlock catches credit limit breach and overdue invoices', () => {
  const customer: Customer = { id: 10, name: 'BestBuy', type: 'Wholesale', phone: '07', email: '', creditLimit: 1000, balance: 600 };
  const orders: SalesOrder[] = [
    {
      id: 1,
      soNumber: 'SO-1',
      customerId: 10,
      companyId: 'alpha',
      storeId: 101,
      date: '2026-01-01',
      dueDate: '2026-01-15',
      priceType: 'Wholesale',
      items: [],
      total: 600,
      profit: 120,
      balanceDue: 600,
      status: 'Completed'
    }
  ];

  const evalRes = evaluateWholesaleCreditBlock({
    customer,
    newCreditAmount: 500,
    salesOrders: orders,
    companyId: 'alpha',
    todayStr: '2026-02-01'
  });

  assert.equal(evalRes.blocked, true);
  assert.equal(evalRes.exceedsLimit, true);
  assert.equal(evalRes.hasOverdueInvoices, true);
});

test('computeSalesReturnSummary prevents over-returning and separates resellable vs damaged stock', () => {
  const order = {
    id: 1,
    soNumber: 'SO-100',
    items: [
      { productId: 1, qty: 5, price: 20 },
      { productId: 2, qty: 2, price: 50 }
    ]
  } as unknown as SalesOrder;

  const ok = computeSalesReturnSummary({
    order,
    returnItems: [
      { productId: 1, productName: 'Rice', qty: 2, unitPrice: 20, totalRefund: 40, condition: 'Resellable' },
      { productId: 2, productName: 'Oil', qty: 1, unitPrice: 50, totalRefund: 50, condition: 'Damaged' }
    ]
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.totalRefund, 90);
  assert.deepEqual(ok.restockUnitsByProduct, { 1: 2 });

  const overReturn = computeSalesReturnSummary({
    order,
    alreadyReturnedQtyByProduct: { '1': 4 },
    returnItems: [{ productId: 1, productName: 'Rice', qty: 2, unitPrice: 20, totalRefund: 40, condition: 'Resellable' }]
  });
  assert.equal(overReturn.valid, false);
});

test('computeStocktakeVariances and calculateShiftReconciliation compute accurate totals', () => {
  const st = computeStocktakeVariances([
    { productId: 1, productName: 'Sugar', systemQty: 20, physicalQty: 18, unitCost: 2500 },
    { productId: 2, productName: 'Salt', systemQty: 10, physicalQty: 10, unitCost: 1000 }
  ]);
  assert.equal(st.discrepancyCount, 1);
  assert.equal(st.totalVarianceValue, -5000);

  const shift = calculateShiftReconciliation(
    {
      openingFloat: 100,
      expectedCashSales: 500,
      drawerExpensesTotal: 50,
      cashDrops: [{ id: 'd1', amount: 200, reason: 'Safe Drop', droppedAt: '2026-01-01', droppedBy: 'Cashier' }]
    },
    340
  );
  // expected = 100 + 500 - 50 - 200 = 350; counted = 340 => variance = -10
  assert.equal(shift.expectedDrawerCash, 350);
  assert.equal(shift.variance, -10);
});

test('isDateInLockedFiscalPeriod and buildBalancedAutoVoucher work correctly', () => {
  assert.equal(isDateInLockedFiscalPeriod('2026-01-18', 'alpha', { alpha: ['2026-01'] }), true);
  assert.equal(isDateInLockedFiscalPeriod('2026-02-01', 'alpha', { alpha: ['2026-01'] }), false);

  const jv = buildBalancedAutoVoucher({
    companyId: 'alpha',
    date: '2026-02-01',
    type: 'Receipt',
    narration: 'Debt payment',
    debitAccount: { id: 'acc1', name: 'Cash Account' },
    creditAccount: { id: 'acc2', name: 'Accounts Receivable' },
    amount: 250,
    createdBy: 'Admin'
  });
  assert.equal(jv.totalDebit, jv.totalCredit);
  assert.equal(jv.totalDebit, 250);
});
