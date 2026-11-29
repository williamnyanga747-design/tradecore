import {
  AccountingAccount,
  Customer,
  CustomerReceivable,
  JournalVoucher,
  PosShift,
  SalesOrder,
  SalesReturnItem,
  StockItem,
  StocktakeItemCount
} from '../types';
import { round2 } from './receivablesHelper';
import { sameId } from './idUtils';

/**
 * Resolves bulk quantity break wholesale pricing for a product.
 * Picks the highest minQty tier satisfied by `qty`.
 */
export function calculateBulkTierPrice(params: {
  item: StockItem;
  qty: number;
  priceType: 'Retail' | 'Wholesale' | 'Preferred';
  unitType?: 'main' | 'sub';
  storeId?: number | string | null;
}): number {
  const { item, qty, priceType, unitType = 'main', storeId } = params;
  const sp = storeId != null && item.storePrices ? (item.storePrices as any)[storeId] : undefined;

  if (unitType === 'sub' && item.useSubUnitPricing) {
    const baseSub =
      priceType === 'Wholesale'
        ? (sp?.subUnitWholesalePrice ?? item.subUnitWholesalePrice ?? ((sp?.wholesalePrice ?? item.wholesalePrice) / (item.subUnitConversion || 1)))
        : priceType === 'Preferred'
          ? (sp?.subUnitPartnerPrice ?? item.subUnitPartnerPrice ?? sp?.subUnitRetailPrice ?? item.subUnitRetailPrice ?? 0)
          : (sp?.subUnitRetailPrice ?? item.subUnitRetailPrice ?? ((sp?.retailPrice ?? item.retailPrice) / (item.subUnitConversion || 1)));
    if (priceType === 'Wholesale' && Array.isArray(item.bulkPriceTiers) && item.bulkPriceTiers.length > 0) {
      const matched = [...item.bulkPriceTiers]
        .filter(t => qty >= Number(t.minQty || 0))
        .sort((a, b) => Number(b.minQty) - Number(a.minQty))[0];
      if (matched && typeof matched.subUnitWholesalePrice === 'number' && matched.subUnitWholesalePrice > 0) {
        return matched.subUnitWholesalePrice;
      }
    }
    return baseSub;
  }

  if (priceType === 'Wholesale') {
    const baseWholesale = sp?.wholesalePrice ?? item.wholesalePrice;
    if (Array.isArray(item.bulkPriceTiers) && item.bulkPriceTiers.length > 0) {
      const matched = [...item.bulkPriceTiers]
        .filter(t => qty >= Number(t.minQty || 0))
        .sort((a, b) => Number(b.minQty) - Number(a.minQty))[0];
      if (matched && Number(matched.wholesalePrice) > 0) {
        return Number(matched.wholesalePrice);
      }
    }
    return baseWholesale;
  }

  if (priceType === 'Preferred') {
    return sp?.partnerPrice ?? item.partnerPrice ?? sp?.retailPrice ?? item.retailPrice;
  }

  return sp?.retailPrice ?? item.retailPrice;
}

export interface CreditBlockEvaluation {
  blocked: boolean;
  reason?: string;
  creditLimit: number;
  currentDebt: number;
  overdueAmount: number;
  projectedDebt: number;
  exceedsLimit: boolean;
  hasOverdueInvoices: boolean;
}

/**
 * Evaluates hard B2B / Wholesale credit limit and overdue invoice blocking before checkout.
 */
