import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Bookmark,
  Calendar,
  ChevronDown,
  ChevronUp,
  CreditCard,
  DollarSign,
  FolderOpen,
  Layers,
  Lock,
  Save,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  Branch,
  ComparisonMode,
  Customer,
  OrderPayment,
  SalesOrder,
  SavedSalesComparison,
  SellerWallet,
  StockItem,
  Store,
  User,
  WalletTransaction,
} from '../types';
import {
  buildSalesComparisonRows,
  canUserSeeSalesComparison,
  CashBasisTransactionRow,
  computeCashBasisSalesMetrics,
  computeWalletBreakdownBySource,
  filterSavedComparisonsForUser,
  SalesUnitComparisonRow,
} from '../utils/salesPerformanceHelper';
import {
  deleteSalesComparisonApi,
  listSavedComparisonsApi,
  saveSalesComparisonApi,
} from '../utils/chatAndSalesClient';
import { getUserAssignedBranchIds, getUserAssignedStoreIds, normalizeRole } from '../utils/rbacHelper';
import { sameId } from '../utils/idUtils';

interface SalesPerformancePanelProps {
  currentUser: User;
  activeCompanyId: string | number | null;
  companyName: string;
  baseCurrencySymbol: string;
  baseCurrencyCode: string;
  salesOrders: SalesOrder[];
  orderPayments: OrderPayment[];
  stockItems: StockItem[];
  stores: Store[];
  branches: Branch[];
  customers: Customer[];
  sellerWallets: SellerWallet[];
  walletTransactions: WalletTransaction[];
  savedComparisons: SavedSalesComparison[];
  onSavedComparisonsChange: (next: SavedSalesComparison[]) => void;
  selectedBranchFilter?: string | number | null;
  selectedStoreFilter?: string | number | null;
}

const MODE_OPTIONS: Array<{ id: ComparisonMode; label: string }> = [
  { id: 'today_vs_yesterday', label: 'Today vs Yesterday' },
  { id: 'week_vs_last_week', label: 'This Week vs Last Week' },
  { id: 'month_vs_last_month', label: 'This Month vs Last Month' },
  { id: 'custom', label: 'Custom Range' },
  { id: 'branch_vs_branch', label: 'Branch vs Branch' },
  { id: 'store_vs_store', label: 'Store vs Store' },
];

