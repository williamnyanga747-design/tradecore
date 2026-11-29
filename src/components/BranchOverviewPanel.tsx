import React, { useMemo } from 'react';
import {
  Building2, Store as StoreIcon, ArrowRightLeft, AlertTriangle, TrendingUp, Wallet, CheckCircle2
} from 'lucide-react';
import {
  Branch, Expense, PosShift, SalesOrder, StockItem, Store, User
} from '../types';
import { formatMoney } from '../utils/format';
import { sameId } from '../utils/idUtils';
import { getLowStockProductsForScope, getScopedStockQty, isProductRegisteredInStore } from '../utils/storeProductHelper';
import { canViewCostAndProfit, getUserAssignedBranchIds } from '../utils/rbacHelper';

interface BranchOverviewPanelProps {
  branches: Branch[];
  stores: Store[];
  salesOrders: SalesOrder[];
  expenses: Expense[];
  posShifts: PosShift[];
  stockItems: StockItem[];
  currentCompanyId: string | number | null;
  currentBranchId: string | number | null;
  currentUser: User | null;
  currency: string;
  exchangeRate: number;
  onSelectStoreContext?: (storeId: number, branchId: number) => void;
  onQuickTransferSuggestion?: (fromStoreId: number, toStoreId: number, productId: number) => void;
  t: (s: string) => string;
}

