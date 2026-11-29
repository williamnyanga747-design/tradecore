import React, { useState, useMemo } from 'react';
import {
  RotateCcw, Plus, Search, Printer, X, CheckCircle2, AlertTriangle, PackageCheck
} from 'lucide-react';
import {
  Customer, SalesOrder, SalesReturn, SalesReturnItem, Settings, StockItem, Store, User
} from '../types';
import { formatMoney } from '../utils/format';
import { sameId } from '../utils/idUtils';
import { computeSalesReturnSummary } from '../utils/operationsHelper';
import { canProcessReturnsWithoutPin } from '../utils/rbacHelper';
import { handlePrintWithFallback } from '../utils/printHelper';
import ManagerPinModal from './ManagerPinModal';

interface ReturnsPanelProps {
  salesReturns: SalesReturn[];
  salesOrders: SalesOrder[];
  customers: Customer[];
  stockItems: StockItem[];
  stores: Store[];
  users: User[];
  settings: Settings;
  currentCompanyId: string | number | null;
  currentBranchId: string | number | null;
  currentStoreId: string | number | null;
  currentUser: User | null;
  currency: string;
  exchangeRate: number;
  onProcessSalesReturn: (payload: {
    order: SalesOrder;
    items: SalesReturnItem[];
    refundMethod: SalesReturn['refundMethod'];
    reason: string;
    approvedBy?: string;
  }) => { ok: boolean; error?: string; createdReturn?: SalesReturn };
  t: (s: string) => string;
}