export const SalesPerformancePanel: React.FC<SalesPerformancePanelProps> = ({
  currentUser,
  activeCompanyId,
  companyName,
  baseCurrencySymbol,
  baseCurrencyCode,
  salesOrders,
  orderPayments,
  stockItems,
  stores,
  branches,
  customers,
  savedComparisons,
  onSavedComparisonsChange,
  sellerWallets,
  walletTransactions,
  selectedBranchFilter,
  selectedStoreFilter,
}) => {
  const canonicalRole = normalizeRole(currentUser);
  const showComparison = canUserSeeSalesComparison(currentUser);
  const todayStr = useMemo(() => new Date().toISOString().split('T')[0], []);
  const yesterdayStr = useMemo(() => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().split('T')[0];
  }, []);

  // Enforce strict role-based hierarchy lock so Retailer/Store Admin/Branch Admin never peek outside scope
  const scopedFilter = useMemo(() => {
    const companyId =
      activeCompanyId != null && String(activeCompanyId) !== 'all'
        ? activeCompanyId
        : currentUser.companyId ?? null;

    if (canonicalRole === 'Store Admin' || canonicalRole === 'Retailer' || canonicalRole === 'Wholesaler') {
      const assignedStores = getUserAssignedStoreIds(currentUser);
      const lockedStoreId =
        selectedStoreFilter && selectedStoreFilter !== 'all' && assignedStores.some(s => sameId(s, selectedStoreFilter))
          ? selectedStoreFilter
          : assignedStores[0] ?? currentUser.storeId ?? null;
      return {
        companyId,
        branchId: currentUser.branchId ?? null,
        storeId: lockedStoreId,
      };
    }

    if (canonicalRole === 'Branch Administrator') {
      const assignedBranches = getUserAssignedBranchIds(currentUser);
      const lockedBranchId =
        selectedBranchFilter && selectedBranchFilter !== 'all' && assignedBranches.some(b => sameId(b, selectedBranchFilter))
          ? selectedBranchFilter
          : assignedBranches[0] ?? currentUser.branchId ?? null;
      const storeVal = selectedStoreFilter && selectedStoreFilter !== 'all' ? selectedStoreFilter : null;
      return {
        companyId,
        branchId: lockedBranchId,
        storeId: storeVal,
      };
    }

    return {
      companyId,
      branchId: selectedBranchFilter && selectedBranchFilter !== 'all' ? selectedBranchFilter : null,
      storeId: selectedStoreFilter && selectedStoreFilter !== 'all' ? selectedStoreFilter : null,
    };
  }, [activeCompanyId, canonicalRole, currentUser, selectedBranchFilter, selectedStoreFilter]);

  const [periodPreset, setPeriodPreset] = useState<'all' | 'today' | '7d' | 'month'>('all');
  const [comparisonMode, setComparisonMode] = useState<ComparisonMode>('today_vs_yesterday');
  const [primaryStart, setPrimaryStart] = useState<string>(todayStr);
  const [primaryEnd, setPrimaryEnd] = useState<string>(todayStr);
  const [compareStart, setCompareStart] = useState<string>(yesterdayStr);
  const [compareEnd, setCompareEnd] = useState<string>(yesterdayStr);
  const [leftUnitId, setLeftUnitId] = useState<string>('');
  const [rightUnitId, setRightUnitId] = useState<string>('');
  const [expandedRow, setExpandedRow] = useState<SalesUnitComparisonRow | null>(null);
  const [showStoreLedger, setShowStoreLedger] = useState<boolean>(false);
  const [isPopupOpen, setIsPopupOpen] = useState<boolean>(false);
  const [saveName, setSaveName] = useState<string>('');
  const [savingPreset, setSavingPreset] = useState<boolean>(false);
  const [saveFeedback, setSaveFeedback] = useState<string>('');

  useEffect(() => {
    if (!isPopupOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsPopupOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isPopupOpen]);

  // Load persisted saved comparisons for this user + company on mount / company switch
  useEffect(() => {
    if (!showComparison || !currentUser?.id || !scopedFilter.companyId) return;
    let cancelled = false;
    listSavedComparisonsApi(currentUser.id, scopedFilter.companyId).then(res => {
      if (!cancelled && res.ok && Array.isArray(res.data?.list)) {
        const mergedMap = new Map<string, SavedSalesComparison>();
        for (const c of savedComparisons || []) {
          if (c?.id) mergedMap.set(String(c.id), c);
        }
        for (const c of res.data.list) {
          if (c?.id) mergedMap.set(String(c.id), c);
        }
        onSavedComparisonsChange(Array.from(mergedMap.values()));
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id, scopedFilter.companyId, showComparison]);

  const summaryDates = useMemo(() => {
    if (periodPreset === 'today') return { startDate: todayStr, endDate: todayStr };
    if (periodPreset === '7d') {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() - 6);
      return { startDate: d.toISOString().split('T')[0], endDate: todayStr };
    }
    if (periodPreset === 'month') {
      const now = new Date();
      const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
      return { startDate: first.toISOString().split('T')[0], endDate: todayStr };
    }
    return { startDate: undefined, endDate: undefined };
  }, [periodPreset, todayStr]);

  const headlineMetrics = useMemo(
    () =>
      computeCashBasisSalesMetrics({
        salesOrders,
        orderPayments,
        stockItems,
        stores,
        branches,
        startDate: summaryDates.startDate,
        endDate: summaryDates.endDate,
        companyId: scopedFilter.companyId,
        branchId: scopedFilter.branchId,
        storeId: scopedFilter.storeId,
      }),
    [salesOrders, orderPayments, stockItems, stores, branches, summaryDates, scopedFilter]
  );

  const walletBreakdown = useMemo(
    () => computeWalletBreakdownBySource(walletTransactions, scopedFilter.companyId),
    [walletTransactions, scopedFilter.companyId]
  );

  const activeWallet = useMemo(
    () => sellerWallets.find(w => scopedFilter.companyId != null && sameId(w.companyId, scopedFilter.companyId)),
    [sellerWallets, scopedFilter.companyId]
  );

  const companyBranches = useMemo(
    () =>
      branches.filter(
        b =>
          !b.isDeleted &&
          (!scopedFilter.companyId || sameId(b.companyId, scopedFilter.companyId)) &&
          (!scopedFilter.branchId || sameId(b.id, scopedFilter.branchId))
      ),
    [branches, scopedFilter]
  );

  const companyStores = useMemo(
    () =>
      stores.filter(
        s =>
          !s.isDeleted &&
          (!scopedFilter.companyId ||
            sameId((s as any).companyId ?? (s as any).company_id, scopedFilter.companyId) ||
            companyBranches.some(b => sameId(b.id, s.branchId))) &&
          (!scopedFilter.branchId || sameId(s.branchId, scopedFilter.branchId))
      ),
    [stores, scopedFilter, companyBranches]
  );

  const comparisonRows = useMemo(() => {
    if (!showComparison) return [];
    const useDateBounds =
      comparisonMode === 'custom' ||
      comparisonMode === 'branch_vs_branch' ||
      comparisonMode === 'store_vs_store';
    return buildSalesComparisonRows({
      mode: comparisonMode,
      salesOrders,
      orderPayments,
      stockItems,
      stores,
      branches,
      companyId: scopedFilter.companyId,
      branchId: scopedFilter.branchId,
      storeId: scopedFilter.storeId,
      referenceDateStr: todayStr,
      primaryStart: useDateBounds ? (comparisonMode === 'custom' ? primaryStart : summaryDates.startDate) : undefined,
      primaryEnd: useDateBounds ? (comparisonMode === 'custom' ? primaryEnd : summaryDates.endDate) : undefined,
      compareStart: comparisonMode === 'custom' ? compareStart : undefined,
      compareEnd: comparisonMode === 'custom' ? compareEnd : undefined,
      leftUnitId: leftUnitId && rightUnitId ? leftUnitId : null,
      rightUnitId: leftUnitId && rightUnitId ? rightUnitId : null,
    });
  }, [
    showComparison,
    comparisonMode,
    salesOrders,
    orderPayments,
    stockItems,
    stores,
    branches,
    scopedFilter,
    todayStr,
    primaryStart,
    primaryEnd,
    compareStart,
    compareEnd,
    summaryDates,
    leftUnitId,
    rightUnitId,
  ]);

  const storeAttentionCount = useMemo(() => {
    if (!showComparison) return 0;
    const storeRows = buildSalesComparisonRows({
      mode: 'store_vs_store',
      salesOrders,
      orderPayments,
      stockItems,
      stores,
      branches,
      companyId: scopedFilter.companyId,
      branchId: scopedFilter.branchId,
      storeId: scopedFilter.storeId,
      referenceDateStr: todayStr,
    });
    return storeRows.filter((r) => r.metrics.revenue <= 0 || r.metrics.profit < 0 || r.metrics.outstanding > r.metrics.revenue).length;
  }, [showComparison, salesOrders, orderPayments, stockItems, stores, branches, scopedFilter, todayStr]);

  const userSavedPresets = useMemo(
    () => filterSavedComparisonsForUser(savedComparisons, currentUser?.id, scopedFilter.companyId),
    [savedComparisons, currentUser?.id, scopedFilter.companyId]
  );

  const formatMoney = (val: number) => {
    const num = Number(val) || 0;
    const prefix = num < 0 ? '-' : '';
    return `${prefix}${baseCurrencySymbol}${Math.abs(num).toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  };

  const customerNameById = (cid: string | number) => {
    const found = customers.find(c => sameId(c.id, cid));
    return found?.name || (cid === 0 || cid === 'walk-in' ? 'Walk-in Customer' : `Customer #${cid}`);
  };

  const handleSaveComparison = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!showComparison || !saveName.trim() || !scopedFilter.companyId) return;
    setSavingPreset(true);
    setSaveFeedback('');
    const payload = {
      userId: currentUser.id,
      companyId: String(scopedFilter.companyId),
      role: currentUser.role,
      name: saveName.trim(),
      mode: comparisonMode,
      primaryStart,
      primaryEnd,
      compareStart,
      compareEnd,
      leftUnitId: (comparisonMode === 'branch_vs_branch' || comparisonMode === 'store_vs_store') ? leftUnitId || null : null,
      rightUnitId: (comparisonMode === 'branch_vs_branch' || comparisonMode === 'store_vs_store') ? rightUnitId || null : null,
    };

    const res = await saveSalesComparisonApi(payload);
    const savedObj: SavedSalesComparison =
      res.ok && res.data?.comparison
        ? res.data.comparison
        : {
            id: `cmp_${Date.now()}`,
            userId: currentUser.id,
            companyId: String(scopedFilter.companyId),
            name: saveName.trim(),
            mode: comparisonMode,
            primaryStart,
            primaryEnd,
            compareStart,
            compareEnd,
            leftUnitId: payload.leftUnitId,
            rightUnitId: payload.rightUnitId,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };

    onSavedComparisonsChange([savedObj, ...savedComparisons.filter(c => String(c.id) !== String(savedObj.id))]);
    setSaveName('');
    setSaveFeedback('Comparison preset saved');
    setSavingPreset(false);
    setTimeout(() => setSaveFeedback(''), 3000);
  };

  const handleLoadComparison = (preset: SavedSalesComparison) => {
    setComparisonMode(preset.mode);
    if (preset.primaryStart) setPrimaryStart(preset.primaryStart);
    if (preset.primaryEnd) setPrimaryEnd(preset.primaryEnd);
    if (preset.compareStart) setCompareStart(preset.compareStart);
    if (preset.compareEnd) setCompareEnd(preset.compareEnd);
    if (preset.mode === 'branch_vs_branch' || preset.mode === 'store_vs_store') {
      setLeftUnitId(preset.leftUnitId ? String(preset.leftUnitId) : '');
      setRightUnitId(preset.rightUnitId ? String(preset.rightUnitId) : '');
    } else {
      setLeftUnitId('');
      setRightUnitId('');
    }
    setExpandedRow(null);
  };

  const handleDeleteComparison = async (id: string) => {
    await deleteSalesComparisonApi(id, currentUser.id);
    onSavedComparisonsChange(savedComparisons.filter(c => String(c.id) !== String(id)));
  };

  const availableModes = useMemo(() => {
    if (canonicalRole === 'Branch Administrator') {
      return MODE_OPTIONS.filter(m => m.id !== 'branch_vs_branch');
    }
    return MODE_OPTIONS;
  }, [canonicalRole]);

  const totalCashAndCredit = Math.max(0.01, headlineMetrics.revenue + headlineMetrics.outstanding);
  const posCashPct = Math.round((headlineMetrics.posCashCollected / totalCashAndCredit) * 100);
  const debtRepayPct = Math.round((headlineMetrics.debtRepaymentsCollected / totalCashAndCredit) * 100);
  const outstandingPct = Math.max(0, 100 - posCashPct - debtRepayPct);

  const renderTransactionTable = (rows: CashBasisTransactionRow[]) => {
    if (rows.length === 0) {
      return (
        <div className="py-8 text-center text-sm text-slate-500">
          No cash-basis transactions recorded in this period and scope.
        </div>
      );
    }
    return (
      <div className="overflow-x-auto max-h-80 overflow-y-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-left border-collapse text-xs">
          <thead className="bg-slate-50 sticky top-0 z-10 border-b border-slate-200 text-slate-600 uppercase tracking-wider">
            <tr>
              <th className="py-2.5 px-3 font-semibold">Date</th>
              <th className="py-2.5 px-3 font-semibold">Reference</th>
              <th className="py-2.5 px-3 font-semibold">Customer</th>
              <th className="py-2.5 px-3 font-semibold">Store / Branch</th>
              <th className="py-2.5 px-3 font-semibold">Type & Method</th>
              <th className="py-2.5 px-3 font-semibold text-right">Billed</th>
              <th className="py-2.5 px-3 font-semibold text-right">Cash Revenue</th>
              <th className="py-2.5 px-3 font-semibold text-right">COGS</th>
              <th className="py-2.5 px-3 font-semibold text-right">Cash Profit</th>
              <th className="py-2.5 px-3 font-semibold text-right">Outstanding</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map(tx => (
              <tr key={tx.id} className="hover:bg-slate-50/80 transition-colors">
                <td className="py-2 px-3 whitespace-nowrap font-medium text-slate-700 tabular-nums">{tx.date}</td>
                <td className="py-2 px-3 whitespace-nowrap font-semibold text-slate-900">{tx.reference}</td>
                <td className="py-2 px-3 whitespace-nowrap text-slate-700">{customerNameById(tx.customerId)}</td>
                <td className="py-2 px-3 whitespace-nowrap text-slate-600">
                  {tx.storeName} <span className="text-slate-400">/ {tx.branchName}</span>
                </td>
                <td className="py-2 px-3 whitespace-nowrap">
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium ${
                      tx.kind === 'debt_repayment'
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-sky-50 text-sky-700 border border-sky-200'
                    }`}
                  >
                    {tx.kind === 'debt_repayment' ? 'Debt Repayment' : 'POS Sale'} • {tx.paymentMethod}
                  </span>
                </td>
                <td className="py-2 px-3 text-right tabular-nums text-slate-600">{formatMoney(tx.billedAmount)}</td>
                <td className="py-2 px-3 text-right tabular-nums font-semibold text-emerald-700">{formatMoney(tx.cashCollected)}</td>
                <td className="py-2 px-3 text-right tabular-nums text-slate-600">{formatMoney(tx.cogs)}</td>
                <td className={`py-2 px-3 text-right tabular-nums font-semibold ${tx.profit >= 0 ? 'text-slate-900' : 'text-rose-600'}`}>
                  {formatMoney(tx.profit)}
                </td>
                <td className={`py-2 px-3 text-right tabular-nums ${tx.outstandingAmount > 0 ? 'text-amber-700 font-semibold' : 'text-slate-400'}`}>
                  {formatMoney(tx.outstandingAmount)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <div data-testid="sales-performance-panel" className="mb-6 flex justify-center">
      {/* Compact Dark Trigger Banner (Matches Screenshot Reference) */}
      <button
        type="button"
        data-testid="sales-performance-trigger"
        onClick={() => setIsPopupOpen(true)}
        className="group max-w-full inline-flex flex-wrap sm:flex-nowrap items-center gap-3 px-2.5 py-2 pl-2.5 rounded-full bg-slate-900 hover:bg-slate-800 text-white border border-slate-700/80 shadow-md hover:shadow-lg transition-all cursor-pointer"
      >
        <span className="w-8 h-8 rounded-full border border-amber-400/50 bg-amber-500/10 text-amber-400 flex items-center justify-center shrink-0">
          <BarChart3 className="w-4 h-4" />
        </span>

        {showComparison ? (
          <span className="text-xs font-semibold text-rose-300 whitespace-nowrap">
            {storeAttentionCount > 0
              ? `${storeAttentionCount} ${storeAttentionCount === 1 ? 'Store Needs Attention' : 'Stores Need Attention'}`
              : `${companyStores.length} Active ${companyStores.length === 1 ? 'Store' : 'Stores'}`}
          </span>
        ) : (
          <span className="text-xs font-semibold text-emerald-300 whitespace-nowrap tabular-nums">
            Cash {formatMoney(headlineMetrics.revenue)}
          </span>
        )}

        <span className="text-xs sm:text-sm font-bold text-white tracking-tight truncate max-w-[200px] sm:max-w-[260px]">
          {showComparison ? 'Sales Performance Comparison' : 'Sales Performance'}
        </span>

        <span className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-amber-400 group-hover:bg-amber-300 text-slate-950 font-bold text-xs whitespace-nowrap shrink-0 transition-colors">
          <span>{showComparison ? 'View Comparison' : 'View Performance'}</span>
          <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
        </span>
      </button>

      {/* Sales Performance Popup Modal */}
      {isPopupOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Sales Performance"
          data-testid="sales-performance-modal"
          onClick={() => setIsPopupOpen(false)}
          className="fixed inset-0 z-[95] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
        >
          <section
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-6xl max-h-[90vh] bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-y-auto animate-fade-in-slide-up"
          >
            {/* Sticky Modal Header Bar */}
            <div className="sticky top-0 z-20 px-5 py-4 border-b border-slate-200 bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 text-white flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center text-emerald-300">
                  <TrendingUp className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-base sm:text-lg font-bold tracking-tight">Sales Performance (Cash-Basis Only)</h2>
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-200 border border-emerald-400/30">
                      {baseCurrencyCode}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300">
                    {companyName} • Revenue = Cash Received + Debt Repayments (Unpaid Credit Excluded)
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2.5 flex-wrap">
                {/* Period Filter */}
                <div className="flex items-center gap-1 bg-slate-800/80 p-1 rounded-lg border border-slate-700">
                  {[
                    { id: 'today', label: 'Today' },
                    { id: '7d', label: '7 Days' },
                    { id: 'month', label: 'This Month' },
                    { id: 'all', label: 'All Time' },
                  ].map(p => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setPeriodPreset(p.id as any)}
                      className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        periodPreset === p.id
                          ? 'bg-emerald-500 text-white shadow-sm'
                          : 'text-slate-300 hover:text-white hover:bg-slate-700/70'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  data-testid="sales-performance-modal-close"
                  onClick={() => setIsPopupOpen(false)}
                  className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 transition-colors cursor-pointer"
                  title="Close Sales Performance"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

      {/* 7 Cash-Basis KPIs */}
      <div className="p-5 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 bg-slate-50/70 border-b border-slate-200">
        <div className="bg-white rounded-lg border border-emerald-200 p-3.5 shadow-2xs">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
            <span>Revenue (Cash)</span>
            <DollarSign className="w-3.5 h-3.5 text-emerald-500" />
          </div>
          <div data-testid="sp-revenue" className="mt-1.5 text-lg font-bold text-slate-900 tabular-nums">
            {formatMoney(headlineMetrics.revenue)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            POS {formatMoney(headlineMetrics.posCashCollected)} + Debt {formatMoney(headlineMetrics.debtRepaymentsCollected)}
          </div>
        </div>

        <div className="bg-white rounded-lg border border-slate-200 p-3.5 shadow-2xs">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <span>COGS (Full)</span>
            <Layers className="w-3.5 h-3.5 text-slate-400" />
          </div>
          <div data-testid="sp-cogs" className="mt-1.5 text-lg font-bold text-slate-900 tabular-nums">
            {formatMoney(headlineMetrics.cogs)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Full cost deducted on sale date</div>
        </div>

        <div className="bg-white rounded-lg border border-slate-200 p-3.5 shadow-2xs">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <span>Cash Profit</span>
            {headlineMetrics.profit >= 0 ? (
              <ArrowUpRight className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <ArrowDownRight className="w-3.5 h-3.5 text-rose-600" />
            )}
          </div>
          <div
            data-testid="sp-profit"
            className={`mt-1.5 text-lg font-bold tabular-nums ${
              headlineMetrics.profit >= 0 ? 'text-emerald-700' : 'text-rose-600'
            }`}
          >
            {formatMoney(headlineMetrics.profit)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Revenue − COGS</div>
        </div>

        <div className="bg-white rounded-lg border border-amber-200 p-3.5 shadow-2xs">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-amber-700">
            <span>Outstanding</span>
            <CreditCard className="w-3.5 h-3.5 text-amber-500" />
          </div>
          <div data-testid="sp-outstanding" className="mt-1.5 text-lg font-bold text-amber-700 tabular-nums">
            {formatMoney(headlineMetrics.outstanding)}
          </div>
          <div className="mt-1 text-[11px] text-amber-600">Unpaid credit (not revenue)</div>
        </div>

        <div className="bg-white rounded-lg border border-slate-200 p-3.5 shadow-2xs">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <span>Billed Total</span>
            <BarChart3 className="w-3.5 h-3.5 text-indigo-500" />
          </div>
          <div data-testid="sp-billed" className="mt-1.5 text-lg font-bold text-slate-900 tabular-nums">
            {formatMoney(headlineMetrics.billedTotal)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Revenue + Outstanding</div>
        </div>

        <div className="bg-white rounded-lg border border-slate-200 p-3.5 shadow-2xs">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Orders Count</div>
          <div data-testid="sp-orders-count" className="mt-1.5 text-lg font-bold text-slate-900 tabular-nums">
            {headlineMetrics.ordersCount.toLocaleString()}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Completed / Active orders</div>
        </div>

        <div className="bg-white rounded-lg border border-slate-200 p-3.5 shadow-2xs">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Avg Order Value</div>
          <div data-testid="sp-aov" className="mt-1.5 text-lg font-bold text-slate-900 tabular-nums">
            {formatMoney(headlineMetrics.averageOrderValue)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Cash revenue / order</div>
        </div>
      </div>

      {/* Cash vs Credit Collection Bar & Wallet Source Reconciliation Summary */}
      <div className="px-5 py-3 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
        <div className="flex-1 min-w-[260px]">
          <div className="flex items-center justify-between text-xs mb-1.5">
            <span className="font-medium text-slate-700">Cash Collection Mix vs Credit</span>
            <span className="text-slate-500 tabular-nums">
              POS Cash {posCashPct}% • Debt Repaid {debtRepayPct}% • Outstanding {outstandingPct}%
            </span>
          </div>
          <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
            <div className="bg-emerald-500 h-full transition-all" style={{ width: `${posCashPct}%` }} />
            <div className="bg-sky-500 h-full transition-all" style={{ width: `${debtRepayPct}%` }} />
            <div className="bg-amber-400 h-full transition-all" style={{ width: `${outstandingPct}%` }} />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          {showComparison && (
            <div className="px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 tabular-nums">
              <span className="font-semibold">Company Wallet Credits:</span>{' '}
              <span className="text-emerald-700 font-bold">
                {formatMoney(activeWallet?.totalEarned ?? walletBreakdown.totalCredits)}
              </span>{' '}
              <span className="text-slate-400">
                (Digital {formatMoney(walletBreakdown.posDigital)} + Shift Cash {formatMoney(walletBreakdown.posShiftCash)} + Debt{' '}
                {formatMoney(walletBreakdown.debtRepayment)})
              </span>
            </div>
          )}

          {!showComparison && (
            <button
              type="button"
              onClick={() => setShowStoreLedger(prev => !prev)}
              className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-medium inline-flex items-center gap-1.5"
            >
              {showStoreLedger ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              {showStoreLedger ? 'Hide Store Transactions' : `View Store Transactions (${headlineMetrics.transactions.length})`}
            </button>
          )}
        </div>
      </div>

      {/* Single-Store Role Store Ledger (Comparison banner completely hidden) */}
      {!showComparison && showStoreLedger && (
        <div className="p-5 bg-slate-50/50 animate-fade-in-slide-up">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-slate-400" />
              Assigned Store Cash-Basis Log (Newest First)
            </h3>
            <span className="text-xs text-slate-500">{headlineMetrics.transactions.length} records</span>
          </div>
          {renderTransactionTable(headlineMetrics.transactions)}
        </div>
      )}

      {/* COMPARISON BANNER + DRILLDOWN + SAVED PRESETS (Company Admin / Branch Admin / Super Admin ONLY) */}
      {showComparison && (
        <div data-testid="sales-comparison-banner" className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Performance Comparison & Drilldown</h3>
              <p className="text-xs text-slate-500">
                Click any row to inspect cash-basis transaction logs (sorted newest first).
              </p>
            </div>

            {/* Mode Buttons */}
            <div className="flex flex-wrap items-center gap-1.5">
              {availableModes.map(m => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setComparisonMode(m.id);
                    setExpandedRow(null);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    comparisonMode === m.id
                      ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {/* Custom Date Range or Branch/Store Pair Selectors */}
          {comparisonMode === 'custom' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-slate-50 p-3 rounded-lg border border-slate-200">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Calendar className="w-4 h-4 text-indigo-500" />
                <span className="font-semibold text-slate-700 w-24">Period A:</span>
                <input
                  type="date"
                  value={primaryStart}
                  onChange={e => setPrimaryStart(e.target.value)}
                  className="px-2 py-1 border border-slate-300 rounded bg-white text-slate-800"
                />
                <span className="text-slate-400">to</span>
                <input
                  type="date"
                  value={primaryEnd}
                  onChange={e => setPrimaryEnd(e.target.value)}
                  className="px-2 py-1 border border-slate-300 rounded bg-white text-slate-800"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Calendar className="w-4 h-4 text-slate-500" />
                <span className="font-semibold text-slate-700 w-24">Period B:</span>
                <input
                  type="date"
                  value={compareStart}
                  onChange={e => setCompareStart(e.target.value)}
                  className="px-2 py-1 border border-slate-300 rounded bg-white text-slate-800"
                />
                <span className="text-slate-400">to</span>
                <input
                  type="date"
                  value={compareEnd}
                  onChange={e => setCompareEnd(e.target.value)}
                  className="px-2 py-1 border border-slate-300 rounded bg-white text-slate-800"
                />
              </div>
            </div>
          )}

          {(comparisonMode === 'branch_vs_branch' || comparisonMode === 'store_vs_store') && (
            <div className="flex flex-wrap items-center gap-3 bg-slate-50 p-3 rounded-lg border border-slate-200 text-xs">
              <span className="font-semibold text-slate-700">
                {comparisonMode === 'branch_vs_branch' ? 'Filter Branch Pair:' : 'Filter Store Pair:'}
              </span>
              <select
                value={leftUnitId}
                onChange={e => setLeftUnitId(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white text-slate-800"
              >
                <option value="">All ({comparisonMode === 'branch_vs_branch' ? 'Branches' : 'Stores'})</option>
                {(comparisonMode === 'branch_vs_branch' ? companyBranches : companyStores).map(u => (
                  <option key={String(u.id)} value={String(u.id)}>
                    {u.name}
                  </option>
                ))}
              </select>
              <span className="text-slate-400 font-semibold">vs</span>
              <select
                value={rightUnitId}
                onChange={e => setRightUnitId(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white text-slate-800"
              >
                <option value="">All ({comparisonMode === 'branch_vs_branch' ? 'Branches' : 'Stores'})</option>
                {(comparisonMode === 'branch_vs_branch' ? companyBranches : companyStores).map(u => (
                  <option key={String(u.id)} value={String(u.id)}>
                    {u.name}
                  </option>
                ))}
              </select>
              {(leftUnitId || rightUnitId) && (
                <button
                  type="button"
                  onClick={() => {
                    setLeftUnitId('');
                    setRightUnitId('');
                  }}
                  className="text-indigo-600 hover:underline font-medium"
                >
                  Reset Pair
                </button>
              )}
            </div>
          )}

          {/* Save & Reload Comparison Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50/80 p-3 rounded-lg border border-slate-200">
            <form onSubmit={handleSaveComparison} className="flex flex-wrap items-center gap-2">
              <Bookmark className="w-4 h-4 text-indigo-600" />
              <input
                type="text"
                value={saveName}
                onChange={e => setSaveName(e.target.value)}
                placeholder="Name this comparison (e.g. Q4 Branch Benchmark)"
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white text-slate-900 w-64 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="submit"
                disabled={savingPreset || !saveName.trim()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold transition-colors"
              >
                <Save className="w-3.5 h-3.5" />
                {savingPreset ? 'Saving...' : 'Save Comparison'}
              </button>
              {saveFeedback && <span className="text-xs font-medium text-emerald-700">{saveFeedback}</span>}
            </form>

            {userSavedPresets.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 inline-flex items-center gap-1 mr-1">
                  <FolderOpen className="w-3.5 h-3.5" /> Saved:
                </span>
                {userSavedPresets.map(preset => (
                  <div
                    key={preset.id}
                    data-testid={`saved-comparison-${preset.id}`}
                    className="inline-flex items-center rounded-md border border-indigo-200 bg-indigo-50 text-indigo-800 text-xs overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => handleLoadComparison(preset)}
                      className="px-2.5 py-1 font-medium hover:bg-indigo-100 transition-colors"
                      title={`Load "${preset.name}"`}
                    >
                      {preset.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteComparison(preset.id)}
                      className="px-1.5 py-1 hover:bg-rose-100 hover:text-rose-700 border-l border-indigo-200 transition-colors"
                      title="Delete saved comparison"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Comparison Table */}
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-100/80 border-b border-slate-200 text-slate-600 uppercase tracking-wider">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Segment / Period</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Cash Revenue</th>
                  <th className="py-2.5 px-3 font-semibold text-right">COGS</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Cash Profit</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Outstanding</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Billed Total</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Orders</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Avg Order</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Drilldown</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {comparisonRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-6 text-center text-slate-500">
                      No matching branches or stores in this company scope.
                    </td>
                  </tr>
                ) : (
                  comparisonRows.map(row => {
                    const isSelected = expandedRow?.unitId === row.unitId;
                    return (
                      <tr
                        key={row.unitId}
                        onClick={() => setExpandedRow(isSelected ? null : row)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="py-3 px-3 font-semibold text-slate-900">{row.unitName}</td>
                        <td className="py-3 px-3 text-right tabular-nums font-bold text-emerald-700">
                          {formatMoney(row.metrics.revenue)}
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums text-slate-700">
                          {formatMoney(row.metrics.cogs)}
                        </td>
                        <td
                          className={`py-3 px-3 text-right tabular-nums font-semibold ${
                            row.metrics.profit >= 0 ? 'text-slate-900' : 'text-rose-600'
                          }`}
                        >
                          {formatMoney(row.metrics.profit)}
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums text-amber-700 font-medium">
                          {formatMoney(row.metrics.outstanding)}
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums text-slate-800">
                          {formatMoney(row.metrics.billedTotal)}
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums text-slate-700">
                          {row.metrics.ordersCount}
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums text-slate-700">
                          {formatMoney(row.metrics.averageOrderValue)}
                        </td>
                        <td className="py-3 px-3 text-right">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 font-semibold">
                            {row.metrics.transactions.length} txns
                            {isSelected ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Drilldown Drawer/Popup with Fade-In-Slide-Up */}
          {expandedRow && (
            <div
              data-testid="sales-drilldown-drawer"
              className="rounded-xl border border-indigo-200 bg-indigo-50/30 p-4 animate-fade-in-slide-up"
            >
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h4 className="text-sm font-bold text-slate-900">
                    Transaction Logs — {expandedRow.unitName}
                  </h4>
                  <p className="text-xs text-slate-600 tabular-nums">
                    Sorted Descending (Newest First) • Cash Revenue {formatMoney(expandedRow.metrics.revenue)} • Profit{' '}
                    {formatMoney(expandedRow.metrics.profit)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setExpandedRow(null)}
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-white hover:text-slate-800 border border-transparent hover:border-slate-200"
                  title="Close drilldown"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {renderTransactionTable(expandedRow.metrics.transactions)}
            </div>
          )}
        </div>
      )}
          </section>
        </div>
      )}
    </div>
  );
};
export default SalesPerformancePanel;