export default function BranchOverviewPanel({
  branches,
  stores,
  salesOrders,
  expenses,
  posShifts,
  stockItems,
  currentCompanyId,
  currentBranchId,
  currentUser,
  currency,
  exchangeRate,
  onSelectStoreContext,
  onQuickTransferSuggestion,
  t
}: BranchOverviewPanelProps) {
  const showProfit = canViewCostAndProfit(currentUser);
  const assignedBranchIds = getUserAssignedBranchIds(currentUser);

  const visibleBranches = useMemo(() => {
    return (branches || [])
      .filter(b => !b.isDeleted && (!currentCompanyId || sameId(b.companyId, currentCompanyId)))
      .filter(b => {
        if (assignedBranchIds.length > 0 && currentUser?.role === 'Branch Administrator') {
          return assignedBranchIds.some(bid => sameId(bid, b.id));
        }
        if (currentBranchId && currentUser?.role === 'Branch Administrator') {
          return sameId(b.id, currentBranchId);
        }
        return true;
      });
  }, [branches, currentCompanyId, currentBranchId, currentUser, assignedBranchIds]);

  const branchIdsSet = useMemo(() => new Set(visibleBranches.map(b => String(b.id))), [visibleBranches]);

  const visibleStores = useMemo(() => {
    return (stores || [])
      .filter(s => !s.isDeleted && branchIdsSet.has(String(s.branchId)));
  }, [stores, branchIdsSet]);

  const storeMetrics = useMemo(() => {
    return visibleStores.map(store => {
      const storeSales = (salesOrders || []).filter(
        so => !so.isDeleted && so.status !== 'Voided' && sameId(so.storeId, store.id)
      );
      const revenue = storeSales.reduce((s, so) => s + Number(so.total || 0), 0);
      const profit = storeSales.reduce((s, so) => s + Number(so.profit || 0), 0);
      const storeExpenses = (expenses || [])
        .filter(e => !e.isDeleted && e.status !== 'Rejected' && sameId(e.storeId, store.id))
        .reduce((s, e) => s + Number(e.amount || 0), 0);
      const lowStock = getLowStockProductsForScope(stockItems, { currentStoreId: store.id });
      const closedShifts = (posShifts || []).filter(
        sh => sameId(sh.storeId, store.id) && sh.status === 'Closed'
      );
      const unverifiedShortages = closedShifts.filter(
        sh => Math.abs(Number(sh.variance || 0)) > 0.01 && sh.verificationStatus !== 'Verified'
      );
      const netVariance = closedShifts.reduce((s, sh) => s + Number(sh.variance || 0), 0);
      const branchName = visibleBranches.find(b => sameId(b.id, store.branchId))?.name || '';

      return {
        store,
        branchName,
        orderCount: storeSales.length,
        revenue,
        profit,
        expenses: storeExpenses,
        lowStockCount: lowStock.length,
        unverifiedShortages: unverifiedShortages.length,
        netVariance
      };
    });
  }, [visibleStores, visibleBranches, salesOrders, expenses, stockItems, posShifts]);

  // Smart inter-store transfer suggestions for low-stock items registered in target store
  const transferSuggestions = useMemo(() => {
    if (visibleStores.length < 2) return [];
    const suggestions: Array<{
      productId: number;
      productName: string;
      toStore: Store;
      toQty: number;
      fromStore: Store;
      fromQty: number;
    }> = [];

    for (const target of visibleStores) {
      const lowItems = getLowStockProductsForScope(stockItems, { currentStoreId: target.id });
      for (const item of lowItems) {
        const toQty = getScopedStockQty(item, { currentStoreId: target.id });
        const surplusDonor = visibleStores
          .filter(s => !sameId(s.id, target.id) && isProductRegisteredInStore(item, s.id))
          .map(s => ({ store: s, qty: getScopedStockQty(item, { currentStoreId: s.id }) }))
          .filter(x => x.qty >= Math.max(5, Number(item.lowStockQty || 0) * 3))
          .sort((a, b) => b.qty - a.qty)[0];

        if (surplusDonor) {
          suggestions.push({
            productId: item.id,
            productName: item.name,
            toStore: target,
            toQty,
            fromStore: surplusDonor.store,
            fromQty: surplusDonor.qty
          });
        }
        if (suggestions.length >= 12) break;
      }
      if (suggestions.length >= 12) break;
    }
    return suggestions;
  }, [visibleStores, stockItems]);

  const totals = useMemo(() => ({
    revenue: storeMetrics.reduce((s, m) => s + m.revenue, 0),
    profit: storeMetrics.reduce((s, m) => s + m.profit, 0),
    expenses: storeMetrics.reduce((s, m) => s + m.expenses, 0),
    lowStock: storeMetrics.reduce((s, m) => s + m.lowStockCount, 0)
  }), [storeMetrics]);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-black text-slate-900 flex items-center gap-2">
          <Building2 className="w-5 h-5 text-brand" />
          <span>{t('Branch & Multi-Store Command Center')}</span>
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          {t('Compare store performance side-by-side, inspect drawer cash variances, and rebalance inventory across branch stores.')}
        </p>
      </div>

      {/* Totals */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
          <p className="text-[11px] font-bold uppercase text-slate-400">{t('Combined Store Revenue')}</p>
          <p className="text-2xl font-black text-slate-900 mt-1">{formatMoney(totals.revenue, currency, exchangeRate)}</p>
        </div>
        {showProfit && (
          <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
            <p className="text-[11px] font-bold uppercase text-slate-400">{t('Combined Gross Profit')}</p>
            <p className="text-2xl font-black text-emerald-600 mt-1">{formatMoney(totals.profit, currency, exchangeRate)}</p>
          </div>
        )}
        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
          <p className="text-[11px] font-bold uppercase text-slate-400">{t('Store Expenses')}</p>
          <p className="text-2xl font-black text-rose-600 mt-1">{formatMoney(totals.expenses, currency, exchangeRate)}</p>
        </div>
        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
          <p className="text-[11px] font-bold uppercase text-slate-400">{t('Total Low-Stock Alerts')}</p>
          <p className="text-2xl font-black text-amber-600 mt-1">{totals.lowStock}</p>
        </div>
      </div>

      {/* Store Comparison Matrix */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <h3 className="font-bold text-sm text-slate-800 flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-brand" />
            <span>{t('Store-by-Store Performance Matrix')}</span>
          </h3>
          <span className="text-xs text-slate-400 font-semibold">{storeMetrics.length} {storeMetrics.length === 1 ? t('Store') : t('Stores')}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-black">
              <tr>
                <th className="px-4 py-3">{t('Store')}</th>
                <th className="px-4 py-3">{t('Branch')}</th>
                <th className="px-4 py-3 text-center">{t('Orders')}</th>
                <th className="px-4 py-3 text-right">{t('Revenue')}</th>
                {showProfit && <th className="px-4 py-3 text-right">{t('Gross Profit')}</th>}
                <th className="px-4 py-3 text-right">{t('Expenses')}</th>
                <th className="px-4 py-3 text-center">{t('Low Stock')}</th>
                <th className="px-4 py-3 text-right">{t('Drawer Variance')}</th>
                <th className="px-4 py-3 text-right">{t('Focus')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {storeMetrics.map(m => (
                <tr key={m.store.id} className="hover:bg-slate-50/80">
                  <td className="px-4 py-3 font-bold text-slate-900 flex items-center gap-2">
                    <StoreIcon className="w-3.5 h-3.5 text-brand" />
                    <span>{m.store.name}</span>
                  </td>
                  <td className="px-4 py-3 text-slate-500">{m.branchName}</td>
                  <td className="px-4 py-3 text-center font-semibold">{m.orderCount}</td>
                  <td className="px-4 py-3 text-right font-black text-slate-900">{formatMoney(m.revenue, currency, exchangeRate)}</td>
                  {showProfit && (
                    <td className="px-4 py-3 text-right font-bold text-emerald-600">{formatMoney(m.profit, currency, exchangeRate)}</td>
                  )}
                  <td className="px-4 py-3 text-right font-semibold text-rose-600">{formatMoney(m.expenses, currency, exchangeRate)}</td>
                  <td className="px-4 py-3 text-center">
                    {m.lowStockCount > 0 ? (
                      <span className="inline-flex items-center gap-1 whitespace-nowrap px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold text-[10px]">
                        <span>{m.lowStockCount}</span>
                        <span>{t('Low')}</span>
                      </span>
                    ) : (
                      <span className="text-emerald-600 font-bold text-[10px]">{t('Healthy')}</span>
                    )}
                  </td>
                  <td className={`px-4 py-3 text-right font-bold ${m.netVariance < 0 ? 'text-rose-600' : m.netVariance > 0 ? 'text-blue-600' : 'text-emerald-600'}`}>
                    {formatMoney(m.netVariance, currency, exchangeRate)}
                    {m.unverifiedShortages > 0 && (
                      <span className="block text-[10px] text-amber-600 font-semibold">{m.unverifiedShortages} {t('unverified')}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {onSelectStoreContext && (
                      <button
                        type="button"
                        onClick={() => onSelectStoreContext(m.store.id, m.store.branchId)}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-brand hover:text-white text-slate-700 font-bold text-[11px] transition"
                      >
                        {t('Switch Here')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {storeMetrics.length === 0 && (
                <tr>
                  <td colSpan={showProfit ? 9 : 8} className="px-4 py-10 text-center text-slate-400">
                    {t('No stores available in this branch scope.')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Inter-Store Transfer Suggestions */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <h3 className="font-bold text-sm text-slate-800 flex items-center gap-2">
            <ArrowRightLeft className="w-4 h-4 text-emerald-600" />
            <span>{t('Smart Inter-Store Stock Transfer Suggestions')}</span>
          </h3>
          <span className="text-[11px] text-slate-400">{t('Balances registered low-stock items from surplus sister stores')}</span>
        </div>
        {transferSuggestions.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
            <span>{t('All registered stores are balanced or no cross-store surpluses detected.')}</span>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {transferSuggestions.map((sug, idx) => (
              <div key={idx} className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold text-slate-900">{sug.productName}</div>
                    <div className="text-[11px] text-slate-500">
                      <span className="text-rose-600 font-semibold">{sug.toStore.name}</span> ({t('Qty')}: {sug.toQty}) ←{' '}
                      <span className="text-emerald-700 font-semibold">{sug.fromStore.name}</span> ({t('Surplus Qty')}: {sug.fromQty})
                    </div>
                  </div>
                </div>
                {onQuickTransferSuggestion && (
                  <button
                    type="button"
                    onClick={() => onQuickTransferSuggestion(sug.fromStore.id, sug.toStore.id, sug.productId)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] shrink-0 flex items-center gap-1"
                  >
                    <Wallet className="w-3 h-3 hidden" />
                    <ArrowRightLeft className="w-3 h-3" />
                    <span>{t('Transfer Stock')}</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
