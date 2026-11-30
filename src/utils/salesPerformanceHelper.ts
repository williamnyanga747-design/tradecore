import {
  Branch,
  ComparisonMode,
  OrderPayment,
  PosShift,
  SalesOrder,
  SavedSalesComparison,
  SellerWallet,
  StockItem,
  Store,
  User,
  WalletSourceCategory,
  WalletTransaction
} from '../types';
import { sameId } from './idUtils';
import { normalizeRole } from './rbacHelper';
import { getOrderPaymentBreakdown, resolveOrderHierarchyIds, round2 } from './receivablesHelper';

export const MAX_WALLET_TXN_HISTORY = 2000;

export interface CashBasisTransactionRow {
  id: string;
  date: string;
  createdAt: string;
  kind: 'pos_sale' | 'debt_repayment';
  reference: string;
  customerId: number | string;
  companyId: string | null;
  branchId: string | null;
  storeId: number | string | null;
  storeName: string;
  branchName: string;
  paymentMethod: string;
  billedAmount: number;
  cashCollected: number;
  outstandingAmount: number;
  cogs: number;
  profit: number;
}

export interface CashBasisMetrics {
  revenue: number;
  posCashCollected: number;
  debtRepaymentsCollected: number;
  cogs: number;
  profit: number;
  outstanding: number;
  billedTotal: number;
  ordersCount: number;
  averageOrderValue: number;
  transactions: CashBasisTransactionRow[];
}

export interface SalesUnitComparisonRow {
  unitId: string;
  unitName: string;
  unitType: 'period' | 'branch' | 'store';
  metrics: CashBasisMetrics;
}

export interface WalletSourceBreakdown {
  posDigital: number;
  posShiftCash: number;
  debtRepayment: number;
  marketplaceEscrow: number;
  manualAdjustment: number;
  totalCredits: number;
}

export function normalizeIsoDate(input?: string | null): string {
  if (!input) return '';
  const str = String(input).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toISOString().split('T')[0];
}

export function canUserSeeSalesComparison(user: Pick<User, 'role' | 'isRoot' | 'username'> | null | undefined): boolean {
  if (!user) return false;
  const rawRole = String(user.role || '').trim().toLowerCase();
  if (rawRole === 'agent') return false;
  const canonical = normalizeRole(user);
  return canonical === 'Super Admin' || canonical === 'Admin' || canonical === 'Branch Administrator';
}

export function computeOrderCogs(so: SalesOrder, stockItems?: StockItem[]): number {
  const itemCogs = (so.items || []).reduce((sum, it) => {
    const unitCost = Number(it.cost) > 0
      ? Number(it.cost)
      : Number(stockItems?.find(p => sameId(p.id, it.productId))?.purchasePrice || 0);
    return sum + unitCost * (Number(it.qty) || 0);
  }, 0);
  if (itemCogs > 0.005) return round2(itemCogs);
  if (typeof so.profit === 'number' && Number.isFinite(so.profit) && Number(so.total) > 0) {
    return round2(Math.max(0, Number(so.total) - so.profit));
  }
  return 0;
}

function resolvePaymentHierarchy(
  op: OrderPayment,
  salesOrders: SalesOrder[],
  stores: Store[],
  branches: Branch[]
): { companyId: string | null; branchId: string | null; storeId: string | null } {
  const linkedOrder = op.orderId != null ? salesOrders.find(so => sameId(so.id, op.orderId)) : undefined;
  const storeId = op.storeId ?? linkedOrder?.storeId ?? null;
  const storeObj = storeId != null ? stores.find(s => sameId(s.id, storeId)) : undefined;
  const branchId = op.branchId ?? linkedOrder?.branchId ?? storeObj?.branchId ?? null;
  const branchObj = branchId != null ? branches.find(b => sameId(b.id, branchId)) : undefined;
  const companyId =
    op.companyId ??
    linkedOrder?.companyId ??
    (linkedOrder as any)?.company_id ??
    (storeObj as any)?.companyId ??
    (storeObj as any)?.company_id ??
    branchObj?.companyId ??
    null;

  return {
    companyId: companyId != null && String(companyId).trim() !== '' ? String(companyId) : null,
    branchId: branchId != null && String(branchId).trim() !== '' ? String(branchId) : null,
    storeId: storeId != null && String(storeId).trim() !== '' ? String(storeId) : null,
  };
}