export function evaluateWholesaleCreditBlock(params: {
  customer: Customer | undefined;
  newCreditAmount: number;
  salesOrders: SalesOrder[];
  customerReceivables?: CustomerReceivable[];
  companyId?: string | number | null;
  todayStr?: string;
}): CreditBlockEvaluation {
  const {
    customer,
    newCreditAmount,
    salesOrders,
    customerReceivables = [],
    companyId,
    todayStr = new Date().toISOString().split('T')[0]
  } = params;

  const creditAdded = round2(Math.max(0, newCreditAmount));
  if (!customer || creditAdded <= 0.005) {
    return {
      blocked: false,
      creditLimit: customer?.creditLimit || 0,
      currentDebt: customer?.balance || 0,
      overdueAmount: 0,
      projectedDebt: customer?.balance || 0,
      exceedsLimit: false,
      hasOverdueInvoices: false
    };
  }

  const custOrders = (salesOrders || []).filter(so => {
    if (!so || so.isDeleted || so.status === 'Voided') return false;
    if (!sameId(so.customerId, customer.id)) return false;
    if (companyId != null && so.companyId != null && !sameId(so.companyId, companyId)) return false;
    return true;
  });

  const orderDebt = round2(
    custOrders.reduce((sum, so) => {
      const total = Number(so.total) || 0;
      const bal = typeof so.balanceDue === 'number'
        ? so.balanceDue
        : (so.paymentStatus === 'Credit' ? total : (so.paymentStatus === 'Partially Paid' || so.paymentStatus === 'Partial' ? Math.max(0, total - (so.amountPaid || 0)) : 0));
      return sum + Math.max(0, bal);
    }, 0)
  );

  const overdueAmount = round2(
    custOrders.reduce((sum, so) => {
      const bal = typeof so.balanceDue === 'number' ? so.balanceDue : 0;
      if (bal > 0.005 && so.dueDate && so.dueDate < todayStr) {
        return sum + bal;
      }
      return sum;
    }, 0)
  );

  const rec = customerReceivables.find(
    r => sameId(r.customerId, customer.id) && (companyId == null || sameId(r.companyId, companyId))
  );
  const currentDebt = round2(Math.max(Number(customer.balance) || 0, orderDebt, Number(rec?.remainingBalance) || 0));
  const creditLimit = round2(Math.max(0, Number(customer.creditLimit) || 0));
  const projectedDebt = round2(currentDebt + creditAdded);

  const exceedsLimit = creditLimit > 0 ? projectedDebt > creditLimit + 0.005 : false;
  const hasOverdueInvoices = overdueAmount > 0.005 || Boolean(rec?.overdue || rec?.isOverdue);

  const blocked = exceedsLimit || hasOverdueInvoices;
  let reason: string | undefined;
  if (exceedsLimit && hasOverdueInvoices) {
    reason = `Credit limit (${creditLimit.toFixed(2)}) exceeded (projected ${projectedDebt.toFixed(2)}) AND customer has overdue invoices (${overdueAmount.toFixed(2)}).`;
  } else if (exceedsLimit) {
    reason = `Projected balance (${projectedDebt.toFixed(2)}) exceeds customer credit limit (${creditLimit.toFixed(2)}).`;
  } else if (hasOverdueInvoices) {
    reason = `Customer has overdue unpaid balance (${overdueAmount.toFixed(2)}) past due date.`;
  }

  return {
    blocked,
    reason,
    creditLimit,
    currentDebt,
    overdueAmount,
    projectedDebt,
    exceedsLimit,
    hasOverdueInvoices
  };
}

/**
 * Validates and summarizes Sales Return items against the original SalesOrder.
 */
export function computeSalesReturnSummary(params: {
  order: SalesOrder;
  returnItems: SalesReturnItem[];
  alreadyReturnedQtyByProduct?: Record<string, number>;
}): { valid: boolean; error?: string; totalRefund: number; restockUnitsByProduct: Record<number, number> } {
  const { order, returnItems, alreadyReturnedQtyByProduct = {} } = params;
  if (!returnItems || returnItems.length === 0) {
    return { valid: false, error: 'Select at least one item to return.', totalRefund: 0, restockUnitsByProduct: {} };
  }

  let totalRefund = 0;
  const restockUnitsByProduct: Record<number, number> = {};

  for (const ret of returnItems) {
    if (ret.qty <= 0) continue;
    const orig = (order.items || []).find(i => sameId(i.productId, ret.productId));
    if (!orig) {
      return { valid: false, error: `Product #${ret.productId} is not in order ${order.soNumber}.`, totalRefund: 0, restockUnitsByProduct: {} };
    }
    const prevReturned = Number(alreadyReturnedQtyByProduct[String(ret.productId)] || 0);
    const maxReturnable = Math.max(0, orig.qty - prevReturned);
    if (ret.qty > maxReturnable + 0.0001) {
      return {
        valid: false,
        error: `Return qty (${ret.qty}) exceeds remaining returnable qty (${maxReturnable}) for ${ret.productName || orig.productId}.`,
        totalRefund: 0,
        restockUnitsByProduct: {}
      };
    }
    totalRefund = round2(totalRefund + ret.qty * ret.unitPrice);
    if (ret.condition === 'Resellable') {
      restockUnitsByProduct[ret.productId] = (restockUnitsByProduct[ret.productId] || 0) + ret.qty;
    }
  }

  if (totalRefund <= 0) {
    return { valid: false, error: 'Return quantities must be greater than zero.', totalRefund: 0, restockUnitsByProduct: {} };
  }

  return { valid: true, totalRefund, restockUnitsByProduct };
}

/**
 * Computes stocktake variances and total shrinkage/surplus financial impact.
 */
