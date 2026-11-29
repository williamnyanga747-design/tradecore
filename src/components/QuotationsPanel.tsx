import React, { useState, useMemo } from 'react';
import {
  FileText, Plus, Search, ArrowRightLeft, Printer, CheckCircle2,
  Trash2, X, Calendar, UserCheck, Package, AlertCircle
} from 'lucide-react';
import {
  Customer, Quotation, QuotationItem, QuotationStatus, Settings, StockItem, Store, User
} from '../types';
import { formatMoney } from '../utils/format';
import { sameId } from '../utils/idUtils';
import { filterProductsForStoreScope, getScopedStockQty } from '../utils/storeProductHelper';
import { calculateBulkTierPrice } from '../utils/operationsHelper';
import { handlePrintWithFallback } from '../utils/printHelper';

interface QuotationsPanelProps {
  quotations: Quotation[];
  customers: Customer[];
  stockItems: StockItem[];
  stores: Store[];
  currentCompanyId: string | number | null;
  currentBranchId: string | number | null;
  currentStoreId: string | number | null;
  currentUser: User | null;
  settings: Settings;
  currency: string;
  exchangeRate: number;
  onSaveQuotation: (q: Quotation) => void;
  onDeleteQuotation?: (id: string) => void;
  onConvertQuotationToSO: (
    q: Quotation,
    opts: { paymentMethod: 'Cash' | 'M-Pesa' | 'Bank' | 'Card' | 'Credit'; amountPaidNow: number; reference?: string }
  ) => { ok: boolean; error?: string; soNumber?: string };
  t: (s: string) => string;
}

const STATUS_BADGE: Record<QuotationStatus, string> = {
  Draft: 'bg-slate-100 text-slate-700 border-slate-200',
  Sent: 'bg-blue-50 text-blue-700 border-blue-200',
  Accepted: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Approved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Converted: 'bg-purple-50 text-purple-700 border-purple-200',
  Expired: 'bg-amber-50 text-amber-800 border-amber-200',
  Rejected: 'bg-rose-50 text-rose-700 border-rose-200',
  Cancelled: 'bg-rose-50 text-rose-700 border-rose-200'
};