function matchesHierarchyFilter(
  hierarchy: { companyId: string | null; branchId: string | null; storeId?: string | number | null },
  filter: { companyId?: string | number | null; branchId?: string | number | null; storeId?: string | number | null },
  stores: Store[]
): boolean {
  const cid = filter.companyId != null && String(filter.companyId) !== '' && String(filter.companyId) !== 'all'
    ? String(filter.companyId)
    : null;
  const bid = filter.branchId != null && String(filter.branchId) !== '' && String(filter.branchId) !== 'all'
    ? String(filter.branchId)
    : null;
  const sid = filter.storeId != null && String(filter.storeId) !== '' && String(filter.storeId) !== 'all'
    ? String(filter.storeId)
    : null;

  if (cid) {
    if (!hierarchy.companyId || !sameId(hierarchy.companyId, cid)) return false;
  }
  if (sid) {
    if (hierarchy.storeId == null || !sameId(hierarchy.storeId, sid)) return false;
  } else if (bid) {
    const branchStoreIds = new Set(
      stores.filter(s => !s.isDeleted && sameId(s.branchId, bid)).map(s => String(s.id))
    );
    const matchesBranch = hierarchy.branchId != null && sameId(hierarchy.branchId, bid);
    const matchesBranchStore = hierarchy.storeId != null && branchStoreIds.has(String(hierarchy.storeId));
    if (!matchesBranch && !matchesBranchStore) return false;
  }
  return true;
}

