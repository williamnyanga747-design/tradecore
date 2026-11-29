import {
  Branch,
  Customer,
  CustomerReceivable,
  DebtRepaymentMethod,
  OrderPayment,
  SalesOrder,
  Store
} from '../types';
import { sameId } from './idUtils';

export function round2(n: number): number {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export interface OrderDebtBreakdown {
  order: SalesOrder;
  total: number;
  amountPaid: number;
  balanceDue: number;
  paymentStatus: 'Paid' | 'Partially Paid' | 'Credit';
  dueDate: string | null;
  isOverdue: boolean;
  companyId: string | null;
  branchId: string | null;
}

export function resolveOrderHierarchyIds(
  order: Pick<SalesOrder, 'companyId' | 'branchId' | 'storeId'>,
  stores: Store[] = [],
  branches: Branch[] = []
): { companyId: string | null; branchId: string | null } {
  const storeObj = order.storeId != null ? stores.find(s => sameId(s.id, order.storeId)) : undefined;
  const branchIdRaw = order.branchId ?? storeObj?.branchId ?? null;
  const branchObj = branchIdRaw != null ? branches.find(b => sameId(b.id, branchIdRaw)) : undefined;
  const companyIdRaw =
    order.companyId ??
    (storeObj as any)?.companyId ??
    (storeObj as any)?.company_id ??
    branchObj?.companyId ??
    null;

  return {
    companyId: companyIdRaw != null && String(companyIdRaw).trim() !== '' ? String(companyIdRaw) : null,
    branchId: branchIdRaw != null && String(branchIdRaw).trim() !== '' ? String(branchIdRaw) : null
  };
}

export function getOrderPaymentBreakdown(
  order: SalesOrder,
  todayStr: string = new Date().toISOString().split('T')[0],
  stores: Store[] = [],
  branches: Branch[] = []
): OrderDebtBreakdown {
  const total = round2(Math.max(0, Number(order.total) || 0));
  const splitSum = order.paymentSplit
    ? round2((Number(order.paymentSplit.cash) || 0) + (Number(order.paymentSplit.bank) || 0) + (Number(order.paymentSplit.mobile) || 0))
    : 0;

  let amountPaid = 0;
  let balanceDue = 0;

  if (typeof order.balanceDue === 'number' && Number.isFinite(order.balanceDue)) {
    balanceDue = round2(Math.max(0, Math.min(total, order.balanceDue)));
    amountPaid =
      typeof order.amountPaid === 'number' && Number.isFinite(order.amountPaid)
        ? round2(Math.max(0, Math.min(total, order.amountPaid)))
        : round2(Math.max(0, total - balanceDue));
  } else if (typeof order.amountPaid === 'number' && Number.isFinite(order.amountPaid)) {
    amountPaid = round2(Math.max(0, Math.min(total, order.amountPaid)));
    balanceDue = round2(Math.max(0, total - amountPaid));
  } else if (order.paymentStatus === 'Credit') {
    amountPaid = 0;
    balanceDue = total;
  } else if (order.paymentStatus === 'Partial' || order.paymentStatus === 'Partially Paid') {
    amountPaid = splitSum > 0 ? Math.min(total, splitSum) : 0;
    balanceDue = round2(Math.max(0, total - amountPaid));
  } else {
    amountPaid = total;
    balanceDue = 0;
  }

  let paymentStatus: 'Paid' | 'Partially Paid' | 'Credit' = 'Paid';
  if (balanceDue > 0.005) {
    paymentStatus = amountPaid > 0.005 ? 'Partially Paid' : 'Credit';
  }

  const dueDate = order.dueDate && String(order.dueDate).trim() !== '' ? String(order.dueDate).trim() : null;
  // Overdue is determined strictly by whether an unpaid order is past its payment due date
  const isOverdue = balanceDue > 0.005 && !!dueDate && dueDate < todayStr;
  const hierarchy = resolveOrderHierarchyIds(order, stores, branches);

  return {
    order,
    total,
    amountPaid,
    balanceDue,
    paymentStatus,
    dueDate,
    isOverdue,
    companyId: hierarchy.companyId,
    branchId: hierarchy.branchId
  };
}

export function isCustomerInScope({
  customer,
  companyId,
  branchId,
  storeId,
  stores = [],
  branches = [],
  salesOrders = []
}: {
  customer: Customer;
  companyId?: string | number | null;
  branchId?: string | number | null;
  storeId?: string | number | null;
  stores?: Store[];
  branches?: Branch[];
  salesOrders?: SalesOrder[];
}): boolean {
  const cid = companyId != null && String(companyId).trim() !== '' && String(companyId) !== 'all'
    ? String(companyId)
    : null;
  const bid = branchId != null && String(branchId).trim() !== '' && String(branchId) !== 'all'
    ? String(branchId)
    : null;
  const sid = storeId != null && String(storeId).trim() !== '' && String(storeId) !== 'all'
    ? String(storeId)
    : null;

  const custOrders = salesOrders.filter(
    so => !so.isDeleted && so.status !== 'Voided' && sameId(so.customerId, customer.id)
  );

  // Company isolation check
  if (cid) {
    const companyBranchIds = new Set(
      branches.filter(b => sameId(b.companyId, cid) && !b.isDeleted).map(b => String(b.id))
    );
    const companyStoreIds = new Set(
      stores
        .filter(
          s =>
            !s.isDeleted &&
            (sameId((s as any).companyId, cid) ||
              sameId((s as any).company_id, cid) ||
              (s.branchId != null && companyBranchIds.has(String(s.branchId))))
        )
        .map(s => String(s.id))
    );

    const custCid = customer.companyId ?? customer.company_id;
    const ownsByCustomerField = custCid != null && String(custCid).trim() !== '' && sameId(custCid, cid);
    const ownsByStore = customer.storeId != null && companyStoreIds.has(String(customer.storeId));
    const ownsByOrder = custOrders.some(so => {
      const h = resolveOrderHierarchyIds(so, stores, branches);
      return (h.companyId && sameId(h.companyId, cid)) || (so.storeId != null && companyStoreIds.has(String(so.storeId)));
    });

    if (!ownsByCustomerField && !ownsByStore && !ownsByOrder) {
      return false;
    }
  }

  // Store isolation check (e.g. DSM Store Alpha must show only its own store debts)
  if (sid) {
    const custStoreMatch = customer.storeId != null && sameId(customer.storeId, sid);
    const orderStoreMatch = custOrders.some(so => so.storeId != null && sameId(so.storeId, sid));
    if (!custStoreMatch && !orderStoreMatch) {
      return false;
    }
  } else if (bid) {
    // Branch isolation check when no specific store is selected
    const branchStoreIds = new Set(
      stores.filter(s => !s.isDeleted && s.branchId != null && sameId(s.branchId, bid)).map(s => String(s.id))
    );
    const custBranchMatch =
      (customer.branchId != null && sameId(customer.branchId, bid)) ||
      (customer.storeId != null && branchStoreIds.has(String(customer.storeId)));
    const orderBranchMatch = custOrders.some(so => {
      const h = resolveOrderHierarchyIds(so, stores, branches);
      return (h.branchId && sameId(h.branchId, bid)) || (so.storeId != null && branchStoreIds.has(String(so.storeId)));
    });
    if (!custBranchMatch && !orderBranchMatch) {
      return false;
    }
  }

  return true;
}

export interface CustomerDebtSummary {
  customer: Customer;
  allOrders: OrderDebtBreakdown[];
  unpaidOrders: OrderDebtBreakdown[];
  payments: OrderPayment[];
  openingBalance: number;
  totalDebt: number;
  paidSoFar: number;
  remainingBalance: number;
  earliestDueDate: string | null;
  overdue: boolean;
  isSettled: boolean;
  productNamesSummary: string;
}

export function buildCustomerDebtSummary({
  customer,
  salesOrders = [],
  orderPayments = [],
  stores = [],
  branches = [],
  productNameResolver,
  storeIdFilter,
  branchIdFilter,
  companyIdFilter,
  todayStr = new Date().toISOString().split('T')[0]
}: {
  customer: Customer;
  salesOrders?: SalesOrder[];
  orderPayments?: OrderPayment[];
  stores?: Store[];
  branches?: Branch[];
  productNameResolver: (productId: number) => string;
  storeIdFilter?: string | number | null;
  branchIdFilter?: string | number | null;
  companyIdFilter?: string | number | null;
  todayStr?: string;
}): CustomerDebtSummary {
  const cid = companyIdFilter != null && String(companyIdFilter) !== 'all' ? String(companyIdFilter) : null;
  const sid = storeIdFilter != null && String(storeIdFilter) !== 'all' ? String(storeIdFilter) : null;
  const bid = branchIdFilter != null && String(branchIdFilter) !== 'all' ? String(branchIdFilter) : null;

  const branchStoreIds = bid
    ? new Set(stores.filter(s => !s.isDeleted && sameId(s.branchId, bid)).map(s => String(s.id)))
    : null;

  const scopedOrders = salesOrders
    .filter(so => {
      if (so.isDeleted || so.status === 'Voided' || !sameId(so.customerId, customer.id)) return false;
      const h = resolveOrderHierarchyIds(so, stores, branches);
      if (cid && h.companyId && !sameId(h.companyId, cid)) return false;
      if (sid && !sameId(so.storeId, sid)) return false;
      if (!sid && branchStoreIds && !branchStoreIds.has(String(so.storeId)) && (!h.branchId || !sameId(h.branchId, bid!))) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return Number(a.id) - Number(b.id);
    });

  const allOrders = scopedOrders.map(so => getOrderPaymentBreakdown(so, todayStr, stores, branches));
  const unpaidOrders = allOrders.filter(o => o.balanceDue > 0.005);

  const scopedPayments = (orderPayments || [])
    .filter(p => {
      if (!sameId(p.customerId, customer.id)) return false;
      if (cid && p.companyId != null && !sameId(p.companyId, cid)) return false;
      if (sid && p.storeId != null && !sameId(p.storeId, sid)) return false;
      if (!sid && branchStoreIds && p.storeId != null && !branchStoreIds.has(String(p.storeId))) return false;
      return true;
    })
    .sort((a, b) => String(b.createdAt || b.paymentDate).localeCompare(String(a.createdAt || a.paymentDate)));

  const orderBalanceSum = round2(unpaidOrders.reduce((s, o) => s + o.balanceDue, 0));
  const rawCustBalance = round2(Math.max(0, Number(customer.balance) || 0));

  // If store-filtered and orders belong to other stores, use orderBalanceSum unless customer explicitly belongs to this store
  const customerBelongsToStore = !sid || (customer.storeId != null && sameId(customer.storeId, sid));
  const openingBalance =
    customerBelongsToStore && rawCustBalance > orderBalanceSum + 0.005
      ? round2(rawCustBalance - orderBalanceSum)
      : 0;

  const remainingBalance = customerBelongsToStore
    ? round2(orderBalanceSum + openingBalance)
    : orderBalanceSum;

  const creditOrPartialOrders = allOrders.filter(
    o =>
      o.balanceDue > 0.005 ||
      o.order.paymentStatus === 'Credit' ||
      o.order.paymentStatus === 'Partial' ||
      o.order.paymentStatus === 'Partially Paid' ||
      scopedPayments.some(p => p.paymentType === 'repayment' && sameId(p.orderId, o.order.id))
  );

  const ordersDebtTotal = round2(
    creditOrPartialOrders.reduce((s, o) => s + o.total, 0) + openingBalance
  );
  const repaymentSum = round2(
    scopedPayments.filter(p => p.paymentType === 'repayment').reduce((s, p) => s + (Number(p.amount) || 0), 0)
  );
  const orderPaidSum = round2(
    creditOrPartialOrders.reduce((s, o) => s + o.amountPaid, 0)
  );

  const totalDebt = round2(Math.max(remainingBalance, ordersDebtTotal, remainingBalance + repaymentSum));
  const paidSoFar = round2(Math.max(orderPaidSum, totalDebt - remainingBalance));

  const dueDates = unpaidOrders
    .map(o => o.dueDate)
    .filter((d): d is string => !!d)
    .sort((a, b) => a.localeCompare(b));
  const earliestDueDate = dueDates[0] || null;
  const overdue = unpaidOrders.some(o => o.isOverdue);
  const isSettled = remainingBalance <= 0.005;

  const prodNames = new Set<string>();
  const sourceOrders = unpaidOrders.length > 0 ? unpaidOrders : allOrders;
  sourceOrders.forEach(o => {
    (o.order.items || []).forEach(it => {
      const name = productNameResolver(it.productId);
      if (name) prodNames.add(name);
    });
  });

  return {
    customer,
    allOrders,
    unpaidOrders,
    payments: scopedPayments,
    openingBalance,
    totalDebt,
    paidSoFar,
    remainingBalance,
    earliestDueDate,
    overdue,
    isSettled,
    productNamesSummary: prodNames.size > 0 ? Array.from(prodNames).join(', ') : (openingBalance > 0 ? 'Opening Balance' : 'None')
  };
}

export interface DebtAllocationInput {
  mode: 'fifo' | 'specific';
  targetOrderId?: number | string | null;
  amount: number;
  unpaidOrders: OrderDebtBreakdown[];
  openingBalance: number;
  method: DebtRepaymentMethod;
  reference: string;
  paymentDate: string;
  receivedBy: string;
  receivedById?: string | number | null;
  companyId: string | number;
  branchId?: string | number | null;
  storeId?: string | number | null;
  customerId: number | string;
}

export interface DebtAllocationResult {
  updatedOrdersMap: Map<string, SalesOrder>;
  createdPayments: OrderPayment[];
  appliedTotal: number;
  newOpeningBalance: number;
  newRemainingBalance: number;
  paidOrderNumbers: string[];
  receiptNumber: string;
}

export function allocateDebtPayment(input: DebtAllocationInput): DebtAllocationResult {
  const payAmount = round2(Number(input.amount) || 0);
  if (payAmount <= 0) {
    throw new Error('Payment amount must be greater than zero.');
  }

  const totalOrderBalance = round2(input.unpaidOrders.reduce((s, o) => s + o.balanceDue, 0));
  const totalAvailable = round2(totalOrderBalance + Math.max(0, input.openingBalance));
  const createdAt = new Date().toISOString();
  const receiptNumber = `DRCP-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 899)}`;

  const updatedOrdersMap = new Map<string, SalesOrder>();
  const createdPayments: OrderPayment[] = [];
  const paidOrderNumbers: string[] = [];

  let remainingToApply = payAmount;
  let newOpeningBalance = round2(Math.max(0, input.openingBalance));

  if (input.mode === 'specific') {
    if (String(input.targetOrderId) === '__opening__') {
      if (payAmount > newOpeningBalance + 0.01) {
        throw new Error('Payment amount cannot exceed remaining balance.');
      }
      newOpeningBalance = round2(Math.max(0, newOpeningBalance - payAmount));
      createdPayments.push({
        id: `pay_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        orderId: '__opening__',
        soNumber: 'OPENING-BAL',
        customerId: input.customerId,
        companyId: input.companyId,
        branchId: input.branchId ?? null,
        storeId: input.storeId ?? null,
        amount: payAmount,
        method: input.method,
        reference: input.reference.trim(),
        paymentType: 'repayment',
        paymentDate: input.paymentDate,
        receivedBy: input.receivedBy,
        receivedById: input.receivedById ?? null,
        receiptNumber,
        createdAt
      });
      paidOrderNumbers.push('Opening Balance');
      remainingToApply = 0;
    } else {
      const target = input.unpaidOrders.find(o => sameId(o.order.id, input.targetOrderId));
      if (!target) {
        throw new Error('Please select a valid unpaid order.');
      }
      if (payAmount > target.balanceDue + 0.01) {
        throw new Error('Payment amount cannot exceed the selected order remaining balance.');
      }
      const applied = Math.min(payAmount, target.balanceDue);
      const nextPaid = round2(target.amountPaid + applied);
      const nextBal = round2(Math.max(0, target.total - nextPaid));
      const nextStatus: SalesOrder['paymentStatus'] = nextBal <= 0.005 ? 'Paid' : 'Partially Paid';

      updatedOrdersMap.set(String(target.order.id), {
        ...target.order,
        amountPaid: nextPaid,
        balanceDue: nextBal,
        paymentStatus: nextStatus,
        paymentReference: input.reference.trim() || target.order.paymentReference
      });
      createdPayments.push({
        id: `pay_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        orderId: target.order.id,
        soNumber: target.order.soNumber,
        customerId: input.customerId,
        companyId: input.companyId,
        branchId: target.branchId ?? input.branchId ?? null,
        storeId: target.order.storeId ?? input.storeId ?? null,
        amount: round2(applied),
        method: input.method,
        reference: input.reference.trim(),
        paymentType: 'repayment',
        paymentDate: input.paymentDate,
        receivedBy: input.receivedBy,
        receivedById: input.receivedById ?? null,
        receiptNumber,
        createdAt
      });
      paidOrderNumbers.push(target.order.soNumber);
      remainingToApply = 0;
    }
  } else {
    // FIFO (Oldest unpaid orders first)
    if (payAmount > totalAvailable + 0.01) {
      throw new Error('Payment amount cannot exceed remaining balance.');
    }

    const fifoQueue = [...input.unpaidOrders].sort((a, b) => {
      if (a.order.date !== b.order.date) return a.order.date.localeCompare(b.order.date);
      return Number(a.order.id) - Number(b.order.id);
    });

    for (let i = 0; i < fifoQueue.length && remainingToApply > 0.005; i++) {
      const target = fifoQueue[i];
      const applied = round2(Math.min(remainingToApply, target.balanceDue));
      if (applied <= 0) continue;

      const nextPaid = round2(target.amountPaid + applied);
      const nextBal = round2(Math.max(0, target.total - nextPaid));
      const nextStatus: SalesOrder['paymentStatus'] = nextBal <= 0.005 ? 'Paid' : 'Partially Paid';

      updatedOrdersMap.set(String(target.order.id), {
        ...target.order,
        amountPaid: nextPaid,
        balanceDue: nextBal,
        paymentStatus: nextStatus,
        paymentReference: input.reference.trim() || target.order.paymentReference
      });

      createdPayments.push({
        id: `pay_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
        orderId: target.order.id,
        soNumber: target.order.soNumber,
        customerId: input.customerId,
        companyId: input.companyId,
        branchId: target.branchId ?? input.branchId ?? null,
        storeId: target.order.storeId ?? input.storeId ?? null,
        amount: applied,
        method: input.method,
        reference: input.reference.trim(),
        paymentType: 'repayment',
        paymentDate: input.paymentDate,
        receivedBy: input.receivedBy,
        receivedById: input.receivedById ?? null,
        receiptNumber,
        createdAt
      });

      paidOrderNumbers.push(target.order.soNumber);
      remainingToApply = round2(Math.max(0, remainingToApply - applied));
    }

    // Apply any leftover FIFO payment against legacy/opening balance
    if (remainingToApply > 0.005 && newOpeningBalance > 0.005) {
      const appliedOpening = round2(Math.min(remainingToApply, newOpeningBalance));
      newOpeningBalance = round2(Math.max(0, newOpeningBalance - appliedOpening));
      createdPayments.push({
        id: `pay_${Date.now()}_open_${Math.random().toString(36).slice(2, 6)}`,
        orderId: '__opening__',
        soNumber: 'OPENING-BAL',
        customerId: input.customerId,
        companyId: input.companyId,
        branchId: input.branchId ?? null,
        storeId: input.storeId ?? null,
        amount: appliedOpening,
        method: input.method,
        reference: input.reference.trim(),
        paymentType: 'repayment',
        paymentDate: input.paymentDate,
        receivedBy: input.receivedBy,
        receivedById: input.receivedById ?? null,
        receiptNumber,
        createdAt
      });
      paidOrderNumbers.push('Opening Balance');
      remainingToApply = round2(Math.max(0, remainingToApply - appliedOpening));
    }
  }

  const appliedTotal = round2(createdPayments.reduce((s, p) => s + p.amount, 0));
  const updatedOrdersBalanceSum = round2(
    input.unpaidOrders.reduce((sum, item) => {
      const updated = updatedOrdersMap.get(String(item.order.id));
      return sum + (updated ? Number(updated.balanceDue ?? 0) : item.balanceDue);
    }, 0)
  );
  const newRemainingBalance = round2(updatedOrdersBalanceSum + newOpeningBalance);

  return {
    updatedOrdersMap,
    createdPayments,
    appliedTotal,
    newOpeningBalance,
    newRemainingBalance,
    paidOrderNumbers,
    receiptNumber
  };
}