export default function ReturnsPanel({
  salesReturns,
  salesOrders,
  customers,
  stockItems,
  stores,
  users,
  settings,
  currentCompanyId,
  currentBranchId,
  currentStoreId,
  currentUser,
  currency,
  exchangeRate,
  onProcessSalesReturn,
  t
}: ReturnsPanelProps) {
  const [search, setSearch] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [previewReturn, setPreviewReturn] = useState<SalesReturn | null>(null);

  // Create return modal state
  const [orderQuery, setOrderQuery] = useState('');
  const [selectedOrder, setSelectedOrder] = useState<SalesOrder | null>(null);
  const [returnQtyByProduct, setReturnQtyByProduct] = useState<Record<number, number>>({});
  const [conditionByProduct, setConditionByProduct] = useState<Record<number, 'Resellable' | 'Damaged'>>({});
  const [refundMethod, setRefundMethod] = useState<SalesReturn['refundMethod']>('Cash');
  const [returnReason, setReturnReason] = useState('');
  const [formError, setFormError] = useState('');
  const [pinModalOpen, setPinModalOpen] = useState(false);

  const visibleReturns = useMemo(() => {
    return (salesReturns || [])
      .filter(r => !currentCompanyId || sameId(r.companyId, currentCompanyId))
      .filter(r => !currentStoreId || sameId(r.storeId, currentStoreId))
      .filter(r => {
        if (!search.trim()) return true;
        const s = search.toLowerCase();
        return (
          r.creditNoteNumber.toLowerCase().includes(s) ||
          r.soNumber.toLowerCase().includes(s) ||
          (r.customerName || '').toLowerCase().includes(s) ||
          r.reason.toLowerCase().includes(s)
        );
      })
      .sort((a, b) => String(b.createdAt || b.date).localeCompare(String(a.createdAt || a.date)));
  }, [salesReturns, currentCompanyId, currentStoreId, search]);

  const eligibleOrders = useMemo(() => {
    return (salesOrders || [])
      .filter(so => !so.isDeleted && so.status !== 'Voided')
      .filter(so => !currentCompanyId || !so.companyId || sameId(so.companyId, currentCompanyId))
      .filter(so => !currentStoreId || sameId(so.storeId, currentStoreId))
      .filter(so => {
        if (!orderQuery.trim()) return true;
        const q = orderQuery.toLowerCase();
        const custName = customers.find(c => sameId(c.id, so.customerId))?.name || '';
        return so.soNumber.toLowerCase().includes(q) || custName.toLowerCase().includes(q);
      })
      .slice(0, 20);
  }, [salesOrders, customers, currentCompanyId, currentStoreId, orderQuery]);

  const alreadyReturnedMap = useMemo(() => {
    if (!selectedOrder) return {};
    const map: Record<string, number> = {};
    (salesReturns || [])
      .filter(r => sameId(r.orderId, selectedOrder.id))
      .forEach(r => {
        (r.items || []).forEach(it => {
          map[String(it.productId)] = (map[String(it.productId)] || 0) + Number(it.qty || 0);
        });
      });
    return map;
  }, [selectedOrder, salesReturns]);

  const stats = useMemo(() => {
    const totalRefunded = visibleReturns.reduce((s, r) => s + Number(r.totalRefund || 0), 0);
    const resellableUnits = visibleReturns.reduce(
      (s, r) => s + r.items.filter(i => i.condition === 'Resellable').reduce((a, b) => a + b.qty, 0),
      0
    );
    const damagedUnits = visibleReturns.reduce(
      (s, r) => s + r.items.filter(i => i.condition === 'Damaged').reduce((a, b) => a + b.qty, 0),
      0
    );
    return { count: visibleReturns.length, totalRefunded, resellableUnits, damagedUnits };
  }, [visibleReturns]);

  const selectOrderForReturn = (so: SalesOrder) => {
    setSelectedOrder(so);
    setReturnQtyByProduct({});
    const conds: Record<number, 'Resellable' | 'Damaged'> = {};
    (so.items || []).forEach(i => { conds[i.productId] = 'Resellable'; });
    setConditionByProduct(conds);
    const hasBalance = Number(so.balanceDue || 0) > 0.005;
    setRefundMethod(hasBalance ? 'Credit Adjustment' : 'Cash');
    setFormError('');
  };

  const buildDraftReturnItems = (): SalesReturnItem[] => {
    if (!selectedOrder) return [];
    return (selectedOrder.items || [])
      .filter(it => (returnQtyByProduct[it.productId] || 0) > 0)
      .map(it => {
        const qty = Number(returnQtyByProduct[it.productId] || 0);
        const prod = stockItems.find(p => sameId(p.id, it.productId));
        return {
          productId: it.productId,
          productName: prod?.name || `Product #${it.productId}`,
          qty,
          unitPrice: Number(it.price || 0),
          unitCost: Number(it.cost ?? prod?.purchasePrice ?? 0),
          totalRefund: Number((qty * Number(it.price || 0)).toFixed(2)),
          condition: conditionByProduct[it.productId] || 'Resellable'
        };
      });
  };

  const executeReturn = (approverName?: string) => {
    if (!selectedOrder) return;
    const draftItems = buildDraftReturnItems();
    const res = onProcessSalesReturn({
      order: selectedOrder,
      items: draftItems,
      refundMethod,
      reason: returnReason.trim() || 'Customer Return',
      approvedBy: approverName || currentUser?.name || currentUser?.username
    });
    if (!res.ok) {
      setFormError(res.error || t('Failed to process sales return.'));
      return;
    }
    setShowCreateModal(false);
    setSelectedOrder(null);
    setReturnReason('');
    if (res.createdReturn) {
      setPreviewReturn(res.createdReturn);
    }
  };

  const handleSubmitReturn = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (!selectedOrder) {
      setFormError(t('Select a sales order first.'));
      return;
    }
    const draftItems = buildDraftReturnItems();
    const check = computeSalesReturnSummary({
      order: selectedOrder,
      returnItems: draftItems,
      alreadyReturnedQtyByProduct: alreadyReturnedMap
    });
    if (!check.valid) {
      setFormError(check.error || t('Invalid return quantities.'));
      return;
    }
    if (!returnReason.trim()) {
      setFormError(t('Please enter a reason for this return / credit note.'));
      return;
    }

    if (!canProcessReturnsWithoutPin(currentUser)) {
      setPinModalOpen(true);
      return;
    }

    executeReturn(currentUser?.name || currentUser?.username);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-black text-slate-900 flex items-center gap-2">
            <RotateCcw className="w-5 h-5 text-brand" />
            <span>{t('Sales Returns & Credit Notes')}</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {t('Process partial/full invoice returns, restock resellable goods or quarantine damaged stock, and issue Credit Notes.')}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setShowCreateModal(true);
            setSelectedOrder(null);
            setOrderQuery('');
            setReturnReason('');
            setFormError('');
          }}
          className="px-4 py-2.5 bg-brand hover:bg-brand/90 text-white rounded-xl font-bold text-xs flex items-center gap-2 shadow-sm transition self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>{t('Process Return / Credit Note')}</span>
        </button>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{t('Credit Notes Issued')}</p>
          <p className="text-2xl font-black text-slate-900 mt-1">{stats.count}</p>
        </div>
        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{t('Total Refunded / Credited')}</p>
          <p className="text-2xl font-black text-rose-600 mt-1">{formatMoney(stats.totalRefunded, currency, exchangeRate)}</p>
        </div>
        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{t('Restocked vs Damaged Units')}</p>
          <p className="text-2xl font-black text-emerald-600 mt-1">
            {stats.resellableUnits} <span className="text-xs font-bold text-slate-400">/ {stats.damagedUnits} dmg</span>
          </p>
        </div>
      </div>

      {/* Search */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4">
        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('Search Credit Note #, Invoice #, customer, or reason...')}
            className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-brand outline-none"
          />
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-black">
              <tr>
                <th className="px-4 py-3">{t('Credit Note #')}</th>
                <th className="px-4 py-3">{t('Date')}</th>
                <th className="px-4 py-3">{t('Original Invoice')}</th>
                <th className="px-4 py-3">{t('Customer')}</th>
                <th className="px-4 py-3">{t('Returned Items')}</th>
                <th className="px-4 py-3">{t('Refund Method')}</th>
                <th className="px-4 py-3 text-right">{t('Refund Total')}</th>
                <th className="px-4 py-3">{t('Approved By')}</th>
                <th className="px-4 py-3 text-right">{t('Receipt')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleReturns.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-400">
                    {t('No sales returns recorded for this scope.')}
                  </td>
                </tr>
              ) : (
                visibleReturns.map(ret => (
                  <tr key={ret.id} className="hover:bg-slate-50/80">
                    <td className="px-4 py-3 font-black text-rose-700">{ret.creditNoteNumber}</td>
                    <td className="px-4 py-3 text-slate-600">{ret.date}</td>
                    <td className="px-4 py-3 font-bold text-slate-800">{ret.soNumber}</td>
                    <td className="px-4 py-3 font-semibold text-slate-700">{ret.customerName || 'Walk-in'}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {ret.items.map((it, i) => (
                        <div key={i} className="text-[11px]">
                          {it.productName} × {it.qty}{' '}
                          <span className={`font-bold ${it.condition === 'Resellable' ? 'text-emerald-600' : 'text-amber-600'}`}>
                            ({it.condition})
                          </span>
                        </div>
                      ))}
                    </td>
                    <td className="px-4 py-3">
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold text-[10px]">
                        {ret.refundMethod}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-black text-rose-600">
                      -{formatMoney(ret.totalRefund, currency, exchangeRate)}
                    </td>
                    <td className="px-4 py-3 text-[11px] text-slate-600">
                      <div>{ret.processedBy}</div>
                      {ret.approvedBy && ret.approvedBy !== ret.processedBy && (
                        <div className="text-[10px] text-emerald-700 font-bold">PIN: {ret.approvedBy}</div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setPreviewReturn(ret)}
                        className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
                        title={t('Print Credit Note')}
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Sales Return Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <h3 className="font-bold text-sm">{t('Process Sales Return & Issue Credit Note')}</h3>
              <button type="button" onClick={() => setShowCreateModal(false)} className="p-1 hover:bg-white/10 rounded-lg">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmitReturn} className="p-5 overflow-y-auto space-y-4">
              {formError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {!selectedOrder ? (
                <div className="space-y-3">
                  <label className="block text-xs font-bold text-slate-700">
                    {t('Step 1: Select Original Sales Order / Invoice')}
                  </label>
                  <input
                    type="text"
                    value={orderQuery}
                    onChange={(e) => setOrderQuery(e.target.value)}
                    placeholder={t('Search Invoice # (e.g. SO-...) or Customer name...')}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                  />
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl max-h-64 overflow-y-auto">
                    {eligibleOrders.map(so => {
                      const custName = customers.find(c => sameId(c.id, so.customerId))?.name || 'Walk-in';
                      const stName = stores.find(s => sameId(s.id, so.storeId))?.name || `Store #${so.storeId}`;
                      return (
                        <button
                          key={so.id}
                          type="button"
                          onClick={() => selectOrderForReturn(so)}
                          className="w-full text-left px-4 py-3 hover:bg-slate-50 flex items-center justify-between transition"
                        >
                          <div>
                            <div className="font-bold text-xs text-slate-900">{so.soNumber} — {custName}</div>
                            <div className="text-[11px] text-slate-500">{so.date} • {stName} • {so.items.length} items</div>
                          </div>
                          <div className="text-right">
                            <div className="font-black text-xs text-slate-900">{formatMoney(so.total, currency, exchangeRate)}</div>
                            <div className="text-[10px] text-slate-500">{so.paymentStatus || 'Paid'}</div>
                          </div>
                        </button>
                      );
                    })}
                    {eligibleOrders.length === 0 && (
                      <p className="p-6 text-center text-xs text-slate-400">{t('No matching sales orders found.')}</p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-xs">
                    <div>
                      <span className="font-black text-slate-900">{selectedOrder.soNumber}</span>
                      <span className="text-slate-500 ml-2">
                        ({customers.find(c => sameId(c.id, selectedOrder.customerId))?.name || 'Walk-in'} • {selectedOrder.date})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedOrder(null)}
                      className="text-brand font-bold hover:underline"
                    >
                      {t('Change Invoice')}
                    </button>
                  </div>

                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-100 text-slate-600 text-[10px] uppercase font-bold">
                        <tr>
                          <th className="px-3 py-2 text-left">{t('Product')}</th>
                          <th className="px-3 py-2 text-center">{t('Sold / Avail')}</th>
                          <th className="px-3 py-2 text-center w-24">{t('Return Qty')}</th>
                          <th className="px-3 py-2 text-center w-36">{t('Condition')}</th>
                          <th className="px-3 py-2 text-right">{t('Refund')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {selectedOrder.items.map(it => {
                          const prod = stockItems.find(p => sameId(p.id, it.productId));
                          const prevRet = alreadyReturnedMap[String(it.productId)] || 0;
                          const maxRet = Math.max(0, it.qty - prevRet);
                          const retQty = returnQtyByProduct[it.productId] || 0;
                          return (
                            <tr key={it.productId}>
                              <td className="px-3 py-2 font-semibold text-slate-800">{prod?.name || `#${it.productId}`}</td>
                              <td className="px-3 py-2 text-center text-slate-500">{it.qty} ({maxRet} left)</td>
                              <td className="px-3 py-2 text-center">
                                <input
                                  type="number"
                                  min={0}
                                  max={maxRet}
                                  value={retQty}
                                  onChange={(e) => {
                                    const val = Math.max(0, Math.min(maxRet, Math.floor(Number(e.target.value) || 0)));
                                    setReturnQtyByProduct(prev => ({ ...prev, [it.productId]: val }));
                                  }}
                                  className="w-16 text-center px-2 py-1 border border-slate-200 rounded-lg"
                                />
                              </td>
                              <td className="px-3 py-2 text-center">
                                <select
                                  value={conditionByProduct[it.productId] || 'Resellable'}
                                  onChange={(e) =>
                                    setConditionByProduct(prev => ({ ...prev, [it.productId]: e.target.value as 'Resellable' | 'Damaged' }))
                                  }
                                  className="px-2 py-1 border border-slate-200 rounded-lg text-xs"
                                >
                                  <option value="Resellable">{t('Resellable (Restock)')}</option>
                                  <option value="Damaged">{t('Damaged (Write-off)')}</option>
                                </select>
                              </td>
                              <td className="px-3 py-2 text-right font-bold text-rose-600">
                                {formatMoney(retQty * it.price, currency, exchangeRate)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">{t('Refund Method')}</label>
                      <select
                        value={refundMethod}
                        onChange={(e) => setRefundMethod(e.target.value as SalesReturn['refundMethod'])}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold"
                      >
                        <option value="Cash">{t('Cash Refund (Deduct from Drawer / Wallet)')}</option>
                        <option value="M-Pesa">{t('M-Pesa Refund')}</option>
                        <option value="Bank">{t('Bank Transfer Refund')}</option>
                        <option value="Credit Adjustment">{t('Reduce Customer Unpaid Debt Balance')}</option>
                        <option value="Store Credit">{t('Customer Store Credit')}</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">{t('Reason for Return')}</label>
                      <input
                        type="text"
                        value={returnReason}
                        onChange={(e) => setReturnReason(e.target.value)}
                        placeholder={t('e.g. Defective packaging / Wrong size delivered')}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                        required
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                    <div className="text-xs">
                      <span className="text-slate-500">{t('Total Credit Note Value')}:</span>{' '}
                      <strong className="text-base text-rose-600">
                        {formatMoney(
                          buildDraftReturnItems().reduce((s, i) => s + i.totalRefund, 0),
                          currency,
                          exchangeRate
                        )}
                      </strong>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setShowCreateModal(false)}
                        className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600"
                      >
                        {t('Cancel')}
                      </button>
                      <button
                        type="submit"
                        className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>{t('Issue Credit Note')}</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </form>
          </div>
        </div>
      )}

      {/* Printable Credit Note Preview */}
      {previewReturn && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden">
            <div className="px-5 py-3 bg-slate-900 text-white flex items-center justify-between no-print">
              <span className="font-bold text-sm flex items-center gap-1.5">
                <PackageCheck className="w-4 h-4 text-emerald-400" />
                {t('Credit Note')} — {previewReturn.creditNoteNumber}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handlePrintWithFallback()}
                  className="px-3 py-1 rounded-lg bg-brand text-white text-xs font-bold flex items-center gap-1"
                >
                  <Printer className="w-3.5 h-3.5" /> {t('Print')}
                </button>
                <button type="button" onClick={() => setPreviewReturn(null)} className="p-1 hover:bg-white/10 rounded">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-6 space-y-4 text-xs">
              <div className="flex justify-between border-b border-slate-200 pb-3">
                <div>
                  <h4 className="text-base font-black text-rose-700">{t('CREDIT NOTE / RETURN RECEIPT')}</h4>
                  <p className="font-bold text-slate-700">{previewReturn.creditNoteNumber}</p>
                </div>
                <div className="text-right text-slate-600">
                  <div>{t('Date')}: <strong>{previewReturn.date}</strong></div>
                  <div>{t('Ref Invoice')}: <strong>{previewReturn.soNumber}</strong></div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 text-slate-700">
                <div>{t('Customer')}: <strong>{previewReturn.customerName}</strong></div>
                <div>{t('Refund Method')}: <strong>{previewReturn.refundMethod}</strong></div>
                <div className="col-span-2">{t('Reason')}: <strong>{previewReturn.reason}</strong></div>
              </div>
              <table className="w-full border border-slate-200 rounded-lg overflow-hidden">
                <thead className="bg-slate-100 text-[10px] uppercase font-bold text-slate-600">
                  <tr>
                    <th className="px-3 py-2 text-left">{t('Item')}</th>
                    <th className="px-3 py-2 text-center">{t('Qty')}</th>
                    <th className="px-3 py-2 text-center">{t('Condition')}</th>
                    <th className="px-3 py-2 text-right">{t('Credit')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {previewReturn.items.map((it, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-2 font-semibold">{it.productName}</td>
                      <td className="px-3 py-2 text-center">{it.qty}</td>
                      <td className="px-3 py-2 text-center">{it.condition}</td>
                      <td className="px-3 py-2 text-right font-bold">{formatMoney(it.totalRefund, currency, exchangeRate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex justify-between items-center pt-2 border-t border-slate-200">
                <span className="text-[11px] text-slate-500">
                  {t('Processed by')}: {previewReturn.processedBy}
                  {previewReturn.approvedBy ? ` (Approved: ${previewReturn.approvedBy})` : ''}
                </span>
                <span className="text-base font-black text-rose-700">
                  -{formatMoney(previewReturn.totalRefund, currency, exchangeRate)}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      <ManagerPinModal
        isOpen={pinModalOpen}
        title="Supervisor Approval for Return"
        reason="Returning sold items or adjusting receivables requires Supervisor / Manager PIN authorization."
        capability="return"
        companyId={currentCompanyId}
        branchId={currentBranchId}
        storeId={selectedOrder?.storeId ?? currentStoreId}
        users={users}
        settings={settings}
        onCancel={() => setPinModalOpen(false)}
        onAuthorized={(approver) => {
          setPinModalOpen(false);
          executeReturn(approver.approverName);
        }}
        t={t}
      />
    </div>
  );
}