export function computeStocktakeVariances(items: Array<{
  productId: number;
  productName: string;
  productCode?: string;
  systemQty: number;
  physicalQty: number;
  unitCost: number;
  reason?: StocktakeItemCount['reason'];
}>): { items: StocktakeItemCount[]; totalVarianceValue: number; discrepancyCount: number } {
  let totalVarianceValue = 0;
  let discrepancyCount = 0;

  const computed: StocktakeItemCount[] = items.map(it => {
    const sys = Number(it.systemQty) || 0;
    const phy = Math.max(0, Number(it.physicalQty) || 0);
    const varianceQty = round2(phy - sys);
    const unitCost = Number(it.unitCost) || 0;
    const varianceValue = round2(varianceQty * unitCost);
    if (Math.abs(varianceQty) > 0.0001) {
      discrepancyCount += 1;
      totalVarianceValue = round2(totalVarianceValue + varianceValue);
    }
    return {
      productId: it.productId,
      productName: it.productName,
      productCode: it.productCode,
      systemQty: sys,
      physicalQty: phy,
      varianceQty,
      unitCost,
      varianceValue,
      reason: Math.abs(varianceQty) <= 0.0001 ? 'Matched' : (it.reason && it.reason !== 'Matched' ? it.reason : 'Count Correction')
    };
  });

  return { items: computed, totalVarianceValue, discrepancyCount };
}

/**
 * Calculates blind shift reconciliation totals (including cash drops & drawer expenses).
 */
export function calculateShiftReconciliation(
  shift: Pick<PosShift, 'openingFloat' | 'expectedCashSales' | 'drawerExpensesTotal' | 'cashDrops'>,
  actualCountedCash: number,
  extraDrawerExpenses: number = 0
): {
  openingFloat: number;
  expectedCashSales: number;
  drawerExpenses: number;
  totalCashDrops: number;
  expectedDrawerCash: number;
  actualCountedCash: number;
  variance: number;
} {
  const openingFloat = round2(Number(shift.openingFloat) || 0);
  const expectedCashSales = round2(Number(shift.expectedCashSales) || 0);
  const drawerExpenses = round2(Math.max(Number(shift.drawerExpensesTotal) || 0, extraDrawerExpenses));
  const totalCashDrops = round2((shift.cashDrops || []).reduce((s, d) => s + (Number(d.amount) || 0), 0));
  const expectedDrawerCash = round2(openingFloat + expectedCashSales - drawerExpenses - totalCashDrops);
  const counted = round2(Math.max(0, Number(actualCountedCash) || 0));
  const variance = round2(counted - expectedDrawerCash);

  return {
    openingFloat,
    expectedCashSales,
    drawerExpenses,
    totalCashDrops,
    expectedDrawerCash,
    actualCountedCash: counted,
    variance
  };
}

export function isDateInLockedFiscalPeriod(
  dateStr: string,
  companyId: string | number,
  lockedPeriodsByCompany?: Record<string, string[]>
): boolean {
  if (!dateStr || !lockedPeriodsByCompany) return false;
  const monthKey = dateStr.slice(0, 7); // YYYY-MM
  const list = lockedPeriodsByCompany[String(companyId)] || [];
  return list.includes(monthKey);
}

export function buildBalancedAutoVoucher(params: {
  companyId: string;
  date: string;
  type: JournalVoucher['type'];
  narration: string;
  debitAccount: Pick<AccountingAccount, 'id' | 'name'>;
  creditAccount: Pick<AccountingAccount, 'id' | 'name'>;
  amount: number;
  createdBy: string;
  voucherPrefix?: string;
}): JournalVoucher {
  const amt = round2(Math.max(0, params.amount));
  const ts = Date.now();
  return {
    id: `jv_auto_${ts}_${Math.random().toString(36).slice(2, 6)}`,
    voucherNo: `${params.voucherPrefix || 'AUTO'}-${String(ts).slice(-6)}`,
    companyId: String(params.companyId),
    date: params.date,
    type: params.type,
    narration: params.narration,
    entries: [
      {
        id: `ent_dr_${ts}`,
        accountId: params.debitAccount.id,
        accountName: params.debitAccount.name,
        type: 'Debit',
        amount: amt
      },
      {
        id: `ent_cr_${ts}`,
        accountId: params.creditAccount.id,
        accountName: params.creditAccount.name,
        type: 'Credit',
        amount: amt
      }
    ],
    totalDebit: amt,
    totalCredit: amt,
    createdAt: new Date().toISOString(),
    createdBy: params.createdBy
  };
}
