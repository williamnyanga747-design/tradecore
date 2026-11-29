import {
  Branch,
  DebtRepaymentMethod,
  PurchaseOrder,
  Store,
  Supplier,
  SupplierPayment
} from '../types';
import { sameId } from './idUtils';
import { round2 } from './receivablesHelper';

export interface PODebtBreakdown {
  po: PurchaseOrder;
  total: number;
  amountPaid: number;
  balanceDue: number;
  paymentStatus: 'Paid' | 'Partially Paid' | 'Credit';
  dueDate: string | null;
  isOverdue: boolean;
  companyId: string | null;
  branchId: string | null;
}

export interface SupplierPayableOrderItem {
  po: PurchaseOrder;
  poId: number;
  poNumber: string;
  date: string;
  dueDate: string | null;
  isOverdue: boolean;
  storeId: number;
  storeName: string;
  productSummary: string;
  total: number;
  amountPaid: number;
  balanceDue: number;
  paymentStatus: 'Paid' | 'Partially Paid' | 'Credit';
}

export interface SupplierPayableSummary {
  supplier: Supplier;
  totalPayable: number;
  paidSoFar: number;
  remainingBalance: number;
  dueDate: string | null;
  overdue: boolean;
  unpaidPOs: SupplierPayableOrderItem[];
  allCreditPOs: SupplierPayableOrderItem[];
  paymentHistory: SupplierPayment[];
  productSummary: string;
  companyId: string | null;
}

export function resolvePOHierarchyIds(
  po: Pick<PurchaseOrder, 'companyId' | 'storeId'>,
  stores: Store[] = [],
  branches: Branch[] = []
): { companyId: string | null; branchId: string | null } {
  const storeObj = po.storeId != null ? stores.find(s => sameId(s.id, po.storeId)) : undefined;
  const branchIdRaw = storeObj?.branchId ?? null;
  const branchObj = branchIdRaw != null ? branches.find(b => sameId(b.id, branchIdRaw)) : undefined;
  const companyIdRaw =
    po.companyId ??
    (storeObj as any)?.companyId ??
    (storeObj as any)?.company_id ??
    branchObj?.companyId ??
    null;

  return {
    companyId: companyIdRaw != null && String(companyIdRaw).trim() !== '' ? String(companyIdRaw) : null,
    branchId: branchIdRaw != null && String(branchIdRaw).trim() !== '' ? String(branchIdRaw) : null
  };
}