export function computeCashBasisSalesMetrics(params: {
  salesOrders: SalesOrder[];
  orderPayments?: OrderPayment[];
  stockItems?: StockItem[];
  stores?: Store[];
  branches?: Branch[];
  startDate?: string;
  endDate?: string;
  companyId?: string | number | null;
  branchId?: string | number | null;
  storeId?: string | number | null;
}): CashBasisMetrics {
  const {
    salesOrders = [],
    orderPayments = [],
    stockItems = [],
    stores = [],
    branches = [],
    startDate,
    endDate,
    companyId,
    branchId,
    storeId
  } = params;

  const start = normalizeIsoDate(startDate);
  const end = normalizeIsoDate(endDate);

  // Sum repayments per order across ALL dates so initial cash collected at sale date never double-counts later debt repayments
  const repaymentsByOrderId = new Map<string, number>();
  const allRepayments = (orderPayments || []).filter(
    op => op && (op.paymentType === 'repayment' || op.paymentType === 'settlement')
  );
  for (const op of allRepayments) {
    if (op.orderId == null || String(op.orderId) === '__opening__') continue;
    const key = String(op.orderId);
    repaymentsByOrderId.set(key, round2((repaymentsByOrderId.get(key) || 0) + (Number(op.amount) || 0)));
  }

  let posCashCollected = 0;
  let debtRepaymentsCollected = 0;
  let cogsTotal = 0;
  let outstandingTotal = 0;
  let ordersCount = 0;
  const transactions: CashBasisTransactionRow[] = [];

  for (const so of salesOrders) {
    if (!so || so.isDeleted || so.status === 'Voided') continue;
    const soDate = normalizeIsoDate(so.date);
    if (start && soDate < start) continue;
    if (end && soDate > end) continue;

    const h = resolveOrderHierarchyIds(so, stores, branches);
    if (!matchesHierarchyFilter({ companyId: h.companyId, branchId: h.branchId, storeId: so.storeId }, { companyId, branchId, storeId }, stores)) {
      continue;
    }

    const breakdown = getOrderPaymentBreakdown(so, end || undefined, stores, branches);
    const linkedRepaid = repaymentsByOrderId.get(String(so.id)) || 0;
    const cashAtSale = round2(Math.max(0, breakdown.amountPaid - linkedRepaid));
    const orderCogs = computeOrderCogs(so, stockItems);
    const orderProfit = round2(cashAtSale - orderCogs);

    posCashCollected = round2(posCashCollected + cashAtSale);
    cogsTotal = round2(cogsTotal + orderCogs);
    outstandingTotal = round2(outstandingTotal + breakdown.balanceDue);
    ordersCount += 1;

    const storeObj = stores.find(s => sameId(s.id, so.storeId));
    const branchObj = branches.find(b => sameId(b.id, h.branchId));

    transactions.push({
      id: `so-${so.id}`,
      date: soDate || so.date,
      createdAt: `${soDate || so.date}T12:00:00.000Z`,
      kind: 'pos_sale',
      reference: so.soNumber || `SO-${so.id}`,
      customerId: so.customerId,
      companyId: h.companyId,
      branchId: h.branchId,
      storeId: so.storeId,
      storeName: storeObj?.name || `Store #${so.storeId}`,
      branchName: branchObj?.name || 'Main Branch',
      paymentMethod: so.paymentMethod || breakdown.paymentStatus,
      billedAmount: breakdown.total,
      cashCollected: cashAtSale,
      outstandingAmount: breakdown.balanceDue,
      cogs: orderCogs,
      profit: orderProfit,
    });
  }

  for (const op of allRepayments) {
    const payDate = normalizeIsoDate(op.paymentDate || op.createdAt);
    if (start && payDate < start) continue;
    if (end && payDate > end) continue;

    const h = resolvePaymentHierarchy(op, salesOrders, stores, branches);
    if (!matchesHierarchyFilter(h, { companyId, branchId, storeId }, stores)) {
      continue;
    }

    const amt = round2(Math.max(0, Number(op.amount) || 0));
    if (amt <= 0) continue;
    debtRepaymentsCollected = round2(debtRepaymentsCollected + amt);

    const storeObj = h.storeId != null ? stores.find(s => sameId(s.id, h.storeId)) : undefined;
    const branchObj = h.branchId != null ? branches.find(b => sameId(b.id, h.branchId)) : undefined;

    transactions.push({
      id: `repay-${op.id}`,
      date: payDate || op.paymentDate,
      createdAt: op.createdAt || `${payDate}T12:00:00.000Z`,
      kind: 'debt_repayment',
      reference: op.receiptNumber || op.soNumber || `PAY-${op.id}`,
      customerId: op.customerId,
      companyId: h.companyId,
      branchId: h.branchId,
      storeId: h.storeId,
      storeName: storeObj?.name || 'All Stores',
      branchName: branchObj?.name || 'Main Branch',
      paymentMethod: op.method || 'Cash',
      billedAmount: 0,
      cashCollected: amt,
      outstandingAmount: 0,
      cogs: 0,
      profit: amt,
    });
  }

  // Descending, Newest First, Today on top
  transactions.sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);
  });

  const revenue = round2(posCashCollected + debtRepaymentsCollected);
  const profit = round2(revenue - cogsTotal);
  const billedTotal = round2(revenue + outstandingTotal);
  const averageOrderValue = ordersCount > 0 ? round2(revenue / ordersCount) : 0;

  return {
    revenue,
    posCashCollected,
    debtRepaymentsCollected,
    cogs: cogsTotal,
    profit,
    outstanding: outstandingTotal,
    billedTotal,
    ordersCount,
    averageOrderValue,
    transactions
  };
}

