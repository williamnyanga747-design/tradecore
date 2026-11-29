import React, { useState, useMemo } from 'react';
import {
  ClipboardCheck, Plus, CheckCircle2, XCircle, Send, Eye, X, AlertCircle
} from 'lucide-react';
import { StockItem, StocktakeItemCount, StocktakeSession, Store, User } from '../types';
import { formatMoney } from '../utils/format';
import { sameId } from '../utils/idUtils';
import { filterProductsForStoreScope, getScopedStockQty } from '../utils/storeProductHelper';
import { computeStocktakeVariances } from '../utils/operationsHelper';
import { canViewCostAndProfit, isManagerialRole } from '../utils/rbacHelper';

interface StocktakePanelProps {
  stocktakes: StocktakeSession[];
  stockItems: StockItem[];
  stores: Store[];
  currentCompanyId: string | number | null;
  currentBranchId: string | number | null;
  currentStoreId: string | number | null;
  currentUser: User | null;
  currency: string;
  exchangeRate: number;
  onSaveStocktake: (session: StocktakeSession) => void;
  onApproveStocktake: (sessionId: string) => void;
  onRejectStocktake: (sessionId: string) => void;
  t: (s: string) => string;
}

const STATUS_STYLE: Record<StocktakeSession['status'], string> = {
  Draft: 'bg-slate-100 text-slate-700 border-slate-200',
  Submitted: 'bg-amber-50 text-amber-800 border-amber-200',
  Approved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Rejected: 'bg-rose-50 text-rose-700 border-rose-200'
};