export function getPOPaymentBreakdown(
  po: PurchaseOrder,
  todayStr: string = new Date().toISOString().split('T')[0],
  stores: Store[] = [],
  branches: Branch[] = []
): PODebtBreakdown {
  const total = round2(Math.max(0, Number(po.total) || 0));
  let amountPaid = 0;
  let balanceDue = 0;

  if (typeof po.balanceDue === 'number' && Number.isFinite(po.balanceDue)) {
    balanceDue = round2(Math.max(0, Math.min(total, po.balanceDue)));
    amountPaid =
      typeof po.amountPaid === 'number' && Number.isFinite(po.amountPaid)
        ? round2(Math.max(0, Math.min(total, po.amountPaid)))
        : round2(Math.max(0, total - balanceDue));
  } else if (typeof po.amountPaid === 'number' && Number.isFinite(po.amountPaid)) {
    amountPaid = round2(Math.max(0, Math.min(total, po.amountPaid)));
    balanceDue = round2(Math.max(0, total - amountPaid));
  } else if (po.paymentStatus === 'Credit' || po.paymentTerms === 'Credit / On Account') {
    amountPaid = 0;
    balanceDue = total;
  } else if (po.paymentStatus === 'Partial' || po.paymentStatus === 'Partially Paid' || po.paymentTerms === 'Partial Deposit') {
    amountPaid = 0;
    balanceDue = total;
  } else if (po.status === 'Pending' && po.paymentTerms !== 'Paid in Full') {
    // Legacy compatibility: Pending POs without Paid in Full were treated as outstanding in Reports
    amountPaid = 0;
    balanceDue = total;
  } else {
    amountPaid = total;
    balanceDue = 0;
  }

  let paymentStatus: 'Paid' | 'Partially Paid' | 'Credit' = 'Paid';
  if (balanceDue > 0.005) {
    paymentStatus = amountPaid > 0.005 ? 'Partially Paid' : 'Credit';
  }

  const dueDate = po.dueDate && String(po.dueDate).trim() !== '' ? String(po.dueDate).trim() : null;
  const isOverdue = balanceDue > 0.005 && !!dueDate && dueDate < todayStr;
  const hierarchy = resolvePOHierarchyIds(po, stores, branches);

  return {
    po,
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

export function buildSupplierPayableSummary(params: {
  supplier: Supplier;
  purchaseOrders: PurchaseOrder[];
  supplierPayments?: SupplierPayment[];
  stores: Store[];
  branches?: Branch[];
  productNameResolver: (productId: number) => string;
  companyIdFilter?: string | number | null;
  branchIdFilter?: string | number | null;
  storeIdFilter?: string | number | null;
  todayStr?: string;
}): SupplierPayableSummary {
  const {
    supplier,
    purchaseOrders,
    supplierPayments = [],
    stores,
    branches = [],
    productNameResolver,
    companyIdFilter,
    branchIdFilter,
    storeIdFilter,
    todayStr = new Date().toISOString().split('T')[0]
  } = params;

  const branchStoreIds = branchIdFilter != null && String(branchIdFilter) !== 'all'
    ? new Set(stores.filter(s => sameId(s.branchId, branchIdFilter)).map(s => String(s.id)))
    : null;
  const companyBranchIds = companyIdFilter != null && String(companyIdFilter) !== 'all'
    ? new Set(branches.filter(b => sameId(b.companyId, companyIdFilter)).map(b => String(b.id)))
    : null;
  const companyStoreIds = companyIdFilter != null && String(companyIdFilter) !== 'all'
    ? new Set(
        stores
          .filter(s =>
            sameId((s as any).companyId, companyIdFilter) ||
            (s.branchId != null && companyBranchIds?.has(String(s.branchId)))
          )
          .map(s => String(s.id))
      )
    : null;

  const matchingPOs = purchaseOrders.filter(po => {
    if (!po || po.isDeleted) return false;
    if (!sameId(po.supplierId, supplier.id)) return false;
    if (companyIdFilter != null && String(companyIdFilter) !== 'all') {
      const h = resolvePOHierarchyIds(po, stores, branches);
      const poCoOk = h.companyId != null ? sameId(h.companyId, companyIdFilter) : (companyStoreIds ? companyStoreIds.has(String(po.storeId)) : true);
      if (!poCoOk) return false;
    }
    if (branchStoreIds && !branchStoreIds.has(String(po.storeId))) return false;
    if (storeIdFilter != null && String(storeIdFilter) !== 'all' && !sameId(po.storeId, storeIdFilter)) return false;
    return true;
  });

  const breakdowns = matchingPOs.map(po => getPOPaymentBreakdown(po, todayStr, stores, branches));
  const payableRelated = breakdowns.filter(
    b => b.balanceDue > 0.005 || b.po.paymentTerms === 'Credit / On Account' || b.po.paymentTerms === 'Partial Deposit' || b.po.paymentStatus === 'Credit' || b.po.paymentStatus === 'Partially Paid' || supplierPayments.some(sp => sameId(sp.poId, b.po.id))
  );

  const toItem = (b: PODebtBreakdown): SupplierPayableOrderItem => {
    const storeName = stores.find(s => sameId(s.id, b.po.storeId))?.name || `Store #${b.po.storeId}`;
    const productSummary = (b.po.items || []).map(it => `${productNameResolver(it.productId)} (x${it.qty})`).join(', ');
    return {
      po: b.po,
      poId: b.po.id,
      poNumber: b.po.poNumber,
      date: b.po.date,
      dueDate: b.dueDate,
      isOverdue: b.isOverdue,
      storeId: b.po.storeId,
      storeName,
      productSummary,
      total: b.total,
      amountPaid: b.amountPaid,
      balanceDue: b.balanceDue,
      paymentStatus: b.paymentStatus
    };
  };

  const allCreditPOs = payableRelated
    .map(toItem)
    .sort((a, b) => a.date.localeCompare(b.date) || Number(a.poId) - Number(b.poId));
  const unpaidPOs = allCreditPOs.filter(x => x.balanceDue > 0.005);

  const totalPayable = round2(allCreditPOs.reduce((s, x) => s + x.total, 0));
  const paidSoFar = round2(allCreditPOs.reduce((s, x) => s + x.amountPaid, 0));
  const remainingBalance = round2(unpaidPOs.reduce((s, x) => s + x.balanceDue, 0));
  const dueDates = unpaidPOs.map(x => x.dueDate).filter((d): d is string => Boolean(d)).sort();
  const dueDate = dueDates[0] || null;
  const overdue = unpaidPOs.some(x => x.isOverdue);

  const paymentHistory = (supplierPayments || [])
    .filter(sp => sameId(sp.supplierId, supplier.id) && (companyIdFilter == null || String(companyIdFilter) === 'all' || sameId(sp.companyId, companyIdFilter)))
    .sort((a, b) => String(b.createdAt || b.paymentDate).localeCompare(String(a.createdAt || a.paymentDate)));

  const productSummary = unpaidPOs.length > 0
    ? unpaidPOs.map(x => x.productSummary).filter(Boolean).join('; ')
    : allCreditPOs.map(x => x.productSummary).filter(Boolean).join('; ');

  return {
    supplier,
    totalPayable,
    paidSoFar,
    remainingBalance,
    dueDate,
    overdue,
    unpaidPOs,
    allCreditPOs,
    paymentHistory,
    productSummary: productSummary || '—',
    companyId: companyIdFilter != null ? String(companyIdFilter) : ((supplier as any).companyId != null ? String((supplier as any).companyId) : null)
  };
}

export interface SupplierPaymentAllocationResult {
  appliedTotal: number;
  receiptNumber: string;
  createdPayments: SupplierPayment[];
  updatedPOsMap: Map<string, PurchaseOrder>;
  newRemainingBalance: number;
}

export function allocateSupplierPayment(params: {
  mode: 'fifo' | 'specific';
  targetPoId?: number | string | null;
  amount: number;
  unpaidPOs: SupplierPayableOrderItem[];
  method: DebtRepaymentMethod;
  reference: string;
  paymentDate: string;
  paidBy: string;
  paidById?: number | string | null;
  companyId: string | number;
  branchId?: string | number | null;
  storeId?: string | number | null;
  supplierId: number | string;
  receiptNumber?: string;
}): SupplierPaymentAllocationResult {
  const {
    mode,
    targetPoId,
    amount,
    unpaidPOs,
    method,
    reference,
    paymentDate,
    paidBy,
    paidById = null,
    companyId,
    branchId = null,
    storeId = null,
    supplierId,
    receiptNumber = `PAY-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`
  } = params;

  const cleanAmount = round2(Number(amount));
  if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
    throw new Error('Payment amount must be greater than zero.');
  }

  const totalRemaining = round2(unpaidPOs.reduce((s, x) => s + x.balanceDue, 0));
  if (cleanAmount > totalRemaining + 0.005) {
    throw new Error(`Payment amount (${cleanAmount}) exceeds remaining payable balance (${totalRemaining}).`);
  }

  let queue: SupplierPayableOrderItem[] = [];
  if (mode === 'specific') {
    const match = unpaidPOs.find(x => sameId(x.poId, targetPoId));
    if (!match) throw new Error('Selected Purchase Order is not unpaid.');
    if (cleanAmount > match.balanceDue + 0.005) {
      throw new Error(`Payment amount (${cleanAmount}) exceeds PO ${match.poNumber} balance (${match.balanceDue}).`);
    }
    queue = [match];
  } else {
    queue = [...unpaidPOs].sort((a, b) => a.date.localeCompare(b.date) || Number(a.poId) - Number(b.poId));
  }

  let left = cleanAmount;
  const createdPayments: SupplierPayment[] = [];
  const updatedPOsMap = new Map<string, PurchaseOrder>();
  const nowIso = new Date().toISOString();

  for (const item of queue) {
    if (left <= 0.005) break;
    const apply = round2(Math.min(left, item.balanceDue));
    if (apply <= 0.005) continue;

    const newPaid = round2(item.amountPaid + apply);
    const newBal = round2(Math.max(0, item.total - newPaid));
    const newStatus: 'Paid' | 'Partially Paid' | 'Credit' =
      newBal <= 0.005 ? 'Paid' : 'Partially Paid';

    updatedPOsMap.set(String(item.po.id), {
      ...item.po,
      amountPaid: newPaid,
      balanceDue: newBal,
      paymentStatus: newStatus,
      paymentTerms: newStatus === 'Paid' ? 'Paid in Full' : 'Partial Deposit',
      paymentMethod: method,
      paymentReference: reference || item.po.paymentReference
    });

    createdPayments.push({
      id: `spay_${Date.now()}_${createdPayments.length}_${Math.random().toString(36).slice(2, 6)}`,
      poId: item.po.id,
      poNumber: item.po.poNumber,
      supplierId,
      companyId,
      branchId: branchId ?? null,
      storeId: item.storeId ?? storeId ?? null,
      amount: apply,
      method,
      reference,
      paymentType: 'repayment',
      paymentDate,
      paidBy,
      paidById,
      receiptNumber,
      createdAt: nowIso
    });

    left = round2(left - apply);
  }

  const appliedTotal = round2(createdPayments.reduce((s, p) => s + p.amount, 0));
  const newRemainingBalance = round2(Math.max(0, totalRemaining - appliedTotal));

  return {
    appliedTotal,
    receiptNumber,
    createdPayments,
    updatedPOsMap,
    newRemainingBalance
  };
}