export function resolveComparisonDateRanges(
  mode: ComparisonMode,
  referenceDateStr?: string,
  custom?: { primaryStart?: string; primaryEnd?: string; compareStart?: string; compareEnd?: string }
): {
  primaryLabel: string;
  compareLabel: string;
  primaryStart: string;
  primaryEnd: string;
  compareStart: string;
  compareEnd: string;
} {
  const refDate = referenceDateStr ? new Date(`${referenceDateStr}T00:00:00Z`) : new Date();
  const fmt = (d: Date) => d.toISOString().split('T')[0];
  const shiftDays = (d: Date, delta: number) => {
    const next = new Date(d.getTime());
    next.setUTCDate(next.getUTCDate() + delta);
    return next;
  };

  if (mode === 'today_vs_yesterday') {
    const today = fmt(refDate);
    const yesterday = fmt(shiftDays(refDate, -1));
    return {
      primaryLabel: 'Today',
      compareLabel: 'Yesterday',
      primaryStart: today,
      primaryEnd: today,
      compareStart: yesterday,
      compareEnd: yesterday,
    };
  }

  if (mode === 'week_vs_last_week') {
    const primaryEnd = fmt(refDate);
    const primaryStart = fmt(shiftDays(refDate, -6));
    const compareEnd = fmt(shiftDays(refDate, -7));
    const compareStart = fmt(shiftDays(refDate, -13));
    return {
      primaryLabel: 'This Week (7d)',
      compareLabel: 'Last Week (7d)',
      primaryStart,
      primaryEnd,
      compareStart,
      compareEnd,
    };
  }

  if (mode === 'month_vs_last_month') {
    const y = refDate.getUTCFullYear();
    const m = refDate.getUTCMonth();
    const firstThisMonth = new Date(Date.UTC(y, m, 1));
    const firstLastMonth = new Date(Date.UTC(y, m - 1, 1));
    const lastLastMonth = new Date(Date.UTC(y, m, 0));
    return {
      primaryLabel: 'This Month',
      compareLabel: 'Last Month',
      primaryStart: fmt(firstThisMonth),
      primaryEnd: fmt(refDate),
      compareStart: fmt(firstLastMonth),
      compareEnd: fmt(lastLastMonth),
    };
  }

  const today = fmt(refDate);
  return {
    primaryLabel: 'Primary Period',
    compareLabel: 'Comparison Period',
    primaryStart: normalizeIsoDate(custom?.primaryStart) || today,
    primaryEnd: normalizeIsoDate(custom?.primaryEnd) || today,
    compareStart: normalizeIsoDate(custom?.compareStart) || fmt(shiftDays(refDate, -1)),
    compareEnd: normalizeIsoDate(custom?.compareEnd) || fmt(shiftDays(refDate, -1)),
  };
}