export default function StocktakePanel({
  stocktakes,
  stockItems,
  stores,
  currentCompanyId,
  currentBranchId,
  currentStoreId,
  currentUser,
  currency,
  exchangeRate,
  onSaveStocktake,
  onApproveStocktake,
  onRejectStocktake,
  t
}: StocktakePanelProps) {
  const showFinancialCost = canViewCostAndProfit(currentUser);
  const canApprove = isManagerialRole(currentUser);

  const companyStores = useMemo(
    () => stores.filter(s => !s.isDeleted && (!currentCompanyId || sameId((s as any).companyId, currentCompanyId))),
    [stores, currentCompanyId]
  );

  const [showBuilder, setShowBuilder] = useState(false);
  const [inspectSession, setInspectSession] = useState<StocktakeSession | null>(null);
  const [formStoreId, setFormStoreId] = useState<number>(Number(currentStoreId || companyStores[0]?.id || 1));
  const [physicalByProduct, setPhysicalByProduct] = useState<Record<number, number>>({});
  const [reasonByProduct, setReasonByProduct] = useState<Record<number, StocktakeItemCount['reason']>>({});
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState('');

  const visibleSessions = useMemo(() => {
    return (stocktakes || [])
      .filter(s => !currentCompanyId || sameId(s.companyId, currentCompanyId))
      .filter(s => !currentStoreId || sameId(s.storeId, currentStoreId))
      .sort((a, b) => String(b.createdAt || b.date).localeCompare(String(a.createdAt || a.date)));
  }, [stocktakes, currentCompanyId, currentStoreId]);

  const storeProducts = useMemo(() => {
    const compFiltered = stockItems.filter(p => !p.isDeleted && (!currentCompanyId || !p.companyId || sameId(p.companyId, currentCompanyId)));
    return filterProductsForStoreScope(compFiltered, {
      currentStoreId: formStoreId || currentStoreId,
      activeStoreIds: companyStores.map(s => s.id)
    });
  }, [stockItems, currentCompanyId, formStoreId, currentStoreId, companyStores]);

  const openNewStocktake = (targetStoreId?: number) => {
    const sid = Number(targetStoreId || currentStoreId || companyStores[0]?.id || 1);
    setFormStoreId(sid);
    const compFiltered = stockItems.filter(p => !p.isDeleted && (!currentCompanyId || !p.companyId || sameId(p.companyId, currentCompanyId)));
    const prods = filterProductsForStoreScope(compFiltered, { currentStoreId: sid });
    const initCounts: Record<number, number> = {};
    const initReasons: Record<number, StocktakeItemCount['reason']> = {};
    prods.forEach(p => {
      initCounts[p.id] = getScopedStockQty(p, { currentStoreId: sid });
      initReasons[p.id] = 'Matched';
    });
    setPhysicalByProduct(initCounts);
    setReasonByProduct(initReasons);
    setNotes('');
    setFormError('');
    setShowBuilder(true);
  };

  const draftPreview = useMemo(() => {
    const raw = storeProducts.map(p => {
      const sp = p.storePrices ? (p.storePrices as any)[formStoreId] : undefined;
      const sysQty = getScopedStockQty(p, { currentStoreId: formStoreId });
      return {
        productId: p.id,
        productName: p.name,
        productCode: p.code,
        systemQty: sysQty,
        physicalQty: physicalByProduct[p.id] ?? sysQty,
        unitCost: Number(sp?.purchasePrice ?? p.purchasePrice ?? 0),
        reason: reasonByProduct[p.id] || 'Count Correction'
      };
    });
    return computeStocktakeVariances(raw);
  }, [storeProducts, formStoreId, physicalByProduct, reasonByProduct]);

  const handleSaveSession = (submitForApproval: boolean) => {
    setFormError('');
    if (!currentCompanyId) {
      setFormError(t('No active company selected.'));
      return;
    }
    if (draftPreview.items.length === 0) {
      setFormError(t('No store-registered products available to count in this store.'));
      return;
    }

    const stObj = stores.find(s => sameId(s.id, formStoreId));
    const nowIso = new Date().toISOString();
    const todayStr = nowIso.split('T')[0];

    const refNo = `STK-${todayStr.replace(/-/g, '')}-${Math.floor(100 + Math.random() * 900)}`;
    const session: StocktakeSession = {
      id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sessionNumber: refNo,
      referenceNo: refNo,
      companyId: currentCompanyId,
      branchId: stObj?.branchId ?? currentBranchId ?? null,
      storeId: formStoreId,
      storeName: stObj?.name,
      date: todayStr,
      status: submitForApproval ? 'Submitted' : 'Draft',
      items: draftPreview.items,
      discrepancyCount: draftPreview.discrepancyCount,
      totalVarianceValue: draftPreview.totalVarianceValue,
      countedBy: currentUser?.name || currentUser?.username || 'Staff',
      countedAt: nowIso,
      notes: notes.trim(),
      createdAt: nowIso
    };

    onSaveStocktake(session);
    setShowBuilder(false);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-black text-slate-900 flex items-center gap-2">
            <ClipboardCheck className="w-5 h-5 text-brand" />
            <span>{t('Physical Stocktake & Cycle Count')}</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {t('Count store-registered items independently per store, calculate shrinkage/surplus variances, and post manager-approved adjustments.')}
          </p>
        </div>
        <button
          type="button"
          onClick={() => openNewStocktake()}
          className="px-4 py-2.5 bg-brand hover:bg-brand/90 text-white rounded-xl font-bold text-xs flex items-center gap-2 shadow-sm transition self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>{t('Start New Stocktake')}</span>
        </button>
      </div>

      {/* Sessions Table */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-black">
              <tr>
                <th className="px-4 py-3">{t('Reference #')}</th>
                <th className="px-4 py-3">{t('Date')}</th>
                <th className="px-4 py-3">{t('Store')}</th>
                <th className="px-4 py-3">{t('Counted By')}</th>
                <th className="px-4 py-3 text-center">{t('Discrepancies')}</th>
                {showFinancialCost && <th className="px-4 py-3 text-right">{t('Net Variance Impact')}</th>}
                <th className="px-4 py-3">{t('Status')}</th>
                <th className="px-4 py-3 text-right">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleSessions.length === 0 ? (
                <tr>
                  <td colSpan={showFinancialCost ? 8 : 7} className="px-4 py-10 text-center text-slate-400">
                    {t('No physical stocktake sessions recorded yet.')}
                  </td>
                </tr>
              ) : (
                visibleSessions.map(sess => {
                  const stName = stores.find(s => sameId(s.id, sess.storeId))?.name || `Store #${sess.storeId}`;
                  const discCount = sess.items.filter(i => Math.abs(i.varianceQty) > 0.0001).length;
                  return (
                    <tr key={sess.id} className="hover:bg-slate-50/80">
                      <td className="px-4 py-3 font-black text-slate-900">{sess.referenceNo}</td>
                      <td className="px-4 py-3 text-slate-600">{sess.date}</td>
                      <td className="px-4 py-3 font-semibold text-slate-700">{stName}</td>
                      <td className="px-4 py-3 text-slate-600">{sess.countedBy}</td>
                      <td className="px-4 py-3 text-center">
                        <span className={`font-bold ${discCount > 0 ? 'text-amber-700' : 'text-emerald-600'}`}>
                          {discCount} / {sess.items.length}
                        </span>
                      </td>
                      {showFinancialCost && (
                        <td className={`px-4 py-3 text-right font-black ${sess.totalVarianceValue < 0 ? 'text-rose-600' : sess.totalVarianceValue > 0 ? 'text-emerald-600' : 'text-slate-600'}`}>
                          {formatMoney(sess.totalVarianceValue, currency, exchangeRate)}
                        </td>
                      )}
                      <td className="px-4 py-3">
                        <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${STATUS_STYLE[sess.status]}`}>
                          {t(sess.status)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setInspectSession(sess)}
                            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
                            title={t('Inspect Count Sheet')}
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          {sess.status === 'Draft' && (
                            <button
                              type="button"
                              onClick={() => onSaveStocktake({ ...sess, status: 'Submitted' })}
                              className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] flex items-center gap-1"
                            >
                              <Send className="w-3 h-3" /> {t('Submit')}
                            </button>
                          )}
                          {sess.status === 'Submitted' && canApprove && (
                            <>
                              <button
                                type="button"
                                onClick={() => onApproveStocktake(sess.id)}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] flex items-center gap-1"
                              >
                                <CheckCircle2 className="w-3 h-3" /> {t('Approve & Adjust Stock')}
                              </button>
                              <button
                                type="button"
                                onClick={() => onRejectStocktake(sess.id)}
                                className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50"
                                title={t('Reject')}
                              >
                                <XCircle className="w-4 h-4" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Start Stocktake Modal */}
      {showBuilder && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <h3 className="font-bold text-sm">{t('New Store Physical Stocktake Sheet')}</h3>
              <button type="button" onClick={() => setShowBuilder(false)} className="p-1 hover:bg-white/10 rounded-lg">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4">
              {formError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">{t('Target Store')}</label>
                  <select
                    value={formStoreId}
                    onChange={(e) => {
                      const nextSid = Number(e.target.value);
                      openNewStocktake(nextSid);
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold"
                  >
                    {companyStores.map(s => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">{t('Audit Notes')}</label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder={t('e.g. Monthly cycle count or end-of-quarter audit')}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                  />
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 text-slate-600 text-[10px] uppercase font-bold">
                    <tr>
                      <th className="px-3 py-2 text-left">{t('Store Product')}</th>
                      <th className="px-3 py-2 text-center">{t('System Qty')}</th>
                      <th className="px-3 py-2 text-center w-28">{t('Physical Count')}</th>
                      <th className="px-3 py-2 text-center">{t('Variance')}</th>
                      <th className="px-3 py-2">{t('Reason')}</th>
                      {showFinancialCost && <th className="px-3 py-2 text-right">{t('Value Impact')}</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {draftPreview.items.map(it => (
                      <tr key={it.productId}>
                        <td className="px-3 py-2 font-semibold text-slate-800">{it.productName}</td>
                        <td className="px-3 py-2 text-center font-bold text-slate-600">{it.systemQty}</td>
                        <td className="px-3 py-2 text-center">
                          <input
                            type="number"
                            min={0}
                            value={physicalByProduct[it.productId] ?? it.systemQty}
                            onChange={(e) =>
                              setPhysicalByProduct(prev => ({
                                ...prev,
                                [it.productId]: Math.max(0, Number(e.target.value) || 0)
                              }))
                            }
                            className="w-20 text-center px-2 py-1 border border-slate-200 rounded-lg font-bold"
                          />
                        </td>
                        <td className={`px-3 py-2 text-center font-black ${it.varianceQty < 0 ? 'text-rose-600' : it.varianceQty > 0 ? 'text-emerald-600' : 'text-slate-400'}`}>
                          {it.varianceQty > 0 ? `+${it.varianceQty}` : it.varianceQty}
                        </td>
                        <td className="px-3 py-2">
                          <select
                            disabled={it.varianceQty === 0}
                            value={reasonByProduct[it.productId] || 'Count Correction'}
                            onChange={(e) =>
                              setReasonByProduct(prev => ({ ...prev, [it.productId]: e.target.value as StocktakeItemCount['reason'] }))
                            }
                            className="px-2 py-1 border border-slate-200 rounded-lg text-xs disabled:opacity-50"
                          >
                            <option value="Matched">{t('Matched')}</option>
                            <option value="Count Correction">{t('Count Correction')}</option>
                            <option value="Damaged">{t('Damaged')}</option>
                            <option value="Expired">{t('Expired')}</option>
                            <option value="Theft / Shrinkage">{t('Theft / Shrinkage')}</option>
                          </select>
                        </td>
                        {showFinancialCost && (
                          <td className={`px-3 py-2 text-right font-bold ${it.varianceValue < 0 ? 'text-rose-600' : 'text-slate-700'}`}>
                            {formatMoney(it.varianceValue, currency, exchangeRate)}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <div className="text-xs text-slate-600">
                  {t('Discrepancies')}: <strong>{draftPreview.discrepancyCount}</strong>
                  {showFinancialCost && (
                    <>
                      {' '}• {t('Net Variance Impact')}:{' '}
                      <strong className={draftPreview.totalVarianceValue < 0 ? 'text-rose-600' : 'text-emerald-700'}>
                        {formatMoney(draftPreview.totalVarianceValue, currency, exchangeRate)}
                      </strong>
                    </>
                  )}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleSaveSession(false)}
                    className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50"
                  >
                    {t('Save Draft')}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSaveSession(true)}
                    className="px-5 py-2 rounded-xl bg-brand hover:bg-brand/90 text-white text-xs font-bold flex items-center gap-1.5"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{t('Submit for Approval')}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Inspect Count Sheet Modal */}
      {inspectSession && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <h3 className="font-bold text-sm">{t('Stocktake Details')} — {inspectSession.referenceNo}</h3>
              <button type="button" onClick={() => setInspectSession(null)} className="p-1 hover:bg-white/10 rounded-lg">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
                <div><span className="text-slate-400 block">{t('Date')}</span><strong>{inspectSession.date}</strong></div>
                <div><span className="text-slate-400 block">{t('Counted By')}</span><strong>{inspectSession.countedBy}</strong></div>
                <div><span className="text-slate-400 block">{t('Status')}</span><strong>{inspectSession.status}</strong></div>
                <div><span className="text-slate-400 block">{t('Approved By')}</span><strong>{inspectSession.approvedBy || '—'}</strong></div>
              </div>
              <table className="w-full border border-slate-200 rounded-xl overflow-hidden">
                <thead className="bg-slate-100 text-[10px] uppercase font-bold text-slate-600">
                  <tr>
                    <th className="px-3 py-2 text-left">{t('Product')}</th>
                    <th className="px-3 py-2 text-center">{t('System')}</th>
                    <th className="px-3 py-2 text-center">{t('Physical')}</th>
                    <th className="px-3 py-2 text-center">{t('Variance')}</th>
                    <th className="px-3 py-2">{t('Reason')}</th>
                    {showFinancialCost && <th className="px-3 py-2 text-right">{t('Impact')}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {inspectSession.items.map((it, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-2 font-semibold">{it.productName}</td>
                      <td className="px-3 py-2 text-center">{it.systemQty}</td>
                      <td className="px-3 py-2 text-center font-bold">{it.physicalQty}</td>
                      <td className={`px-3 py-2 text-center font-black ${it.varianceQty < 0 ? 'text-rose-600' : it.varianceQty > 0 ? 'text-emerald-600' : 'text-slate-500'}`}>
                        {it.varianceQty > 0 ? `+${it.varianceQty}` : it.varianceQty}
                      </td>
                      <td className="px-3 py-2">{it.reason}</td>
                      {showFinancialCost && (
                        <td className="px-3 py-2 text-right font-bold">{formatMoney(it.varianceValue, currency, exchangeRate)}</td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