export default function QuotationsPanel({
  quotations,
  customers,
  stockItems,
  stores,
  currentCompanyId,
  currentBranchId,
  currentStoreId,
  currentUser,
  currency,
  exchangeRate,
  onSaveQuotation,
  onDeleteQuotation,
  onConvertQuotationToSO,
  t
}: QuotationsPanelProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [showBuilder, setShowBuilder] = useState(false);
  const [editingQuote, setEditingQuote] = useState<Quotation | null>(null);
  const [previewQuote, setPreviewQuote] = useState<Quotation | null>(null);
  const [convertTarget, setConvertTarget] = useState<Quotation | null>(null);
  const [convertPaymentMethod, setConvertPaymentMethod] = useState<'Cash' | 'M-Pesa' | 'Bank' | 'Card' | 'Credit'>('Credit');
  const [convertPaidAmount, setConvertPaidAmount] = useState<string>('0');
  const [convertRef, setConvertRef] = useState('');
  const [convertError, setConvertError] = useState('');

  // Builder state
  const companyStores = useMemo(
    () => stores.filter(s => !s.isDeleted && (!currentCompanyId || sameId((s as any).companyId, currentCompanyId))),
    [stores, currentCompanyId]
  );
  const defaultStoreId = Number(currentStoreId || companyStores[0]?.id || 1);
  const [formStoreId, setFormStoreId] = useState<number>(defaultStoreId);
  const [formCustomerId, setFormCustomerId] = useState<number | ''>('');
  const [formPriceType, setFormPriceType] = useState<'Retail' | 'Wholesale' | 'Preferred'>('Wholesale');
  const [formValidUntil, setFormValidUntil] = useState<string>(
    new Date(Date.now() + 14 * 86400000).toISOString().split('T')[0]
  );
  const [formNotes, setFormNotes] = useState('');
  const [formStatus, setFormStatus] = useState<QuotationStatus>('Sent');
  const [formItems, setFormItems] = useState<QuotationItem[]>([]);
  const [itemSearch, setItemSearch] = useState('');
  const [formError, setFormError] = useState('');

  const scopedCustomers = useMemo(
    () => customers.filter(c => !c.isDeleted && (!currentCompanyId || !c.companyId || sameId(c.companyId, currentCompanyId))),
    [customers, currentCompanyId]
  );

  const scopedProducts = useMemo(() => {
    const compFiltered = stockItems.filter(p => !p.isDeleted && (!currentCompanyId || !p.companyId || sameId(p.companyId, currentCompanyId)));
    return filterProductsForStoreScope(compFiltered, {
      currentStoreId: formStoreId || currentStoreId,
      activeStoreIds: companyStores.map(s => s.id)
    });
  }, [stockItems, currentCompanyId, formStoreId, currentStoreId, companyStores]);

  const visibleQuotations = useMemo(() => {
    const today = new Date().toISOString().split('T')[0];
    return (quotations || [])
      .filter(q => !q.isDeleted)
      .filter(q => !currentCompanyId || sameId(q.companyId, currentCompanyId))
      .filter(q => !currentStoreId || sameId(q.storeId, currentStoreId))
      .map(q => {
        if ((q.status === 'Draft' || q.status === 'Sent') && q.validUntil && q.validUntil < today) {
          return { ...q, status: 'Expired' as QuotationStatus };
        }
        return q;
      })
      .filter(q => statusFilter === 'All' || q.status === statusFilter)
      .filter(q => {
        if (!search.trim()) return true;
        const s = search.toLowerCase();
        return (
          q.quoteNumber.toLowerCase().includes(s) ||
          (q.customerName || '').toLowerCase().includes(s) ||
          (q.notes || '').toLowerCase().includes(s)
        );
      })
      .sort((a, b) => String(b.createdAt || b.date).localeCompare(String(a.createdAt || a.date)));
  }, [quotations, currentCompanyId, currentStoreId, statusFilter, search]);

  const stats = useMemo(() => {
    const active = visibleQuotations.filter(q => q.status === 'Draft' || q.status === 'Sent' || q.status === 'Accepted');
    const converted = visibleQuotations.filter(q => q.status === 'Converted');
    return {
      totalCount: visibleQuotations.length,
      openCount: active.length,
      openValue: active.reduce((s, q) => s + q.total, 0),
      convertedCount: converted.length
    };
  }, [visibleQuotations]);

  const openNewBuilder = () => {
    setEditingQuote(null);
    setFormStoreId(Number(currentStoreId || companyStores[0]?.id || 1));
    setFormCustomerId(scopedCustomers[0]?.id || '');
    setFormPriceType('Wholesale');
    setFormValidUntil(new Date(Date.now() + 14 * 86400000).toISOString().split('T')[0]);
    setFormNotes('');
    setFormStatus('Sent');
    setFormItems([]);
    setFormError('');
    setShowBuilder(true);
  };

  const openEditBuilder = (q: Quotation) => {
    setEditingQuote(q);
    setFormStoreId(q.storeId);
    setFormCustomerId(q.customerId || '');
    setFormPriceType(q.priceType);
    setFormValidUntil(q.validUntil);
    setFormNotes(q.notes || '');
    setFormStatus(q.status);
    setFormItems([...q.items]);
    setFormError('');
    setShowBuilder(true);
  };

  const addProductToQuote = (prod: StockItem) => {
    setFormError('');
    const existing = formItems.find(it => sameId(it.productId, prod.id));
    const nextQty = (existing?.qty || 0) + 1;
    const price = calculateBulkTierPrice({
      item: prod,
      qty: nextQty,
      priceType: formPriceType,
      storeId: formStoreId
    });
    if (existing) {
      setFormItems(prev =>
        prev.map(it =>
          sameId(it.productId, prod.id)
            ? { ...it, qty: nextQty, price, total: Number((nextQty * price).toFixed(2)) }
            : it
        )
      );
    } else {
      setFormItems(prev => [
        ...prev,
        {
          productId: prod.id,
          productName: prod.name,
          qty: 1,
          price,
          total: Number(price.toFixed(2))
        }
      ]);
    }
  };

  const updateLineQty = (productId: number, qty: number) => {
    const cleanQty = Math.max(1, Math.floor(qty) || 1);
    const prod = stockItems.find(p => sameId(p.id, productId));
    setFormItems(prev =>
      prev.map(it => {
        if (!sameId(it.productId, productId)) return it;
        const unitPrice = prod
          ? calculateBulkTierPrice({ item: prod, qty: cleanQty, priceType: formPriceType, storeId: formStoreId })
          : it.price;
        return {
          ...it,
          qty: cleanQty,
          price: unitPrice,
          total: Number((cleanQty * unitPrice).toFixed(2))
        };
      })
    );
  };

  const updateLinePrice = (productId: number, price: number) => {
    const cleanPrice = Math.max(0, Number(price) || 0);
    setFormItems(prev =>
      prev.map(it =>
        sameId(it.productId, productId)
          ? { ...it, price: cleanPrice, total: Number((it.qty * cleanPrice).toFixed(2)) }
          : it
      )
    );
  };

  const handleSaveForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentCompanyId) {
      setFormError(t('Select an active company first.'));
      return;
    }
    if (formItems.length === 0) {
      setFormError(t('Add at least one product to the quotation.'));
      return;
    }
    const cust = scopedCustomers.find(c => sameId(c.id, formCustomerId));
    const subtotal = Number(formItems.reduce((s, i) => s + i.qty * i.price, 0).toFixed(2));
    const nowIso = new Date().toISOString();
    const todayStr = nowIso.split('T')[0];

    const payload: Quotation = {
      id: editingQuote?.id || `qt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      quoteNumber: editingQuote?.quoteNumber || `QT-${todayStr.replace(/-/g, '')}-${Math.floor(100 + Math.random() * 900)}`,
      companyId: currentCompanyId,
      branchId: currentBranchId ?? null,
      storeId: formStoreId || defaultStoreId,
      customerId: cust ? cust.id : null,
      customerName: cust ? cust.name : 'Walk-in / Prospect',
      date: editingQuote?.date || todayStr,
      validUntil: formValidUntil,
      priceType: formPriceType,
      items: formItems,
      subtotal,
      discount: editingQuote?.discount || 0,
      tax: editingQuote?.tax || 0,
      total: subtotal,
      status: formStatus,
      notes: formNotes.trim(),
      createdBy: editingQuote?.createdBy || currentUser?.name || currentUser?.username || 'Staff',
      createdAt: editingQuote?.createdAt || nowIso,
      updatedAt: nowIso
    } as Quotation;

    onSaveQuotation(payload);
    setShowBuilder(false);
  };

  const filteredPickerProducts = useMemo(() => {
    if (!itemSearch.trim()) return scopedProducts.slice(0, 12);
    const s = itemSearch.toLowerCase();
    return scopedProducts
      .filter(p => p.name.toLowerCase().includes(s) || (p.code || '').toLowerCase().includes(s))
      .slice(0, 15);
  }, [scopedProducts, itemSearch]);

  return (
    <div className="space-y-5">
      {/* Header & KPI Cards */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-black text-slate-900 flex items-center gap-2">
            <FileText className="w-5 h-5 text-brand" />
            <span>{t('Quotations & Proforma Invoices')}</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {t('Create formal store-scoped price quotes and convert approved offers to Sales Orders in 1 click.')}
          </p>
        </div>
        <button
          type="button"
          onClick={openNewBuilder}
          className="px-4 py-2.5 bg-brand hover:bg-brand/90 text-white rounded-xl font-bold text-xs flex items-center gap-2 shadow-sm transition self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>{t('New Quotation / Proforma')}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{t('Open Quotations')}</p>
          <p className="text-2xl font-black text-slate-900 mt-1">{stats.openCount}</p>
        </div>
        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{t('Open Pipeline Value')}</p>
          <p className="text-2xl font-black text-brand mt-1">{formatMoney(stats.openValue, currency, exchangeRate)}</p>
        </div>
        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{t('Converted to Sales')}</p>
          <p className="text-2xl font-black text-emerald-600 mt-1">{stats.convertedCount}</p>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col sm:flex-row gap-3 justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('Search quote # or customer...')}
            className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-brand outline-none"
          />
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {['All', 'Draft', 'Sent', 'Accepted', 'Converted', 'Expired'].map(st => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                statusFilter === st ? 'bg-brand text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {t(st)}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-black">
              <tr>
                <th className="px-4 py-3">{t('Quote #')}</th>
                <th className="px-4 py-3">{t('Date / Valid Until')}</th>
                <th className="px-4 py-3">{t('Customer')}</th>
                <th className="px-4 py-3">{t('Store & Tier')}</th>
                <th className="px-4 py-3">{t('Items')}</th>
                <th className="px-4 py-3 text-right">{t('Total')}</th>
                <th className="px-4 py-3">{t('Status')}</th>
                <th className="px-4 py-3 text-right">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleQuotations.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                    {t('No quotations found. Click "New Quotation / Proforma" to create one.')}
                  </td>
                </tr>
              ) : (
                visibleQuotations.map(q => {
                  const stName = stores.find(s => sameId(s.id, q.storeId))?.name || `Store #${q.storeId}`;
                  return (
                    <tr key={q.id} className="hover:bg-slate-50/80 transition">
                      <td className="px-4 py-3 font-black text-slate-900">
                        {q.quoteNumber}
                        {q.convertedSoNumber && (
                          <span className="block text-[10px] text-purple-600 font-semibold">→ {q.convertedSoNumber}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        <div>{q.date}</div>
                        <div className="text-[10px] text-slate-400 flex items-center gap-1">
                          <Calendar className="w-3 h-3" /> {t('Valid')}: {q.validUntil}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-semibold text-slate-800">{q.customerName || 'Walk-in'}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-700">{stName}</div>
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{q.priceType}</span>
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {q.items.length} {t('line(s)')} ({q.items.reduce((s, i) => s + i.qty, 0)} {t('units')})
                      </td>
                      <td className="px-4 py-3 text-right font-black text-slate-900">
                        {formatMoney(q.total, currency, exchangeRate)}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${STATUS_BADGE[q.status] || STATUS_BADGE.Draft}`}>
                          {t(q.status)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPreviewQuote(q)}
                            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
                            title={t('Print / View Proforma')}
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          {q.status !== 'Converted' && q.status !== 'Cancelled' && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditBuilder(q)}
                                className="px-2 py-1 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 font-semibold text-[11px]"
                              >
                                {t('Edit')}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setConvertTarget(q);
                                  setConvertPaymentMethod(q.priceType === 'Wholesale' ? 'Credit' : 'Cash');
                                  setConvertPaidAmount(q.priceType === 'Wholesale' ? '0' : String(q.total));
                                  setConvertRef('');
                                  setConvertError('');
                                }}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] flex items-center gap-1"
                              >
                                <ArrowRightLeft className="w-3 h-3" />
                                <span>{t('Convert to Sale')}</span>
                              </button>
                            </>
                          )}
                          {onDeleteQuotation && q.status !== 'Converted' && (
                            <button
                              type="button"
                              onClick={() => onDeleteQuotation(q.id)}
                              className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50"
                              title={t('Delete')}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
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

      {/* Create / Edit Quotation Modal */}
      {showBuilder && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <h3 className="font-bold text-sm">
                {editingQuote ? `${t('Edit Quotation')} — ${editingQuote.quoteNumber}` : t('Create Proforma / Quotation')}
              </h3>
              <button type="button" onClick={() => setShowBuilder(false)} className="p-1 hover:bg-white/10 rounded-lg">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveForm} className="p-5 overflow-y-auto space-y-4">
              {formError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">{t('Store')}</label>
                  <select
                    value={formStoreId}
                    onChange={(e) => setFormStoreId(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-slate-50"
                  >
                    {companyStores.map(s => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">{t('Customer')}</label>
                  <select
                    value={formCustomerId}
                    onChange={(e) => setFormCustomerId(e.target.value ? Number(e.target.value) : '')}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-slate-50"
                  >
                    <option value="">{t('Walk-in / Prospect')}</option>
                    {scopedCustomers.map(c => (
                      <option key={c.id} value={c.id}>{c.name} ({c.type})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">{t('Pricing Tier')}</label>
                  <select
                    value={formPriceType}
                    onChange={(e) => setFormPriceType(e.target.value as 'Retail' | 'Wholesale' | 'Preferred')}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-slate-50"
                  >
                    <option value="Wholesale">{t('Wholesale (Bulk Tiers)')}</option>
                    <option value="Retail">{t('Retail')}</option>
                    <option value="Preferred">{t('Preferred / Partner')}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">{t('Valid Until')}</label>
                  <input
                    type="date"
                    value={formValidUntil}
                    onChange={(e) => setFormValidUntil(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-slate-50"
                    required
                  />
                </div>
              </div>

              {/* Store-Registered Product Picker */}
              <div className="border border-slate-200 rounded-xl p-3 bg-slate-50">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <Package className="w-4 h-4 text-brand" />
                    {t('Add Store-Registered Products')}
                  </span>
                  <input
                    type="text"
                    value={itemSearch}
                    onChange={(e) => setItemSearch(e.target.value)}
                    placeholder={t('Filter store products...')}
                    className="px-3 py-1 rounded-lg border border-slate-200 bg-white text-xs w-56"
                  />
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 max-h-40 overflow-y-auto">
                  {filteredPickerProducts.map(prod => {
                    const qtyAvail = getScopedStockQty(prod, { currentStoreId: formStoreId });
                    const previewPrice = calculateBulkTierPrice({
                      item: prod,
                      qty: 1,
                      priceType: formPriceType,
                      storeId: formStoreId
                    });
                    return (
                      <button
                        key={prod.id}
                        type="button"
                        onClick={() => addProductToQuote(prod)}
                        className="text-left p-2 rounded-lg bg-white border border-slate-200 hover:border-brand transition shadow-2xs"
                      >
                        <div className="font-bold text-xs text-slate-800 truncate">{prod.name}</div>
                        <div className="flex items-center justify-between mt-1 text-[10px]">
                          <span className="text-brand font-bold">{formatMoney(previewPrice, currency, exchangeRate)}</span>
                          <span className="text-slate-400">{t('Qty')}: {qtyAvail}</span>
                        </div>
                      </button>
                    );
                  })}
                  {filteredPickerProducts.length === 0 && (
                    <p className="col-span-full text-xs text-slate-400 text-center py-3">
                      {t('No products registered in this store.')}
                    </p>
                  )}
                </div>
              </div>

              {/* Selected Quote Lines */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 text-slate-600 text-[10px] uppercase font-bold">
                    <tr>
                      <th className="px-3 py-2 text-left">{t('Product')}</th>
                      <th className="px-3 py-2 text-center w-24">{t('Qty')}</th>
                      <th className="px-3 py-2 text-right w-32">{t('Unit Price')}</th>
                      <th className="px-3 py-2 text-right">{t('Line Total')}</th>
                      <th className="px-3 py-2 w-10"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {formItems.map(it => (
                      <tr key={it.productId}>
                        <td className="px-3 py-2 font-semibold text-slate-800">{it.productName}</td>
                        <td className="px-3 py-2 text-center">
                          <input
                            type="number"
                            min={1}
                            value={it.qty}
                            onChange={(e) => updateLineQty(it.productId, Number(e.target.value))}
                            className="w-16 text-center px-2 py-1 border border-slate-200 rounded-lg"
                          />
                        </td>
                        <td className="px-3 py-2 text-right">
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={it.price}
                            onChange={(e) => updateLinePrice(it.productId, Number(e.target.value))}
                            className="w-24 text-right px-2 py-1 border border-slate-200 rounded-lg"
                          />
                        </td>
                        <td className="px-3 py-2 text-right font-bold text-slate-900">
                          {formatMoney(it.qty * it.price, currency, exchangeRate)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => setFormItems(prev => prev.filter(x => !sameId(x.productId, it.productId)))}
                            className="text-rose-500 hover:text-rose-700"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                    {formItems.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-3 py-5 text-center text-slate-400">
                          {t('Click a product above to add it to this proforma invoice.')}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">{t('Terms / Notes')}</label>
                  <input
                    type="text"
                    value={formNotes}
                    onChange={(e) => setFormNotes(e.target.value)}
                    placeholder={t('e.g. Delivery included within Dar es Salaam, valid 14 days...')}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                  />
                </div>
                <div className="flex items-center justify-between sm:justify-end gap-4">
                  <div className="text-right">
                    <span className="text-[11px] text-slate-400 block uppercase font-bold">{t('Proforma Total')}</span>
                    <span className="text-lg font-black text-brand">
                      {formatMoney(formItems.reduce((s, i) => s + i.qty * i.price, 0), currency, exchangeRate)}
                    </span>
                  </div>
                  <select
                    value={formStatus}
                    onChange={(e) => setFormStatus(e.target.value as QuotationStatus)}
                    className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold"
                  >
                    <option value="Draft">{t('Save as Draft')}</option>
                    <option value="Sent">{t('Mark Sent')}</option>
                    <option value="Accepted">{t('Accepted by Client')}</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowBuilder(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600"
                >
                  {t('Cancel')}
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-brand text-white text-xs font-bold hover:bg-brand/90"
                >
                  {t('Save Quotation')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Convert to Sales Order Modal */}
      {convertTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 bg-emerald-700 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <UserCheck className="w-5 h-5" />
                <h3 className="font-bold text-sm">{t('Convert Quotation to Sales Order')}</h3>
              </div>
              <button type="button" onClick={() => setConvertTarget(null)} className="p-1 hover:bg-white/10 rounded-lg">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-500">{t('Quotation #')}:</span>
                  <span className="font-bold">{convertTarget.quoteNumber}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">{t('Customer')}:</span>
                  <span className="font-bold">{convertTarget.customerName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">{t('Total Amount')}:</span>
                  <span className="font-black text-emerald-700">{formatMoney(convertTarget.total, currency, exchangeRate)}</span>
                </div>
              </div>

              {convertError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 font-semibold">
                  {convertError}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">{t('Settlement Mode')}</label>
                <select
                  value={convertPaymentMethod}
                  onChange={(e) => {
                    const m = e.target.value as any;
                    setConvertPaymentMethod(m);
                    setConvertPaidAmount(m === 'Credit' ? '0' : String(convertTarget.total));
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold"
                >
                  <option value="Credit">{t('Credit / Pay Later (Invoice & Receivable)')}</option>
                  <option value="Cash">{t('Cash')}</option>
                  <option value="M-Pesa">{t('M-Pesa')}</option>
                  <option value="Bank">{t('Bank Transfer')}</option>
                  <option value="Card">{t('Card / POS')}</option>
                </select>
              </div>

              {convertPaymentMethod !== 'Credit' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">{t('Paid Now')}</label>
                    <input
                      type="number"
                      min={0}
                      max={convertTarget.total}
                      step="0.01"
                      value={convertPaidAmount}
                      onChange={(e) => setConvertPaidAmount(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">{t('Reference')}</label>
                    <input
                      type="text"
                      value={convertRef}
                      onChange={(e) => setConvertRef(e.target.value)}
                      placeholder={t('e.g. M-Pesa / Bank ref')}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                    />
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setConvertTarget(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600"
                >
                  {t('Cancel')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const res = onConvertQuotationToSO(convertTarget, {
                      paymentMethod: convertPaymentMethod,
                      amountPaidNow: convertPaymentMethod === 'Credit' ? 0 : (Number(convertPaidAmount) || 0),
                      reference: convertRef
                    });
                    if (!res.ok) {
                      setConvertError(res.error || t('Failed to convert quotation.'));
                    } else {
                      setConvertTarget(null);
                    }
                  }}
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{t('Confirm & Create Sales Order')}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Printable Proforma Preview Modal */}
      {previewQuote && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-xl overflow-hidden">
            <div className="px-5 py-3 bg-slate-900 text-white flex items-center justify-between no-print">
              <span className="font-bold text-sm">{t('Proforma Invoice Preview')}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handlePrintWithFallback()}
                  className="px-3 py-1 rounded-lg bg-brand text-white text-xs font-bold flex items-center gap-1"
                >
                  <Printer className="w-3.5 h-3.5" /> {t('Print')}
                </button>
                <button type="button" onClick={() => setPreviewQuote(null)} className="p-1 hover:bg-white/10 rounded">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-6 space-y-4 text-xs">
              <div className="flex justify-between items-start border-b border-slate-200 pb-4">
                <div>
                  <h4 className="text-lg font-black text-slate-900 uppercase">{t('PROFORMA INVOICE')}</h4>
                  <p className="font-bold text-slate-600">{previewQuote.quoteNumber}</p>
                </div>
                <div className="text-right text-slate-600">
                  <div>{t('Date')}: <strong>{previewQuote.date}</strong></div>
                  <div>{t('Valid Until')}: <strong>{previewQuote.validUntil}</strong></div>
                  <div>{t('Tier')}: <strong>{previewQuote.priceType}</strong></div>
                </div>
              </div>
              <div>
                <p className="text-[10px] uppercase font-bold text-slate-400">{t('Prepared For')}</p>
                <p className="font-bold text-sm text-slate-900">{previewQuote.customerName}</p>
              </div>
              <table className="w-full border border-slate-200 rounded-lg overflow-hidden">
                <thead className="bg-slate-100 text-slate-600 text-[10px] uppercase font-bold">
                  <tr>
                    <th className="px-3 py-2 text-left">{t('Item')}</th>
                    <th className="px-3 py-2 text-center">{t('Qty')}</th>
                    <th className="px-3 py-2 text-right">{t('Price')}</th>
                    <th className="px-3 py-2 text-right">{t('Total')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {previewQuote.items.map((it, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-2 font-semibold">{it.productName}</td>
                      <td className="px-3 py-2 text-center">{it.qty}</td>
                      <td className="px-3 py-2 text-right">{formatMoney(it.price, currency, exchangeRate)}</td>
                      <td className="px-3 py-2 text-right font-bold">{formatMoney(it.qty * it.price, currency, exchangeRate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex justify-between items-center pt-2 border-t border-slate-200">
                <span className="text-slate-500 italic">{previewQuote.notes || t('Prices subject to stock availability upon confirmation.')}</span>
                <div className="text-right">
                  <span className="text-[10px] uppercase text-slate-400 block font-bold">{t('Total Proforma')}</span>
                  <span className="text-base font-black text-slate-900">{formatMoney(previewQuote.total, currency, exchangeRate)}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