export function buildSalesComparisonRows(params: {
  mode: ComparisonMode;
  salesOrders: SalesOrder[];
  orderPayments?: OrderPayment[];
  stockItems?: StockItem[];
  stores: Store[];
  branches: Branch[];
  companyId?: string | number | null;
  branchId?: string | number | null;
  storeId?: string | number | null;
  referenceDateStr?: string;
  primaryStart?: string;
  primaryEnd?: string;
  compareStart?: string;
  compareEnd?: string;
  leftUnitId?: string | number | null;
  rightUnitId?: string | number | null;
}): SalesUnitComparisonRow[] {
  const {
    mode,
    salesOrders,
    orderPayments = [],
    stockItems = [],
    stores,
    branches,
    companyId,
    branchId,
    storeId,
    referenceDateStr,
    primaryStart,
    primaryEnd,
    compareStart,
    compareEnd,
    leftUnitId,
    rightUnitId
  } = params;

  const ranges = resolveComparisonDateRanges(mode, referenceDateStr, {
    primaryStart,
    primaryEnd,
    compareStart,
    compareEnd
  });

  if (mode === 'branch_vs_branch') {
    const scopedBranches = branches.filter(b => {
      if (b.isDeleted) return false;
      if (companyId != null && String(companyId) !== '' && String(companyId) !== 'all' && !sameId(b.companyId, companyId)) {
        return false;
      }
      if (branchId != null && String(branchId) !== '' && String(branchId) !== 'all' && !sameId(b.id, branchId)) {
        return false;
      }
      if (leftUnitId && rightUnitId) {
        return sameId(b.id, leftUnitId) || sameId(b.id, rightUnitId);
      }
      return true;
    });

    return scopedBranches.map(b => ({
      unitId: String(b.id),
      unitName: b.name,
      unitType: 'branch' as const,
      metrics: computeCashBasisSalesMetrics({
        salesOrders,
        orderPayments,
        stockItems,
        stores,
        branches,
        startDate: primaryStart || undefined,
        endDate: primaryEnd || undefined,
        companyId,
        branchId: b.id,
      })
    }));
  }

  if (mode === 'store_vs_store') {
    const companyBranchIds = new Set(
      branches
        .filter(b => !b.isDeleted && (!companyId || String(companyId) === 'all' || sameId(b.companyId, companyId)))
        .map(b => String(b.id))
    );
    const scopedStores = stores.filter(s => {
      if (s.isDeleted) return false;
      if (companyId != null && String(companyId) !== '' && String(companyId) !== 'all') {
        const sc = (s as any).companyId ?? (s as any).company_id;
        if (sc != null && String(sc) !== '') {
          if (!sameId(sc, companyId)) return false;
        } else if (s.branchId == null || !companyBranchIds.has(String(s.branchId))) {
          return false;
        }
      }
      if (branchId != null && String(branchId) !== '' && String(branchId) !== 'all' && !sameId(s.branchId, branchId)) {
        return false;
      }
      if (leftUnitId && rightUnitId) {
        return sameId(s.id, leftUnitId) || sameId(s.id, rightUnitId);
      }
      return true;
    });

    return scopedStores.map(st => ({
      unitId: String(st.id),
      unitName: st.name,
      unitType: 'store' as const,
      metrics: computeCashBasisSalesMetrics({
        salesOrders,
        orderPayments,
        stockItems,
        stores,
        branches,
        startDate: primaryStart || undefined,
        endDate: primaryEnd || undefined,
        companyId,
        branchId,
        storeId: st.id,
      })
    }));
  }

  return [
    {
      unitId: 'primary',
      unitName: `${ranges.primaryLabel} (${ranges.primaryStart}${ranges.primaryStart !== ranges.primaryEnd ? ` → ${ranges.primaryEnd}` : ''})`,
      unitType: 'period',
      metrics: computeCashBasisSalesMetrics({
        salesOrders,
        orderPayments,
        stockItems,
        stores,
        branches,
        startDate: ranges.primaryStart,
        endDate: ranges.primaryEnd,
        companyId,
        branchId,
        storeId
      })
    },
    {
      unitId: 'compare',
      unitName: `${ranges.compareLabel} (${ranges.compareStart}${ranges.compareStart !== ranges.compareEnd ? ` → ${ranges.compareEnd}` : ''})`,
      unitType: 'period',
      metrics: computeCashBasisSalesMetrics({
        salesOrders,
        orderPayments,
        stockItems,
        stores,
        branches,
        startDate: ranges.compareStart,
        endDate: ranges.compareEnd,
        companyId,
        branchId,
        storeId
      })
    }
  ];
}

export function reconcileWalletCreditIdempotent(params: {
  wallets: SellerWallet[];
  walletTransactions: WalletTransaction[];
  companyId: number;
  amount: number;
  description: string;
  sourceCategory: WalletSourceCategory;
  idempotencyKey: string;
  reference?: string;
  orderId?: number | null;
  shiftId?: number | string | null;
  orderPaymentId?: string | null;
  storeId?: number | string | null;
  createdAt?: string;
}): {
  applied: boolean;
  wallets: SellerWallet[];
  walletTransactions: WalletTransaction[];
  createdTxn?: WalletTransaction;
} {
  const amount = round2(Number(params.amount) || 0);
  if (amount <= 0.005 || !params.companyId || !params.idempotencyKey) {
    return { applied: false, wallets: params.wallets, walletTransactions: params.walletTransactions };
  }

  const existing = (params.walletTransactions || []).some(
    tx => tx.idempotencyKey && tx.idempotencyKey === params.idempotencyKey
  );
  if (existing) {
    return { applied: false, wallets: params.wallets, walletTransactions: params.walletTransactions };
  }

  const nowIso = params.createdAt || new Date().toISOString();
  let nextWallets = [...(params.wallets || [])];
  let wallet = nextWallets.find(w => sameId(w.companyId, params.companyId));
  if (!wallet) {
    wallet = {
      id: Date.now(),
      companyId: Number(params.companyId),
      balance: 0,
      totalEarned: 0,
      totalWithdrawn: 0,
      updatedAt: nowIso
    };
    nextWallets.push(wallet);
  }

  nextWallets = nextWallets.map(w =>
    w.id === wallet!.id
      ? {
          ...w,
          balance: round2(w.balance + amount),
          totalEarned: round2(w.totalEarned + amount),
          updatedAt: nowIso
        }
      : w
  );

  const createdTxn: WalletTransaction = {
    id: Date.now() + Math.floor(Math.random() * 1000),
    walletId: wallet.id,
    companyId: Number(params.companyId),
    type: 'credit',
    amount,
    description: params.description,
    orderId: params.orderId ?? null,
    status: 'completed',
    reference: params.reference,
    sourceCategory: params.sourceCategory,
    idempotencyKey: params.idempotencyKey,
    shiftId: params.shiftId ?? null,
    orderPaymentId: params.orderPaymentId ?? null,
    storeId: params.storeId ?? null,
    createdAt: nowIso
  };

  const nextTxns = [createdTxn, ...(params.walletTransactions || [])].slice(0, MAX_WALLET_TXN_HISTORY);
  return {
    applied: true,
    wallets: nextWallets,
    walletTransactions: nextTxns,
    createdTxn
  };
}

export function computeShiftNetCashCollected(shift: Pick<PosShift, 'openingFloat' | 'closingCashActual' | 'expectedCashSales' | 'cashDrops'>): number {
  const opening = round2(Number(shift.openingFloat) || 0);
  const drops = round2((shift.cashDrops || []).reduce((s, d) => s + (Number(d.amount) || 0), 0));
  if (shift.closingCashActual != null && Number.isFinite(Number(shift.closingCashActual))) {
    return round2(Math.max(0, Number(shift.closingCashActual) - opening + drops));
  }
  return round2(Math.max(0, Number(shift.expectedCashSales) || 0));
}

export function computeWalletBreakdownBySource(walletTransactions: WalletTransaction[], companyId?: number | string | null): WalletSourceBreakdown {
  let posDigital = 0;
  let posShiftCash = 0;
  let debtRepayment = 0;
  let marketplaceEscrow = 0;
  let manualAdjustment = 0;

  for (const tx of walletTransactions || []) {
    if (!tx || tx.type !== 'credit' || tx.status === 'rejected') continue;
    if (companyId != null && String(companyId) !== '' && !sameId(tx.companyId, companyId)) continue;
    const amt = round2(Number(tx.amount) || 0);
    switch (tx.sourceCategory) {
      case 'pos_digital':
        posDigital = round2(posDigital + amt);
        break;
      case 'pos_shift_cash':
        posShiftCash = round2(posShiftCash + amt);
        break;
      case 'debt_repayment':
        debtRepayment = round2(debtRepayment + amt);
        break;
      case 'manual_adjustment':
        manualAdjustment = round2(manualAdjustment + amt);
        break;
      case 'marketplace_escrow':
      default:
        marketplaceEscrow = round2(marketplaceEscrow + amt);
        break;
    }
  }

  return {
    posDigital,
    posShiftCash,
    debtRepayment,
    marketplaceEscrow,
    manualAdjustment,
    totalCredits: round2(posDigital + posShiftCash + debtRepayment + marketplaceEscrow + manualAdjustment)
  };
}

export function filterSavedComparisonsForUser(
  comparisons: SavedSalesComparison[],
  userId?: number | string | null,
  companyId?: number | string | null
): SavedSalesComparison[] {
  return (comparisons || [])
    .filter(c => {
      if (!c) return false;
      if (userId != null && !sameId(c.userId, userId)) return false;
      if (companyId != null && String(companyId) !== '' && String(companyId) !== 'all' && !sameId(c.companyId, companyId)) return false;
      return true;
    })
    .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)));
}
