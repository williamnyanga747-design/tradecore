import React, { useState, useMemo } from 'react';
import {
  SalesOrder,
  PurchaseOrder,
  StockItem,
  Customer,
  Supplier,
  Store,
  Expense,
  PosShift,
  Company,
  Branch,
  Tax,
  OrderPayment,
  CustomerReceivable,
  Settings,
  User as AppUser,
  DebtRepaymentMethod,
  SupplierPayment
} from '../types';
import { formatMoney } from '../utils/format';
import { toast } from '../utils/toast';
import {
  FileSpreadsheet, Printer, Clock, User, Store as StoreIcon, TrendingUp, Coins, FileText, AlertCircle, Calendar, ShieldAlert, Building2,
  X, CreditCard, Search, CheckCircle2, Receipt, Download, History, ArrowRight, ShieldCheck, Flag
} from 'lucide-react';
import { ConfirmActionModal } from './ConfirmActionModal';
import { handlePrintWithFallback } from '../utils/printHelper';
import { TaxVatReport } from './TaxVatReport';
import { PredictiveForecasting } from './PredictiveForecasting';
import { sameId } from '../utils/idUtils';
import { safeLower } from '../utils/stateHelpers';
import { isProductRegisteredInStore, isProductLowStockForScope, getScopedStockQty } from '../utils/storeProductHelper';
import {
  isCustomerInScope,
  buildCustomerDebtSummary,
  CustomerDebtSummary,
  DebtAllocationResult,
  round2
} from '../utils/receivablesHelper';
import {
  buildSupplierPayableSummary,
  SupplierPayableSummary
} from '../utils/payablesHelper';
import { canViewCostAndProfit, isManagerialRole } from '../utils/rbacHelper';
import { resolveOrderCompanyDetails, resolveReceiptHierarchyContacts } from '../utils/companyReceiptHelper';
import { generateDebtPaymentReceiptPDF } from '../utils/pdfGenerator';

export interface RecordDebtPaymentInput {
  customer: Customer;
  mode: 'fifo' | 'specific';
  targetOrderId?: number | string | null;
  amount: number;
  method: DebtRepaymentMethod;
  reference: string;
  paymentDate: string;
}

export interface RecordDebtPaymentOutcome {
  summary: CustomerDebtSummary;
  receiptNumber: string;
  previousBalance: number;
  allocation: DebtAllocationResult;
}

export interface RecordSupplierPaymentInput {
  supplier: Supplier;
  mode: 'fifo' | 'specific';
  targetPoId?: number | string | null;
  amount: number;
  method: DebtRepaymentMethod;
  reference: string;
  paymentDate: string;
}

interface ReportsProps {
  currentPage: string;
  salesOrders: SalesOrder[];
  purchaseOrders: PurchaseOrder[];
  stockItems: StockItem[];
  customers: Customer[];
  suppliers: Supplier[];
  stores: Store[];
  companies?: Company[];
  branches?: Branch[];
  expenses?: Expense[];
  currentCompanyId?: string | number | null;
  currentBranchId?: string | number | null;
  currentStoreId: string | number | null;
  currency: string;
  exchangeRate: number;
  translate: (text: string) => string;
  posShifts?: PosShift[];
  taxes?: Tax[];
  orderPayments?: OrderPayment[];
  customerReceivables?: CustomerReceivable[];
  supplierPayments?: SupplierPayment[];
  settings?: Settings;
  currentUser?: AppUser | null;
  onRecordDebtPayment?: (payload: RecordDebtPaymentInput) => Promise<RecordDebtPaymentOutcome>;
  onRecordSupplierPayment?: (payload: RecordSupplierPaymentInput) => Promise<{ receiptNumber: string; appliedTotal: number } | void>;
  onVerifyPosShift?: (shiftId: number, status: 'Verified' | 'Flagged') => void;
}

export default function Reports({
  currentPage,
  salesOrders,
  purchaseOrders,
  stockItems,
  customers,
  suppliers,
  stores,
  companies = [],
  branches = [],
  expenses = [],
  currentCompanyId,
  currentBranchId,
  currentStoreId,
  currency,
  exchangeRate,
  translate: t,
  posShifts = [],
  taxes = [],
  orderPayments = [],
  customerReceivables = [],
  supplierPayments = [],
  settings,
  currentUser,
  onRecordDebtPayment,
  onRecordSupplierPayment,
  onVerifyPosShift
}: ReportsProps) {
  const canViewProfit = useMemo(() => canViewCostAndProfit(currentUser), [currentUser]);
  const canVerifyShifts = useMemo(() => isManagerialRole(currentUser), [currentUser]);
  // Stores belonging to the currently active company (via company -> branches), only non-deleted (active) ones.
  const companyStores = useMemo(() => {
    if (currentCompanyId) {
      const companyBranchIds = branches.filter(b => sameId(b.companyId, currentCompanyId)).map(b => b.id);
      return stores.filter(s => companyBranchIds.includes(s.branchId) && !s.isDeleted);
    }
    return stores.filter(s => !s.isDeleted);
  }, [currentCompanyId, branches, stores]);

  const companyStoreIds = useMemo(() => companyStores.map(s => s.id), [companyStores]);

  // Store match: explicit store wins; otherwise restrict to the active company's stores
  const matchesStore = (id?: number | string | null) => {
    if (id == null) return true;
    if (currentStoreId) return sameId(id, currentStoreId);
    return companyStoreIds.length === 0 || companyStoreIds.some(csId => sameId(csId, id));
  };

  // Date states for Transaction Search
  const todayStr = new Date().toISOString().split('T')[0];
  const endDefault = new Date();
  const startDefault = new Date();
  startDefault.setDate(endDefault.getDate() - 30);

  const [txStartDate, setTxStartDateState] = useState(() => {
    const saved = localStorage.getItem('reports_tx_start_date');
    if (saved) return saved;
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().split('T')[0];
  });
  const [txEndDate, setTxEndDateState] = useState(() => {
    const saved = localStorage.getItem('reports_tx_end_date');
    if (saved) return saved;
    return new Date().toISOString().split('T')[0];
  });

  const setTxStartDate = (val: string) => {
    setTxStartDateState(val);
    localStorage.setItem('reports_tx_start_date', val);
  };

  const setTxEndDate = (val: string) => {
    setTxEndDateState(val);
    localStorage.setItem('reports_tx_end_date', val);
  };

  // Month state for Monthly report
  const [selectedMonth, setSelectedMonth] = useState(todayStr.substring(0, 7));

  // Global report date filter states
  const [reportStartDate, setReportStartDate] = useState<string>('');
  const [reportEndDate, setReportEndDate] = useState<string>('');

  const renderDateFilterBar = () => (
    <div className="bg-gray-50 border border-gray-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 mb-4">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <div className="flex items-center gap-1.5 font-semibold text-gray-700">
          <Calendar className="w-4 h-4 text-brand" />
          <span>{t('Filter by Date Range')}:</span>
        </div>
        <div className="flex items-center gap-1">
          <input
            type="date"
            value={reportStartDate}
            onChange={(e) => setReportStartDate(e.target.value)}
            className="px-2.5 py-1 border rounded-lg text-xs bg-white font-medium text-gray-800 outline-none focus:ring-2 focus:ring-brand/30"
          />
          <span className="text-gray-400 font-bold">-</span>
          <input
            type="date"
            value={reportEndDate}
            onChange={(e) => setReportEndDate(e.target.value)}
            className="px-2.5 py-1 border rounded-lg text-xs bg-white font-medium text-gray-800 outline-none focus:ring-2 focus:ring-brand/30"
          />
        </div>
      </div>
      <div className="flex items-center gap-1.5 flex-wrap">
        <button
          type="button"
          onClick={() => {
            setReportStartDate(todayStr);
            setReportEndDate(todayStr);
          }}
          className="px-2.5 py-1 text-xs font-bold rounded-lg border bg-white hover:bg-gray-100 text-gray-700 transition"
        >
          {t('Today')}
        </button>
        <button
          type="button"
          onClick={() => {
            const d = new Date();
            d.setDate(d.getDate() - 7);
            setReportStartDate(d.toISOString().split('T')[0]);
            setReportEndDate(todayStr);
          }}
          className="px-2.5 py-1 text-xs font-bold rounded-lg border bg-white hover:bg-gray-100 text-gray-700 transition"
        >
          {t('Last 7 Days')}
        </button>
        <button
          type="button"
          onClick={() => {
            const d = new Date();
            d.setDate(d.getDate() - 30);
            setReportStartDate(d.toISOString().split('T')[0]);
            setReportEndDate(todayStr);
          }}
          className="px-2.5 py-1 text-xs font-bold rounded-lg border bg-white hover:bg-gray-100 text-gray-700 transition"
        >
          {t('Last 30 Days')}
        </button>
        {(reportStartDate || reportEndDate) && (
          <button
            type="button"
            onClick={() => {
              setReportStartDate('');
              setReportEndDate('');
            }}
            className="px-2.5 py-1 text-xs font-bold rounded-lg bg-red-50 text-red-600 hover:bg-red-100 border border-red-200 transition"
          >
            {t('Clear Filter')}
          </button>
        )}
      </div>
    </div>
  );

  const isWithinDateRange = (dateStr?: string) => {
    if (!dateStr) return true;
    if (reportStartDate && dateStr < reportStartDate) return false;
    if (reportEndDate && dateStr > reportEndDate) return false;
    return true;
  };

  // Shift ledger states
  const [selectedShiftStoreId, setSelectedShiftStoreId] = useState<string>('all');
  const [selectedShiftUserId, setSelectedShiftUserId] = useState<string>('all');
  const [selectedShiftStatus, setSelectedShiftStatus] = useState<string>('all');
  const [expandedShiftId, setExpandedShiftId] = useState<number | null>(null);

  // Velocity report states
  const [velocityStoreId, setVelocityStoreId] = useState<string>('all');
  const [velocityCategory, setVelocityCategory] = useState<string>('all');
  const [velocitySearch, setVelocitySearch] = useState<string>('');

  // Sales Outstanding & Debt Repayment states
  const [debtSearch, setDebtSearch] = useState<string>('');
  const [debtStatusFilter, setDebtStatusFilter] = useState<'active' | 'paid' | 'all'>('active');
  const [debtOverdueFilter, setDebtOverdueFilter] = useState<'all' | 'yes' | 'no'>('all');
  const [selectedDebtCustomerId, setSelectedDebtCustomerId] = useState<number | string | null>(null);
  const [debtDrawerTab, setDebtDrawerTab] = useState<'orders' | 'history'>('orders');
  const [paymentModalCustomerId, setPaymentModalCustomerId] = useState<number | string | null>(null);
  const [paymentMode, setPaymentMode] = useState<'fifo' | 'specific'>('fifo');
  const [targetOrderId, setTargetOrderId] = useState<string>('');
  const [paymentAmountStr, setPaymentAmountStr] = useState<string>('');
  const [paymentMethodInput, setPaymentMethodInput] = useState<DebtRepaymentMethod>('Cash');
  const [paymentRefInput, setPaymentRefInput] = useState<string>('');
  const [paymentDateInput, setPaymentDateInput] = useState<string>(todayStr);
  const [isSubmittingPayment, setIsSubmittingPayment] = useState<boolean>(false);
  const [paymentErrorMsg, setPaymentErrorMsg] = useState<string | null>(null);
  const [debtReceiptData, setDebtReceiptData] = useState<{
    receiptNumber: string;
    customerName: string;
    customerPhone?: string;
    paymentDate: string;
    method: DebtRepaymentMethod;
    reference?: string;
    previousBalance: number;
    paidNow: number;
    remainingBalance: number;
    receivedBy: string;
    paidOrderNumbers: string[];
    companyId: string | number | null;
    storeId: string | number | null;
  } | null>(null);

  // Purchase Outstanding (Supplier Payables) states
  const [payableSearch, setPayableSearch] = useState<string>('');
  const [payableStatusFilter, setPayableStatusFilter] = useState<'active' | 'paid' | 'all'>('active');
  const [payableOverdueFilter, setPayableOverdueFilter] = useState<'all' | 'yes' | 'no'>('all');
  const [selectedPayableSupplierId, setSelectedPayableSupplierId] = useState<number | string | null>(null);
  const [payableDrawerTab, setPayableDrawerTab] = useState<'orders' | 'history'>('orders');
  const [supplierPayModalId, setSupplierPayModalId] = useState<number | string | null>(null);
  const [supPayMode, setSupPayMode] = useState<'fifo' | 'specific'>('fifo');
  const [supTargetPoId, setSupTargetPoId] = useState<string>('');
  const [supPayAmountStr, setSupPayAmountStr] = useState<string>('');
  const [supPayMethod, setSupPayMethod] = useState<DebtRepaymentMethod>('Bank');
  const [supPayRef, setSupPayRef] = useState<string>('');
  const [supPayDate, setSupPayDate] = useState<string>(todayStr);
  const [supPayError, setSupPayError] = useState<string | null>(null);
  const [isSubmittingSupPay, setIsSubmittingSupPay] = useState<boolean>(false);

  // Confirm Modal state
  const [confirmModal, setConfirmModal] = useState<{
    isOpen: boolean;
    title: string;
    description: string;
    onConfirm: () => void;
  }>({
    isOpen: false,
    title: '',
    description: '',
    onConfirm: () => {}
  });

  // Helper for money formatting
  const fmt = (amt: number) => formatMoney(amt, currency, exchangeRate);

  // Helper getters
  const getProductName = (id: number) => stockItems.find(x => x.id === id)?.name || t('Unknown Product');
  const getStoreName = (id: number) => stores.find(x => x.id === id)?.name || t('Unknown Store');
  const getCustomerName = (id: number) => customers.find(x => x.id === id)?.name || t('Unknown Customer');
  const getSupplierName = (id: number) => suppliers.find(x => x.id === id)?.name || t('Unknown Supplier');

  // Strict company, branch & store scoped customer debt summaries
  const scopedDebtSummaries = useMemo(() => {
    const out: CustomerDebtSummary[] = [];
    for (const c of customers) {
      if (
        !isCustomerInScope({
          customer: c,
          companyId: currentCompanyId,
          branchId: currentBranchId,
          storeId: currentStoreId,
          stores,
          branches,
          salesOrders
        })
      ) {
        continue;
      }
      const summary = buildCustomerDebtSummary({
        customer: c,
        salesOrders,
        orderPayments,
        stores,
        branches,
        productNameResolver: getProductName,
        storeIdFilter: currentStoreId,
        branchIdFilter: currentBranchId,
        companyIdFilter: currentCompanyId,
        todayStr
      });
      if (summary.remainingBalance > 0.005 || summary.totalDebt > 0.005 || summary.payments.length > 0) {
        out.push(summary);
      }
    }
    return out.sort((a, b) => b.remainingBalance - a.remainingBalance);
  }, [customers, salesOrders, orderPayments, stores, branches, stockItems, currentCompanyId, currentBranchId, currentStoreId, todayStr]);

  const drawerSummary = useMemo(
    () => (selectedDebtCustomerId != null ? scopedDebtSummaries.find(s => sameId(s.customer.id, selectedDebtCustomerId)) || null : null),
    [scopedDebtSummaries, selectedDebtCustomerId]
  );

  const paymentModalSummary = useMemo(
    () => (paymentModalCustomerId != null ? scopedDebtSummaries.find(s => sameId(s.customer.id, paymentModalCustomerId)) || null : null),
    [scopedDebtSummaries, paymentModalCustomerId]
  );

  const openRecordPaymentModal = (summary: CustomerDebtSummary, specificOrderId?: string) => {
    setPaymentModalCustomerId(summary.customer.id);
    setPaymentErrorMsg(null);
    setPaymentMethodInput('Cash');
    setPaymentRefInput('');
    setPaymentDateInput(todayStr);

    if (specificOrderId) {
      setPaymentMode('specific');
      setTargetOrderId(specificOrderId);
      if (specificOrderId === '__opening__') {
        setPaymentAmountStr(summary.openingBalance > 0 ? String(round2(summary.openingBalance)) : '');
      } else {
        const ord = summary.unpaidOrders.find(o => String(o.order.id) === String(specificOrderId));
        setPaymentAmountStr(ord ? String(round2(ord.balanceDue)) : '');
      }
    } else {
      setPaymentMode('fifo');
      setTargetOrderId(summary.unpaidOrders[0]?.order.id != null ? String(summary.unpaidOrders[0].order.id) : (summary.openingBalance > 0 ? '__opening__' : ''));
      setPaymentAmountStr('');
    }
  };

  // Strict company, branch & store scoped supplier payable summaries
  const scopedPayableSummaries = useMemo(() => {
    const out: SupplierPayableSummary[] = [];
    for (const sup of suppliers) {
      if ((sup as any).isDeleted) continue;
      if (currentCompanyId != null && (sup as any).companyId != null && !sameId((sup as any).companyId, currentCompanyId)) {
        continue;
      }
      const summary = buildSupplierPayableSummary({
        supplier: sup,
        purchaseOrders,
        supplierPayments,
        stores,
        branches,
        productNameResolver: getProductName,
        companyIdFilter: currentCompanyId,
        branchIdFilter: currentBranchId,
        storeIdFilter: currentStoreId,
        todayStr
      });
      if (summary.remainingBalance > 0.005 || summary.totalPayable > 0.005 || summary.paymentHistory.length > 0) {
        out.push(summary);
      }
    }
    return out.sort((a, b) => b.remainingBalance - a.remainingBalance);
  }, [suppliers, purchaseOrders, supplierPayments, stores, branches, stockItems, currentCompanyId, currentBranchId, currentStoreId, todayStr]);

  const payableDrawerSummary = useMemo(
    () => (selectedPayableSupplierId != null ? scopedPayableSummaries.find(s => sameId(s.supplier.id, selectedPayableSupplierId)) || null : null),
    [scopedPayableSummaries, selectedPayableSupplierId]
  );

  const supPayModalSummary = useMemo(
    () => (supplierPayModalId != null ? scopedPayableSummaries.find(s => sameId(s.supplier.id, supplierPayModalId)) || null : null),
    [scopedPayableSummaries, supplierPayModalId]
  );

  const openSupplierPayModal = (summary: SupplierPayableSummary, specificPoId?: string) => {
    setSupplierPayModalId(summary.supplier.id);
    setSupPayError(null);
    setSupPayMethod('Bank');
    setSupPayRef('');
    setSupPayDate(todayStr);
    if (specificPoId) {
      setSupPayMode('specific');
      setSupTargetPoId(specificPoId);
      const poItem = summary.unpaidPOs.find(x => String(x.poId) === String(specificPoId));
      setSupPayAmountStr(poItem ? String(round2(poItem.balanceDue)) : '');
    } else {
      setSupPayMode('fifo');
      setSupTargetPoId(summary.unpaidPOs[0]?.poId != null ? String(summary.unpaidPOs[0].poId) : '');
      setSupPayAmountStr('');
    }
  };

  // Generic CSV Exporter
  const handleExportCSV = (tableId: string, title: string) => {
    const table = document.getElementById(tableId);
    if (!table) {
      toast.warning(t('No data table found to export'));
      return;
    }

    const csv: string[] = [];
    const rows = table.querySelectorAll('tr');

    rows.forEach(r => {
      const row: string[] = [];
      const cols = r.querySelectorAll('td, th');
      cols.forEach(c => {
        if ((c as HTMLElement).dataset.csvSkip === 'true') return;
        let text = (c as HTMLElement).innerText.replace(/(\r\n|\n|\r)/gm, ' ').replace(/(\s\s+)/gm, ' ').trim();
        text = text.replace(/"/g, '""');
        row.push('"' + text + '"');
      });
      if (row.length > 0) csv.push(row.join(','));
    });

    const csvContent = '\ufeff' + csv.join('\n'); // Add UTF-8 BOM for Excel compatibility
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    const dateStr = new Date().toISOString().split('T')[0];
    link.setAttribute('download', `${title.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${dateStr}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handlePrint = () => {
    handlePrintWithFallback((title, desc) => {
      setConfirmModal({
        isOpen: true,
        title: t(title),
        description: t(desc),
        onConfirm: () => {}
      });
    });
  };

  // --- REPORT VIEW COMPUTATIONS & GENERATIONS ---

  // 1. Transaction Report (Date range ledger)
  const renderReportTransaction = () => {
    const filterByRange = (order: any) => {
      return matchesStore(order.storeId) &&
             order.date >= txStartDate &&
             order.date <= txEndDate;
    };

    const sales = salesOrders.filter(filterByRange);
    const purchases = purchaseOrders.filter(o => o.status === 'Received' && filterByRange(o));

    const totalSalesVal = sales.reduce((sum, s) => sum + s.total, 0);
    const totalProfitVal = sales.reduce((sum, s) => sum + s.profit, 0);
    const totalPurchasesVal = purchases.reduce((sum, p) => sum + p.total, 0);

    return (
      <div className="space-y-6">
        <div className="bg-gray-50 border p-5 rounded-xl flex flex-col md:flex-row items-end gap-4 no-print shadow-sm">
          <div className="flex-1 min-w-0">
            <label className="block text-xs font-bold uppercase tracking-wider text-gray-500 mb-1.5">{t('From Date')}</label>
            <input
              type="date"
              value={txStartDate}
              onChange={(e) => setTxStartDate(e.target.value)}
              className="w-full px-3 py-2 border rounded-lg text-sm bg-white focus:ring-2 focus:ring-brand/15 outline-none font-semibold"
            />
          </div>
          <div className="flex-1 min-w-0">
            <label className="block text-xs font-bold uppercase tracking-wider text-gray-500 mb-1.5">{t('To Date')}</label>
            <input
              type="date"
              value={txEndDate}
              onChange={(e) => setTxEndDate(e.target.value)}
              className="w-full px-3 py-2 border rounded-lg text-sm bg-white focus:ring-2 focus:ring-brand/15 outline-none font-semibold"
            />
          </div>
        </div>

        {/* Sales & Profitability Section */}
        <div className="space-y-2">
          <div className="text-[11px] font-black text-gray-400 uppercase tracking-widest">{canViewProfit ? t('Sales & Profitability') : t('Sales Summary')}</div>
          <div className={`grid grid-cols-1 ${canViewProfit ? 'md:grid-cols-3' : 'md:grid-cols-1'} gap-4`}>
            <div className="p-4 bg-emerald-50 rounded-xl border border-emerald-100 flex items-center justify-between">
              <div>
                <div className="text-[10px] font-black text-emerald-800 uppercase tracking-wider mb-1">{t('Total Sales (Period)')}</div>
                <div className="text-2xl font-black text-emerald-700">{fmt(totalSalesVal)}</div>
                <div className="text-[10px] text-emerald-600 font-semibold mt-1">From {sales.length} transactions</div>
              </div>
            </div>
            {canViewProfit && (
              <>
                <div className="p-4 bg-blue-50 rounded-xl border border-blue-100 flex items-center justify-between">
                  <div>
                    <div className="text-[10px] font-black text-blue-800 uppercase tracking-wider mb-1">{t('Total COGS (Cost of Sold Items)')}</div>
                    <div className="text-2xl font-black text-blue-700">{fmt(totalSalesVal - totalProfitVal)}</div>
                    <div className="text-[10px] text-blue-600 font-semibold mt-1">Cost of items actually sold</div>
                  </div>
                </div>
                <div className="p-4 bg-indigo-50 rounded-xl border border-indigo-100 flex items-center justify-between">
                  <div>
                    <div className="flex items-center gap-1.5 mb-1">
                      <span className="text-[10px] font-black text-indigo-800 uppercase tracking-wider">{t('Gross Profit (From Sales)')}</span>
                      <div className="group relative cursor-help text-indigo-600 hover:text-indigo-800 inline-flex items-center">
                        <span className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border border-indigo-300 text-[10px] font-serif font-black">i</span>
                        <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 bottom-full mb-2 w-64 p-3 bg-slate-800 text-white text-[11px] leading-snug rounded-lg opacity-0 group-hover:opacity-100 transition-opacity duration-200 z-50 font-medium shadow-lg">
                          {t('Purchases add to inventory assets. Profit is calculated as Sales minus Cost of Goods Sold (COGS) for items actually sold.')}
                          <div className="absolute top-full left-1/2 -translate-x-1/2 -mt-1 border-4 border-transparent border-t-slate-800"></div>
                        </div>
                      </div>
                    </div>
                    <div className="text-2xl font-black text-indigo-700">{fmt(totalProfitVal)}</div>
                    <div className="text-[10px] text-indigo-600 font-semibold mt-1">{t('Based on COGS (Cost of Goods Sold), not total stock purchases.')}</div>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Inventory / Stock Movement Section */}
        {canViewProfit && (
          <div className="space-y-2">
            <div className="text-[11px] font-black text-gray-400 uppercase tracking-widest">{t('Inventory / Stock Movement')}</div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-4 bg-purple-50 rounded-xl border border-purple-100 flex items-center justify-between col-span-1">
                <div>
                  <div className="text-[10px] font-black text-purple-800 uppercase tracking-wider mb-1">{t('New Stock Additions (Purchases)')}</div>
                  <div className="text-2xl font-black text-purple-700">{fmt(totalPurchasesVal)}</div>
                  <div className="text-[10px] text-purple-600 font-semibold mt-1">From {purchases.length} invoices (Increases assets)</div>
                </div>
              </div>
            </div>
          </div>
        )}

        <h4 className="font-bold text-gray-800 text-sm mb-3">Period Ledger Log</h4>
        <div className="overflow-x-auto border border-gray-200/60 rounded-xl">
          <table id="report-tx-table" className="w-full text-[13px] text-left">
            <thead className="bg-gray-50 border-b text-gray-500 text-[10px] uppercase tracking-wider font-bold">
              <tr>
                <th className="px-4 py-3">Doc #</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Customer / Supplier</th>
                <th className="px-4 py-3">Product / Items</th>
                <th className="px-4 py-3 text-right">Qty</th>
                <th className="px-4 py-3 text-right">Amount</th>
                {canViewProfit && <th className="px-4 py-3 text-right text-emerald-700">Profit</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 text-gray-700 font-medium">
              {sales.flatMap(s => (s.items || []).map((i, idx) => (
                <tr key={`${s.id}-${idx}`} className="hover:bg-emerald-50/15">
                  <td className="px-4 py-3 font-bold text-brand">{s.soNumber}</td>
                  <td className="px-4 py-3"><span className="px-2 py-0.5 rounded text-[10px] font-black bg-green-100 text-green-800 uppercase">SALE</span></td>
                  <td className="px-4 py-3 text-gray-500 font-semibold">{s.date}</td>
                  <td className="px-4 py-3 font-bold text-gray-700">{getCustomerName(s.customerId || 0)}</td>
                  <td className="px-4 py-3 font-bold text-gray-900">{getProductName(i.productId)}</td>
                  <td className="px-4 py-3 text-right font-mono font-bold">{i.qty}</td>
                  <td className="px-4 py-3 text-right font-black text-gray-900">{fmt(i.qty * i.price)}</td>
                  {canViewProfit && <td className="px-4 py-3 text-right font-black text-emerald-600">{fmt((i.price - i.cost) * i.qty)}</td>}
                </tr>
              )))}

              {canViewProfit && purchases.flatMap(p => (p.items || []).map((i, idx) => (
                <tr key={`${p.id}-${idx}`} className="hover:bg-purple-50/15">
                  <td className="px-4 py-3 font-bold text-brand">{p.poNumber}</td>
                  <td className="px-4 py-3"><span className="px-2 py-0.5 rounded text-[10px] font-black bg-purple-100 text-purple-800 uppercase">PURCHASE</span></td>
                  <td className="px-4 py-3 text-gray-500 font-semibold">{p.date}</td>
                  <td className="px-4 py-3 font-bold text-gray-700">{getSupplierName(p.supplierId || 0)}</td>
                  <td className="px-4 py-3 font-bold text-gray-900">{getProductName(i.productId)}</td>
                  <td className="px-4 py-3 text-right font-mono font-bold">{i.qty}</td>
                  <td className="px-4 py-3 text-right font-black text-gray-900">{fmt(i.qty * i.cost)}</td>
                  <td className="px-4 py-3 text-right text-gray-400 font-mono">-</td>
                </tr>
              )))}

              {sales.length === 0 && purchases.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-gray-400 font-semibold">
                    No matching period transactions found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  // 2. Daily Activity Report
  const renderReportDaily = () => {
    const sales = salesOrders.filter(o => matchesStore(o.storeId) && isWithinDateRange(o.date));
    const pos = purchaseOrders.filter(o => matchesStore(o.storeId) && o.status === 'Received' && isWithinDateRange(o.date));

    return (
      <div className="space-y-6">
        {renderDateFilterBar()}
        <div className="grid grid-cols-2 gap-4">
          <div className="p-4 bg-emerald-50 rounded-xl border border-emerald-100">
            <div className="text-xs font-bold text-emerald-800 uppercase tracking-wider mb-1">{t('Total Sales')}</div>
            <div className="text-2xl font-black text-emerald-600">{fmt(sales.reduce((sum, o) => sum + o.total, 0))}</div>
          </div>
          <div className="p-4 bg-purple-50 rounded-xl border border-purple-100">
            <div className="text-xs font-bold text-purple-800 uppercase tracking-wider mb-1">{t('Total Purchases')}</div>
            <div className="text-2xl font-black text-purple-600">{fmt(pos.reduce((sum, o) => sum + o.total, 0))}</div>
          </div>
        </div>

        <h4 className="font-bold text-gray-800 text-sm mb-3 mt-6">{t('Total Sales')}</h4>
        <div className="overflow-x-auto border rounded-xl">{buildSalesTableHTML('daily-sales-table', sales)}</div>

        <h4 className="font-bold text-gray-800 text-sm mb-3">{t('Total Purchases')}</h4>
        <div className="overflow-x-auto border rounded-xl">{buildPurchasesTableHTML('daily-purchases-table', pos)}</div>
      </div>
    );
  };

  // 3. Monthly Report
  const renderReportMonthly = () => {
    const filterByMonth = (order: any) => {
      return matchesStore(order.storeId) && order.date.substring(0, 7) === selectedMonth;
    };

    const sales = salesOrders.filter(filterByMonth);
    const pos = purchaseOrders.filter(o => o.status === 'Received' && filterByMonth(o));
    const monthExpenses = (expenses || []).filter(e => matchesStore(e.storeId) && e.date.substring(0, 7) === selectedMonth);
    const totalMonthExpenses = monthExpenses.reduce((sum, e) => sum + e.amount, 0);

    return (
      <div className="space-y-6">
        <div className="mb-2 flex items-center gap-3 no-print">
          <label className="text-xs font-bold text-gray-500 uppercase tracking-wider">{t('Select Month')}:</label>
          <input
            type="month"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="border border-gray-300 rounded px-3 py-1.5 text-xs outline-none focus:border-brand bg-white font-bold text-gray-800 shadow-xs"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 bg-emerald-50 rounded-xl border border-emerald-100 shadow-sm">
            <div className="text-xs font-bold text-emerald-800 uppercase tracking-wider mb-1">Total Sales for {selectedMonth}</div>
            <div className="text-2xl font-black text-emerald-600">{fmt(sales.reduce((sum, o) => sum + o.total, 0))}</div>
            <div className="text-[10px] text-emerald-500 font-semibold mt-1">Gross Period Revenue</div>
          </div>
          <div className="p-4 bg-purple-50 rounded-xl border border-purple-100 shadow-sm">
            <div className="text-xs font-bold text-purple-800 uppercase tracking-wider mb-1">Total Purchases for {selectedMonth}</div>
            <div className="text-2xl font-black text-purple-700">{fmt(pos.reduce((sum, o) => sum + o.total, 0))}</div>
            <div className="text-[10px] text-purple-500 font-semibold mt-1">Inbound Goods Cost</div>
          </div>
          <div className="p-4 bg-rose-50 rounded-xl border border-rose-100 shadow-sm">
            <div className="text-xs font-bold text-rose-800 uppercase tracking-wider mb-1">Operating Expenses for {selectedMonth}</div>
            <div className="text-2xl font-black text-rose-600">{fmt(totalMonthExpenses)}</div>
            <div className="text-[10px] text-rose-500 font-semibold mt-1">Incurred Operational Cost</div>
          </div>
        </div>

        {/* Presentable Expenditures Breakdown */}
        <div className="bg-white rounded-xl border border-gray-200 p-5 shadow-sm space-y-4">
          <div className="border-b pb-3 flex justify-between items-center">
            <div>
              <h4 className="font-bold text-gray-900 text-sm">Operating Expenditures Breakdown</h4>
              <p className="text-[11px] text-gray-400 font-semibold mt-0.5">Summary of all logged business expenditures for the month.</p>
            </div>
            <span className="bg-rose-100 text-rose-800 text-[10px] font-bold px-2.5 py-1 rounded-full">
              Total Spent: {fmt(totalMonthExpenses)}
            </span>
          </div>

          {monthExpenses.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Category Summary */}
              <div>
                <h5 className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-2.5">Spend by Category</h5>
                <div className="border border-gray-100 rounded-lg overflow-hidden divide-y">
                  {Object.entries(
                    monthExpenses.reduce((acc, curr) => {
                      acc[curr.category] = (acc[curr.category] || 0) + curr.amount;
                      return acc;
                    }, {} as Record<string, number>)
                  ).map(([cat, amount], cIdx) => (
                    <div key={`rep-cat-${cat}-${cIdx}`} className="flex justify-between p-2.5 text-xs font-semibold hover:bg-gray-50/50">
                      <span className="text-gray-700">{cat}</span>
                      <span className="font-bold text-gray-900">{fmt(amount)}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Detailed Ledger List */}
              <div>
                <h5 className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-2.5">Detailed Expense Log</h5>
                <div className="border border-gray-100 rounded-lg overflow-hidden divide-y max-h-[220px] overflow-y-auto">
                  {monthExpenses.map((exp, eIdx) => (
                    <div key={exp.id != null ? `rep-exp-${exp.id}-${eIdx}` : `rep-exp-${eIdx}`} className="p-2.5 hover:bg-gray-50/50 text-xs flex justify-between items-center">
                      <div>
                        <span className="font-bold text-gray-800 block">{exp.description}</span>
                        <span className="text-[9px] text-gray-400 font-mono">{exp.date} &bull; {exp.paymentMethod}</span>
                      </div>
                      <span className="font-bold text-rose-600 bg-rose-50 px-2 py-0.5 rounded text-[10px] font-mono">
                        {fmt(exp.amount)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="text-center py-6 text-gray-400 font-semibold italic text-xs">
              No operating expenditures logged for this month.
            </div>
          )}
        </div>

        <h4 className="font-bold text-gray-800 text-sm mb-3 mt-6">Monthly Sales Details</h4>
        <div className="overflow-x-auto border rounded-xl">{buildSalesTableHTML('monthly-sales-table', sales)}</div>

        <h4 className="font-bold text-gray-800 text-sm mb-3">Monthly Purchases Details</h4>
        <div className="overflow-x-auto border rounded-xl">{buildPurchasesTableHTML('monthly-purchases-table', pos)}</div>
      </div>
    );
  };

  // 4. Sales Report
  const renderReportSales = () => {
    const sales = salesOrders.filter(so => matchesStore(so.storeId) && isWithinDateRange(so.date));
    const totalSales = sales.reduce((sum, o) => sum + o.total, 0);
    const totalProfit = sales.reduce((sum, o) => sum + o.profit, 0);

    return (
      <div className="space-y-6">
        {renderDateFilterBar()}
        <div className={`grid ${canViewProfit ? 'grid-cols-2' : 'grid-cols-1'} gap-4`}>
          <div className="p-4 bg-gray-50 rounded-xl border border-gray-100">
            <div className="text-xs font-bold text-gray-400 mb-1">{t('Total Sales')}</div>
            <div className="text-2xl font-black text-gray-900">{fmt(totalSales)}</div>
          </div>
          {canViewProfit && (
            <div className="p-4 bg-gray-50 rounded-xl border border-gray-100">
              <div className="text-xs font-bold text-gray-400 mb-1">{t('Total Profit')}</div>
              <div className="text-2xl font-black text-emerald-600">{fmt(totalProfit)}</div>
            </div>
          )}
        </div>
        <div className="overflow-x-auto border rounded-xl">
          {buildSalesTableHTML('sales-report-table', sales)}
        </div>
      </div>
    );
  };

  // 5. Purchase Report
  const renderReportPurchase = () => {
    const pos = purchaseOrders.filter(po => matchesStore(po.storeId) && isWithinDateRange(po.date));
    const total = pos.reduce((sum, o) => sum + o.total, 0);

    return (
      <div className="space-y-6">
        {renderDateFilterBar()}
        <div className="p-4 bg-gray-50 rounded-xl border border-gray-100 w-full md:w-1/2">
          <div className="text-xs font-bold text-gray-400 mb-1">{t('Total Purchases')}</div>
          <div className="text-2xl font-black text-gray-900">{fmt(total)}</div>
        </div>
        <div className="overflow-x-auto border rounded-xl">
          {buildPurchasesTableHTML('purchase-report-table', pos)}
        </div>
      </div>
    );
  };

  // 6. Sales Outstanding (Receivables & Interactive Debt Repayment)
  const renderReportSalesOutstanding = () => {
    const queryLower = safeLower(debtSearch.trim());
    const activeCount = scopedDebtSummaries.filter(s => !s.isSettled).length;
    const paidCount = scopedDebtSummaries.filter(s => s.isSettled).length;
    const totalOutstanding = round2(scopedDebtSummaries.reduce((acc, s) => acc + s.remainingBalance, 0));
    const overdueTotal = round2(
      scopedDebtSummaries.filter(s => !s.isSettled && s.overdue).reduce((acc, s) => acc + s.remainingBalance, 0)
    );
    const totalCollected = round2(scopedDebtSummaries.reduce((acc, s) => acc + s.paidSoFar, 0));

    const filteredRows = scopedDebtSummaries.filter(s => {
      if (debtStatusFilter === 'active' && s.isSettled) return false;
      if (debtStatusFilter === 'paid' && !s.isSettled) return false;
      if (debtOverdueFilter === 'yes' && !s.overdue) return false;
      if (debtOverdueFilter === 'no' && s.overdue) return false;
      if (queryLower) {
        const hay = `${s.customer.name} ${s.customer.phone || ''} ${s.productNamesSummary} ${s.allOrders.map(o => o.order.soNumber).join(' ')}`.toLowerCase();
        if (!hay.includes(queryLower)) return false;
      }
      return true;
    });

    return (
      <div className="space-y-4">
        {/* Compact Unboxed Metrics Strip */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-gray-200 pb-3 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-gray-600">
            <span>
              {t('Active Debtors')}: <strong className="font-mono tabular-nums text-gray-900">{activeCount}</strong>
            </span>
            <span className="text-gray-300">·</span>
            <span>
              {t('Total Outstanding')}: <strong className="font-mono tabular-nums text-rose-600">{fmt(totalOutstanding)}</strong>
            </span>
            <span className="text-gray-300">·</span>
            <span>
              {t('Overdue')}: <strong className="font-mono tabular-nums text-amber-700">{fmt(overdueTotal)}</strong>
            </span>
            <span className="text-gray-300">·</span>
            <span>
              {t('Paid So Far')}: <strong className="font-mono tabular-nums text-emerald-700">{fmt(totalCollected)}</strong>
            </span>
          </div>
          <span className="text-[11px] text-gray-500">
            {t('Click any customer row to inspect orders & payment history')}
          </span>
        </div>

        {/* Search + Status Tabs + Overdue Filter */}
        <div className="flex flex-wrap items-center justify-between gap-3 no-print">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-gray-200 bg-gray-50 p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setDebtStatusFilter('active')}
                className={`px-3 py-1.5 rounded-md transition ${debtStatusFilter === 'active' ? 'bg-white text-gray-900 shadow-2xs border border-gray-200/60' : 'text-gray-600 hover:text-gray-900'}`}
              >
                {t('Active Unpaid')} ({activeCount})
              </button>
              <button
                type="button"
                onClick={() => setDebtStatusFilter('paid')}
                className={`px-3 py-1.5 rounded-md transition ${debtStatusFilter === 'paid' ? 'bg-white text-emerald-700 shadow-2xs border border-gray-200/60' : 'text-gray-600 hover:text-gray-900'}`}
              >
                {t('Paid')} ({paidCount})
              </button>
              <button
                type="button"
                onClick={() => setDebtStatusFilter('all')}
                className={`px-3 py-1.5 rounded-md transition ${debtStatusFilter === 'all' ? 'bg-white text-gray-900 shadow-2xs border border-gray-200/60' : 'text-gray-600 hover:text-gray-900'}`}
              >
                {t('All')} ({scopedDebtSummaries.length})
              </button>
            </div>

            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-gray-500 font-semibold">{t('Overdue')}:</span>
              <select
                value={debtOverdueFilter}
                onChange={(e) => setDebtOverdueFilter(e.target.value as 'all' | 'yes' | 'no')}
                className="px-2.5 py-1.5 border border-gray-200 rounded-lg bg-white text-xs font-semibold text-gray-700 outline-none focus:border-brand"
              >
                <option value="all">{t('All')}</option>
                <option value="yes">{t('Yes')}</option>
                <option value="no">{t('No')}</option>
              </select>
            </div>
          </div>

          <div className="relative min-w-[230px] flex-1 max-w-xs">
            <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={debtSearch}
              onChange={(e) => setDebtSearch(e.target.value)}
              placeholder={t('Search customer, phone, or SO #...')}
              className="w-full pl-8 pr-3 py-1.5 border border-gray-200 rounded-lg text-xs bg-white text-gray-800 outline-none focus:border-brand"
            />
          </div>
        </div>

        {/* Interactive Receivables Table */}
        <div className="overflow-x-auto border border-gray-200 rounded-xl">
          <table id="sales-out-table" className="w-full text-[13px] text-left">
            <thead className="bg-gray-50 border-b border-gray-200 text-gray-500 text-[10px] uppercase font-bold tracking-wider">
              <tr>
                <th className="p-3">{t('Customer')}</th>
                <th className="p-3">{t('Type')}</th>
                <th className="p-3">{t('Product Name')}</th>
                <th className="p-3">{t('Due Date')}</th>
                <th className="p-3 text-right">{t('Credit Limit')}</th>
                <th className="p-3 text-right">{t('Outstanding Balance')}</th>
                <th className="p-3 text-center">{t('Overdue')}</th>
                <th className="p-3 text-right no-print" data-csv-skip="true">{t('Action')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 font-medium text-gray-700">
              {filteredRows.map((summary, cIdx) => {
                const c = summary.customer;
                const latestPayment = summary.payments[0];
                return (
                  <tr
                    key={c.id != null ? `rep-c-${c.id}-${cIdx}` : `rep-c-${cIdx}`}
                    onClick={() => {
                      setSelectedDebtCustomerId(c.id);
                      setDebtDrawerTab('orders');
                    }}
                    className="hover:bg-slate-50/90 cursor-pointer transition-colors"
                  >
                    <td className="p-3">
                      <div className="font-bold text-gray-900">{c.name}</div>
                      <div className="text-[11px] text-gray-500">
                        {summary.unpaidOrders.length > 0
                          ? `${summary.unpaidOrders.length} ${t('unpaid order(s)')}`
                          : summary.isSettled
                          ? t('Settled in full')
                          : t('Opening Balance')}
                        {c.phone ? ` · ${c.phone}` : ''}
                      </div>
                    </td>
                    <td className="p-3">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${c.type === 'Wholesale' ? 'bg-amber-50 text-amber-800 border border-amber-200' : 'bg-blue-50 text-blue-800 border border-blue-200'}`}>
                        {t(c.type)}
                      </span>
                    </td>
                    <td className="p-3 text-gray-600 font-medium max-w-[240px] truncate" title={summary.productNamesSummary}>
                      {summary.productNamesSummary}
                    </td>
                    <td className="p-3 font-mono text-xs text-gray-600 tabular-nums">
                      {summary.earliestDueDate || (summary.isSettled ? '—' : t('No Due Date'))}
                    </td>
                    <td className="p-3 text-right font-mono tabular-nums text-gray-600">{fmt(c.creditLimit || 0)}</td>
                    <td className={`p-3 text-right font-mono tabular-nums font-black ${summary.isSettled ? 'text-emerald-700' : 'text-rose-600'}`}>
                      {fmt(summary.remainingBalance)}
                    </td>
                    <td className="p-3 text-center">
                      {summary.isSettled ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          {t('Paid')}
                        </span>
                      ) : summary.overdue ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                          {t('Yes')}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          {t('No')}
                        </span>
                      )}
                    </td>
                    <td className="p-3 text-right no-print" data-csv-skip="true" onClick={(e) => e.stopPropagation()}>
                      {!summary.isSettled ? (
                        <button
                          type="button"
                          onClick={() => openRecordPaymentModal(summary)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-brand text-white hover:opacity-90 text-xs font-bold transition shadow-2xs"
                        >
                          <CreditCard className="w-3.5 h-3.5" />
                          {t('Record Payment')}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            if (latestPayment) {
                              setDebtReceiptData({
                                receiptNumber: latestPayment.receiptNumber || `DRCP-${String(latestPayment.id).slice(-6)}`,
                                customerName: c.name,
                                customerPhone: c.phone,
                                paymentDate: latestPayment.paymentDate,
                                method: latestPayment.method,
                                reference: latestPayment.reference,
                                previousBalance: round2(latestPayment.amount + summary.remainingBalance),
                                paidNow: latestPayment.amount,
                                remainingBalance: summary.remainingBalance,
                                receivedBy: latestPayment.receivedBy,
                                paidOrderNumbers: [latestPayment.soNumber],
                                companyId: currentCompanyId ?? c.companyId ?? null,
                                storeId: currentStoreId ?? c.storeId ?? null
                              });
                            } else {
                              setSelectedDebtCustomerId(c.id);
                              setDebtDrawerTab('history');
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 text-xs font-semibold transition"
                        >
                          <Receipt className="w-3.5 h-3.5 text-emerald-600" />
                          {t('Receipt')}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {filteredRows.length === 0 && (
                <tr>
                  <td colSpan={8} className="text-center py-8 text-gray-400 font-semibold">{t('No records found')}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  // 7. Purchase Outstanding (Interactive Supplier Payables Ledger & Repayment)
  const renderReportPurchaseOutstanding = () => {
    const queryLower = safeLower(payableSearch.trim());
    const activeCount = scopedPayableSummaries.filter(s => s.remainingBalance > 0.005).length;
    const paidCount = scopedPayableSummaries.filter(s => s.remainingBalance <= 0.005).length;
    const totalPayable = round2(scopedPayableSummaries.reduce((acc, s) => acc + s.remainingBalance, 0));
    const overduePayable = round2(
      scopedPayableSummaries.filter(s => s.remainingBalance > 0.005 && s.overdue).reduce((acc, s) => acc + s.remainingBalance, 0)
    );
    const totalPaid = round2(scopedPayableSummaries.reduce((acc, s) => acc + s.paidSoFar, 0));

    const filteredPayables = scopedPayableSummaries.filter(s => {
      const isSettled = s.remainingBalance <= 0.005;
      if (payableStatusFilter === 'active' && isSettled) return false;
      if (payableStatusFilter === 'paid' && !isSettled) return false;
      if (payableOverdueFilter === 'yes' && !s.overdue) return false;
      if (payableOverdueFilter === 'no' && s.overdue) return false;
      if (queryLower) {
        const hay = `${s.supplier.name} ${s.supplier.phone || ''} ${s.productSummary} ${s.allCreditPOs.map(p => p.poNumber).join(' ')}`.toLowerCase();
        if (!hay.includes(queryLower)) return false;
      }
      return true;
    });

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-gray-200 pb-3 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-gray-600">
            <span>
              {t('Active Creditors')}: <strong className="font-mono tabular-nums text-gray-900">{activeCount}</strong>
            </span>
            <span className="text-gray-300">·</span>
            <span>
              {t('Total Payable Balance')}: <strong className="font-mono tabular-nums text-orange-600">{fmt(totalPayable)}</strong>
            </span>
            <span className="text-gray-300">·</span>
            <span>
              {t('Overdue')}: <strong className="font-mono tabular-nums text-rose-600">{fmt(overduePayable)}</strong>
            </span>
            <span className="text-gray-300">·</span>
            <span>
              {t('Paid to Suppliers')}: <strong className="font-mono tabular-nums text-emerald-700">{fmt(totalPaid)}</strong>
            </span>
          </div>
          <span className="text-[11px] text-gray-500">
            {t('Click any supplier row to inspect PO bills & payment history')}
          </span>
        </div>

        {/* Search + Tabs + Overdue */}
        <div className="flex flex-wrap items-center justify-between gap-3 no-print">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-gray-200 bg-gray-50 p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setPayableStatusFilter('active')}
                className={`px-3 py-1.5 rounded-md transition ${payableStatusFilter === 'active' ? 'bg-white text-gray-900 shadow-2xs border border-gray-200/60' : 'text-gray-600 hover:text-gray-900'}`}
              >
                {t('Active Unpaid')} ({activeCount})
              </button>
              <button
                type="button"
                onClick={() => setPayableStatusFilter('paid')}
                className={`px-3 py-1.5 rounded-md transition ${payableStatusFilter === 'paid' ? 'bg-white text-emerald-700 shadow-2xs border border-gray-200/60' : 'text-gray-600 hover:text-gray-900'}`}
              >
                {t('Paid')} ({paidCount})
              </button>
              <button
                type="button"
                onClick={() => setPayableStatusFilter('all')}
                className={`px-3 py-1.5 rounded-md transition ${payableStatusFilter === 'all' ? 'bg-white text-gray-900 shadow-2xs border border-gray-200/60' : 'text-gray-600 hover:text-gray-900'}`}
              >
                {t('All')} ({scopedPayableSummaries.length})
              </button>
            </div>

            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-gray-500 font-semibold">{t('Overdue')}:</span>
              <select
                value={payableOverdueFilter}
                onChange={(e) => setPayableOverdueFilter(e.target.value as 'all' | 'yes' | 'no')}
                className="px-2.5 py-1.5 border border-gray-200 rounded-lg bg-white text-xs font-semibold text-gray-700 outline-none focus:border-brand"
              >
                <option value="all">{t('All')}</option>
                <option value="yes">{t('Yes')}</option>
                <option value="no">{t('No')}</option>
              </select>
            </div>
          </div>

          <div className="relative min-w-[230px] flex-1 max-w-xs">
            <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={payableSearch}
              onChange={(e) => setPayableSearch(e.target.value)}
              placeholder={t('Search supplier or PO #...')}
              className="w-full pl-8 pr-3 py-1.5 border border-gray-200 rounded-lg text-xs bg-white text-gray-800 outline-none focus:border-brand"
            />
          </div>
        </div>

        <div className="overflow-x-auto border border-gray-200 rounded-xl">
          <table id="purchase-out-table" className="w-full text-[13px] text-left">
            <thead className="bg-gray-50 border-b border-gray-200 text-gray-500 text-[10px] uppercase font-bold tracking-wider">
              <tr>
                <th className="p-3">{t('Supplier')}</th>
                <th className="p-3">{t('Items / PO Reference')}</th>
                <th className="p-3">{t('Due Date')}</th>
                <th className="p-3 text-right">{t('Total Billed')}</th>
                <th className="p-3 text-right">{t('Paid So Far')}</th>
                <th className="p-3 text-right">{t('Amount Payable')}</th>
                <th className="p-3 text-center">{t('Overdue')}</th>
                <th className="p-3 text-right no-print" data-csv-skip="true">{t('Action')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 font-medium text-gray-700">
              {filteredPayables.map((summary, sIdx) => {
                const isSettled = summary.remainingBalance <= 0.005;
                return (
                  <tr
                    key={summary.supplier.id != null ? `rep-sup-pay-${summary.supplier.id}-${sIdx}` : `rep-sup-pay-${sIdx}`}
                    onClick={() => {
                      setSelectedPayableSupplierId(summary.supplier.id);
                      setPayableDrawerTab('orders');
                    }}
                    className="hover:bg-slate-50/90 cursor-pointer transition-colors"
                  >
                    <td className="p-3">
                      <div className="font-bold text-gray-900">{summary.supplier.name}</div>
                      <div className="text-[11px] text-gray-500">
                        {summary.unpaidPOs.length > 0
                          ? `${summary.unpaidPOs.length} ${t('unpaid PO(s)')}`
                          : t('Settled in full')}
                        {summary.supplier.phone ? ` · ${summary.supplier.phone}` : ''}
                      </div>
                    </td>
                    <td className="p-3 text-gray-600 font-medium max-w-[230px] truncate" title={summary.productSummary}>
                      {summary.productSummary}
                    </td>
                    <td className="p-3 font-mono text-xs text-gray-600 tabular-nums">
                      {summary.dueDate || (isSettled ? '—' : t('No Due Date'))}
                    </td>
                    <td className="p-3 text-right font-mono tabular-nums text-gray-800">{fmt(summary.totalPayable)}</td>
                    <td className="p-3 text-right font-mono tabular-nums text-emerald-700 font-semibold">{fmt(summary.paidSoFar)}</td>
                    <td className={`p-3 text-right font-mono tabular-nums font-black ${isSettled ? 'text-emerald-700' : 'text-orange-600'}`}>
                      {fmt(summary.remainingBalance)}
                    </td>
                    <td className="p-3 text-center">
                      {isSettled ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">{t('Paid')}</span>
                      ) : summary.overdue ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">{t('Yes')}</span>
                      ) : (
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">{t('No')}</span>
                      )}
                    </td>
                    <td className="p-3 text-right no-print" data-csv-skip="true" onClick={(e) => e.stopPropagation()}>
                      {!isSettled ? (
                        <button
                          type="button"
                          onClick={() => openSupplierPayModal(summary)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-brand text-white hover:opacity-90 text-xs font-bold transition shadow-2xs"
                        >
                          <CreditCard className="w-3.5 h-3.5" />
                          {t('Pay Supplier')}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPayableSupplierId(summary.supplier.id);
                            setPayableDrawerTab('history');
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 text-xs font-semibold transition"
                        >
                          <History className="w-3.5 h-3.5 text-emerald-600" />
                          {t('History')}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {filteredPayables.length === 0 && (
                <tr>
                  <td colSpan={8} className="text-center py-8 text-gray-400 font-semibold">{t('No supplier payables found')}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  // 8. Low Stock Items Report
  const renderReportLowStock = () => {
    const storeList = currentStoreId ? [currentStoreId] : companyStoreIds;
    const lowStockItems = stockItems.filter(p =>
      isProductLowStockForScope(p, { currentStoreId, activeStoreIds: storeList })
    );

    const getItemQty = (p: StockItem) =>
      getScopedStockQty(p, { currentStoreId, activeStoreIds: storeList });

    return (
      <div className="overflow-x-auto border rounded-xl">
        <table id="lowstock-table" className="w-full text-[13px] text-left">
          <thead className="bg-gray-50 border-b text-gray-500 text-[10px] uppercase font-bold tracking-wider">
            <tr>
              <th className="p-3">{t('Product')}</th>
              <th className="p-3">Code</th>
              <th className="p-3">{t('Category')}</th>
              <th className="p-3 text-center font-bold">Alert Qty</th>
              <th className="p-3 text-center font-bold">Current Stock</th>
              {canViewProfit && <th className="p-3 text-right">{t('Total Value')}</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 font-medium text-gray-700">
            {lowStockItems.map((p, pIdx) => {
              const qty = getItemQty(p);
              const mainQty = p.useSubUnitPricing ? qty / (p.subUnitConversion || 1) : qty;
              const value = mainQty * p.purchasePrice;
              return (
                <tr key={p.id != null ? `rep-low-${p.id}-${pIdx}` : `rep-low-${pIdx}`} className="hover:bg-red-50/30">
                  <td className="p-3 font-bold text-gray-900">{p.name}</td>
                  <td className="p-3 font-mono font-bold text-gray-500">{p.code}</td>
                  <td className="p-3">
                    <span className="px-2 py-0.5 rounded-full bg-gray-100 text-[10px] font-bold">
                      {p.category}
                    </span>
                  </td>
                  <td className="p-3 text-center font-bold text-gray-500">{p.lowStockQty}</td>
                  <td className="p-3 text-center font-black text-red-600">{qty}</td>
                  {canViewProfit && <td className="p-3 text-right font-black text-gray-900">{fmt(value)}</td>}
                </tr>
              );
            })}
            {lowStockItems.length === 0 && (
              <tr>
                <td colSpan={canViewProfit ? 6 : 5} className="text-center py-8 text-gray-400 font-semibold">{t('All items sufficiently stocked')}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    );
  };

  // 9. Purchase Order Details Report
  const renderReportPODetails = () => {
    const pos = purchaseOrders.filter(po => matchesStore(po.storeId) && isWithinDateRange(po.date));

    return (
      <div className="space-y-4">
        {renderDateFilterBar()}
        <div className="overflow-x-auto border rounded-xl">
        <table id="po-details-table" className="w-full text-[13px] text-left">
          <thead className="bg-gray-50 border-b text-gray-500 text-[10px] uppercase font-bold tracking-wider">
            <tr>
              <th className="p-3">PO Number</th>
              <th className="p-3">{t('Product')}</th>
              <th className="p-3">{t('Supplier')}</th>
              <th className="p-3">{t('Store')}</th>
              <th className="p-3 text-center">Qty</th>
              <th className="p-3 text-right">{t('Cost')}</th>
              <th className="p-3 text-right">{t('Total')}</th>
              <th className="p-3">{t('Status')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 font-medium text-gray-700">
            {pos.flatMap(po => (po.items || []).map((item, idx) => (
              <tr key={`${po.id}-${idx}`} className="hover:bg-gray-50/50">
                <td className="p-3 font-bold text-brand">{po.poNumber}</td>
                <td className="p-3 font-bold text-gray-900">{getProductName(item.productId)}</td>
                <td className="p-3 font-bold text-gray-700">{getSupplierName(po.supplierId)}</td>
                <td className="p-3 text-gray-500">{getStoreName(po.storeId)}</td>
                <td className="p-3 text-center font-mono font-bold">{item.qty}</td>
                <td className="p-3 text-right">{fmt(item.cost)}</td>
                <td className="p-3 text-right font-black text-gray-900">{fmt(item.qty * item.cost)}</td>
                <td className="p-3">
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${po.status === 'Received' ? 'bg-green-100 text-green-800' : 'bg-orange-100 text-orange-800'}`}>
                    {t(po.status)}
                  </span>
                </td>
              </tr>
            )))}
            {pos.length === 0 && (
              <tr>
                <td colSpan={8} className="text-center py-8 text-gray-400 font-semibold">{t('No records found')}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

  // --- GENERAL INNER HTML TABLE BUILDERS ---

  function buildSalesTableHTML(tableId: string, orders: SalesOrder[]) {
    return (
      <table id={tableId} className="w-full text-[13px] text-left">
        <thead className="bg-gray-50 border-b text-gray-500 text-[10px] uppercase font-bold tracking-wider">
          <tr>
            <th className="p-3">SO Number</th>
            <th className="p-3">{t('Product')}</th>
            <th className="p-3">{t('Date')}</th>
            <th className="p-3">{t('Customer')}</th>
            <th className="p-3">{t('Type')}</th>
            <th className="p-3 text-center">{t('Qty')}</th>
            <th className="p-3 text-right">{t('Price')}</th>
            <th className="p-3 text-right">{t('Total')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 font-medium text-gray-700">
          {orders.flatMap(so => (so.items || []).map((item, idx) => (
            <tr key={`${so.id}-${idx}`} className="hover:bg-gray-50/50">
              <td className="p-3 font-bold text-brand">{so.soNumber}</td>
              <td className="p-3 font-bold text-gray-900">{getProductName(item.productId)}</td>
              <td className="p-3 text-gray-500 font-semibold">{so.date}</td>
              <td className="p-3 text-gray-700">{getCustomerName(so.customerId)}</td>
              <td className="p-3">
                <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${so.priceType === 'Wholesale' ? 'bg-amber-100 text-amber-800' : 'bg-blue-100 text-blue-800'}`}>
                  {t(so.priceType)}
                </span>
              </td>
              <td className="p-3 text-center font-mono font-bold">{item.qty}</td>
              <td className="p-3 text-right">{fmt(item.price)}</td>
              <td className="p-3 text-right font-black text-emerald-600">{fmt(item.qty * item.price)}</td>
            </tr>
          )))}
          {orders.length === 0 && (
            <tr>
              <td colSpan={8} className="text-center py-8 text-gray-500">{t('No records found')}</td>
            </tr>
          )}
        </tbody>
    </table>
    );
  }

  function buildPurchasesTableHTML(tableId: string, orders: PurchaseOrder[]) {
    return (
      <table id={tableId} className="w-full text-[13px] text-left">
        <thead className="bg-gray-50 border-b text-gray-500 text-[10px] uppercase font-bold tracking-wider">
          <tr>
            <th className="p-3">PO Number</th>
            <th className="p-3">{t('Product')}</th>
            <th className="p-3">{t('Date')}</th>
            <th className="p-3">{t('Supplier')}</th>
            <th className="p-3 text-center">Qty</th>
            <th className="p-3 text-right">{t('Cost')}</th>
            <th className="p-3 text-right">{t('Total')}</th>
            <th className="p-3">{t('Status')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 font-medium text-gray-700">
          {orders.flatMap(po => (po.items || []).map((item, idx) => (
            <tr key={`${po.id}-${idx}`} className="hover:bg-gray-50/50">
              <td className="p-3 font-bold text-brand">{po.poNumber}</td>
              <td className="p-3 font-bold text-gray-900">{getProductName(item.productId)}</td>
              <td className="p-3 text-gray-500 font-semibold">{po.date}</td>
              <td className="p-3 text-gray-700">{getSupplierName(po.supplierId)}</td>
              <td className="p-3 text-center font-mono font-bold">{item.qty}</td>
              <td className="p-3 text-right">{fmt(item.cost)}</td>
              <td className="p-3 text-right font-black text-gray-900">{fmt(item.qty * item.cost)}</td>
              <td className="p-3">
                <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${po.status === 'Received' ? 'bg-green-100 text-green-800' : 'bg-orange-100 text-orange-800'}`}>
                  {t(po.status)}
                </span>
              </td>
            </tr>
          )))}
          {orders.length === 0 && (
            <tr>
              <td colSpan={8} className="text-center py-8 text-gray-500">{t('No records found')}</td>
            </tr>
          )}
        </tbody>
      </table>
    );
  }

  const renderReportShifts = () => {
    const filteredShifts = posShifts.filter(s => {
      const storeMatch = selectedShiftStoreId === 'all' || s.storeId === Number(selectedShiftStoreId);
      const userMatch = selectedShiftUserId === 'all' || s.userId === Number(selectedShiftUserId);
      const statusMatch = selectedShiftStatus === 'all' || s.status === selectedShiftStatus;
      const dateMatch = isWithinDateRange(s.openTime ? s.openTime.split('T')[0] : '');
      return storeMatch && userMatch && statusMatch && dateMatch;
    });

    const totalSessions = filteredShifts.length;
    const totalOpeningFloat = filteredShifts.reduce((sum, s) => sum + s.openingFloat, 0);
    const totalExpectedSales = filteredShifts.reduce((sum, s) => sum + (s.expectedCashSales || 0), 0);
    const totalActualCollected = filteredShifts.reduce((sum, s) => {
      if (s.status === 'Closed') {
        return sum + (s.closingCashActual || 0);
      }
      return sum + s.openingFloat + (s.expectedCashSales || 0); // theoretical for open
    }, 0);
    const totalVariance = filteredShifts.reduce((sum, s) => sum + (s.variance || 0), 0);

    return (
      <div className="space-y-6">
        {renderDateFilterBar()}
        {/* Summary KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 no-print">
          <div className="bg-slate-50 border p-4 rounded-xl flex items-center justify-between">
            <div>
              <span className="text-[10px] font-black uppercase tracking-wider text-gray-400 block">Total Shift Sessions</span>
              <span className="text-xl font-black text-slate-800 mt-1 block">{totalSessions}</span>
            </div>
            <div className="bg-slate-200/50 text-slate-600 p-2.5 rounded-lg">
              <Calendar className="w-5 h-5" />
            </div>
          </div>

          <div className="bg-emerald-50/50 border border-emerald-100 p-4 rounded-xl flex items-center justify-between">
            <div>
              <span className="text-[10px] font-black uppercase tracking-wider text-emerald-600 block">Expected Drawer Cash</span>
              <span className="text-xl font-black text-emerald-800 mt-1 block">
                {formatMoney(totalOpeningFloat + totalExpectedSales, currency, exchangeRate)}
              </span>
            </div>
            <div className="bg-emerald-100/50 text-emerald-600 p-2.5 rounded-lg">
              <Coins className="w-5 h-5" />
            </div>
          </div>

          <div className="bg-indigo-50/50 border border-indigo-100 p-4 rounded-xl flex items-center justify-between">
            <div>
              <span className="text-[10px] font-black uppercase tracking-wider text-indigo-600 block">Actual Cash Counted</span>
              <span className="text-xl font-black text-indigo-800 mt-1 block">
                {formatMoney(totalActualCollected, currency, exchangeRate)}
              </span>
            </div>
            <div className="bg-indigo-100/50 text-indigo-600 p-2.5 rounded-lg">
              <TrendingUp className="w-5 h-5" />
            </div>
          </div>

          <div className={`border p-4 rounded-xl flex items-center justify-between ${
            totalVariance < 0 ? 'bg-red-50/50 border-red-100' : totalVariance > 0 ? 'bg-amber-50/50 border-amber-100' : 'bg-green-50/50 border-green-100'
          }`}>
            <div>
              <span className={`text-[10px] font-black uppercase tracking-wider block ${
                totalVariance < 0 ? 'text-red-500' : totalVariance > 0 ? 'text-amber-600' : 'text-green-600'
              }`}>Net Cash Variance</span>
              <span className={`text-xl font-black mt-1 block ${
                totalVariance < 0 ? 'text-red-700' : totalVariance > 0 ? 'text-amber-700' : 'text-green-700'
              }`}>
                {totalVariance > 0 ? '+' : ''}{formatMoney(totalVariance, currency, exchangeRate)}
              </span>
            </div>
            <div className={`p-2.5 rounded-lg ${
              totalVariance < 0 ? 'bg-red-100/50 text-red-600' : totalVariance > 0 ? 'bg-amber-100/50 text-amber-600' : 'bg-green-100/50 text-green-600'
            }`}>
              <AlertCircle className="w-5 h-5" />
            </div>
          </div>
        </div>

        {/* Filter Controls */}
        <div className="flex flex-col sm:flex-row items-center gap-3 bg-gray-50 p-4 rounded-xl border no-print">
          <div className="w-full sm:w-1/3 space-y-1">
            <label className="text-[9px] font-black uppercase tracking-wider text-gray-400 block">Filter Store</label>
            <select
              value={selectedShiftStoreId}
              onChange={(e) => setSelectedShiftStoreId(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-white border rounded-lg text-xs font-semibold outline-none text-gray-800"
            >
              <option key="__all_shift_stores__" value="all">All Stores / Depots</option>
              {companyStores.map((st, stIdx) => (
                <option key={st.id != null ? `rep-shift-st-${st.id}-${stIdx}` : `rep-shift-st-${stIdx}`} value={st.id}>{st.name}</option>
              ))}
            </select>
          </div>

          <div className="w-full sm:w-1/3 space-y-1">
            <label className="text-[9px] font-black uppercase tracking-wider text-gray-400 block">Filter Status</label>
            <select
              value={selectedShiftStatus}
              onChange={(e) => setSelectedShiftStatus(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-white border rounded-lg text-xs font-semibold outline-none text-gray-800"
            >
              <option key="__all_shift_sessions__" value="all">All Sessions</option>
              <option key="__shift_open__" value="Open">Active (Open)</option>
              <option key="__shift_closed__" value="Closed">Reconciled (Closed)</option>
            </select>
          </div>
        </div>

        {/* Table View */}
        <div className="overflow-x-auto border border-gray-100 rounded-xl bg-white shadow-xs">
          <table className="w-full text-left border-collapse" id="report-shifts-table">
            <thead>
              <tr className="bg-gray-900 text-white text-[10px] font-black uppercase tracking-wider">
                <th className="py-3 px-4">Session Ref</th>
                <th className="py-3 px-4">Store / Depot</th>
                <th className="py-3 px-4">Cashier / User</th>
                <th className="py-3 px-4">Opened / Closed</th>
                <th className="py-3 px-4 text-right">Float</th>
                <th className="py-3 px-4 text-right">Sales</th>
                <th className="py-3 px-4 text-right">Actual Count</th>
                <th className="py-3 px-4 text-right">Variance</th>
                <th className="py-3 px-4 text-center">Status</th>
                <th className="py-3 px-4 text-center no-print">Actions</th>
              </tr>
            </thead>
              <tbody className="divide-y text-xs font-semibold text-gray-700 font-sans">
              {filteredShifts.map((s, sIdx) => {
                const storeObj = stores.find(st => st.id === s.storeId);
                const dropsTotal = (s.cashDrops || []).reduce((sum, d) => sum + (Number(d.amount) || 0), 0);
                const theoreticalTotal = s.openingFloat + (s.expectedCashSales || 0) - (s.drawerExpensesTotal || 0) - dropsTotal;
                const isExpanded = expandedShiftId === s.id;
                const verStatus = s.verificationStatus || (s.status === 'Closed' ? (Math.abs(s.variance || 0) > 0.01 ? 'Pending Review' : 'Verified') : undefined);

                return (
                  <React.Fragment key={s.id != null ? `rep-shift-frag-${s.id}-${sIdx}` : `rep-shift-frag-${sIdx}`}>
                    <tr className="hover:bg-slate-50/50 transition duration-150">
                      <td className="py-3.5 px-4 font-mono font-bold text-gray-900">
                        <div>#SH-{String(s.id).padStart(4, '0')}</div>
                        {s.blindClose && (
                          <span className="text-[9px] font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-100">Blind Close</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4">{storeObj?.name || `Store #${s.storeId}`}</td>
                      <td className="py-3.5 px-4">
                        <span className="flex items-center gap-1.5 mt-0.5">
                          <User className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                          <span>{s.username}</span>
                        </span>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-[10px] text-gray-500">
                        <div className="flex flex-col">
                          <span>O: {new Date(s.openTime).toLocaleDateString()} {new Date(s.openTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                          {s.closeTime && (
                            <span>C: {new Date(s.closeTime).toLocaleDateString()} {new Date(s.closeTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-gray-900">{formatMoney(s.openingFloat, currency, exchangeRate)}</td>
                      <td className="py-3.5 px-4 text-right font-mono text-emerald-600 font-bold">
                        <div>+{formatMoney(s.expectedCashSales || 0, currency, exchangeRate)}</div>
                        {dropsTotal > 0 && (
                          <div className="text-[9px] text-amber-600 font-semibold">Drops: -{formatMoney(dropsTotal, currency, exchangeRate)}</div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono font-bold text-slate-800">
                        {s.status === 'Closed' ? formatMoney(s.closingCashActual || 0, currency, exchangeRate) : formatMoney(theoreticalTotal, currency, exchangeRate)}
                      </td>
                      <td className={`py-3.5 px-4 text-right font-mono font-black ${
                        s.status === 'Open' ? 'text-gray-400' : (s.variance || 0) < 0 ? 'text-red-600 bg-red-50/30' : (s.variance || 0) > 0 ? 'text-amber-600 bg-amber-50/30' : 'text-green-600 bg-green-50/30'
                      }`}>
                        {s.status === 'Open' ? '-' : `${(s.variance || 0) > 0 ? '+' : ''}${formatMoney(s.variance || 0, currency, exchangeRate)}`}
                      </td>
                      <td className="py-3.5 px-4 text-center space-y-1">
                        <div>
                          <span className={`px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-wider border ${
                            s.status === 'Open' 
                              ? 'bg-amber-50 text-amber-700 border-amber-200' 
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          }`}>
                            {s.status}
                          </span>
                        </div>
                        {verStatus && (
                          <div>
                            <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${
                              verStatus === 'Verified'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : verStatus === 'Flagged'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-amber-50 text-amber-700 border-amber-200'
                            }`}>
                              {verStatus}
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-center no-print">
                        <div className="flex items-center justify-center gap-1 flex-wrap">
                          <button
                            onClick={() => setExpandedShiftId(isExpanded ? null : s.id)}
                            className="text-[10px] bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-2.5 py-1 rounded transition"
                          >
                            {isExpanded ? 'Hide Details' : 'View Ledger'}
                          </button>
                          {canVerifyShifts && s.status === 'Closed' && onVerifyPosShift && verStatus !== 'Verified' && (
                            <button
                              type="button"
                              onClick={() => onVerifyPosShift(s.id, 'Verified')}
                              className="text-[10px] bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 font-bold px-2 py-1 rounded transition flex items-center gap-1"
                              title="Verify shift cash count"
                            >
                              <ShieldCheck className="w-3 h-3" /> Verify
                            </button>
                          )}
                          {canVerifyShifts && s.status === 'Closed' && onVerifyPosShift && verStatus !== 'Flagged' && (
                            <button
                              type="button"
                              onClick={() => onVerifyPosShift(s.id, 'Flagged')}
                              className="text-[10px] bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold px-2 py-1 rounded transition flex items-center gap-1"
                              title="Flag variance for audit"
                            >
                              <Flag className="w-3 h-3" /> Flag
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>

                    {/* Expanded Drawer row */}
                    {isExpanded && (
                      <tr>
                        <td colSpan={10} className="bg-slate-50/60 p-5 border-t border-b border-slate-200/80">
                          <div className="space-y-4 max-w-4xl">
                            <h5 className="font-black text-gray-900 text-xs uppercase tracking-wider flex items-center gap-1.5 border-b pb-2">
                              <FileText className="w-4 h-4 text-indigo-600" /> Compiled Shift Invoice Log
                            </h5>

                            {(s.cashDrops || []).length > 0 && (
                              <div className="bg-amber-50/60 p-3 rounded-xl border border-amber-200 text-[11px] space-y-1">
                                <strong className="font-bold uppercase tracking-wider block text-[9px] text-amber-800">
                                  Mid-Shift Safe Cash Drops ({formatMoney(dropsTotal, currency, exchangeRate)}):
                                </strong>
                                {(s.cashDrops || []).map(drop => (
                                  <div key={drop.id} className="flex justify-between font-mono text-gray-700">
                                    <span>• {drop.reason || 'Safe Drop'} ({drop.droppedBy})</span>
                                    <span className="font-bold text-amber-800">-{formatMoney(drop.amount, currency, exchangeRate)}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                            
                            {s.notes && (
                              <div className="bg-white p-3 rounded-xl border text-[11px] text-gray-600 italic">
                                <strong className="font-bold uppercase tracking-wider block text-[9px] text-gray-400 mb-1">Session Closure Notes:</strong>
                                "{s.notes}"
                              </div>
                            )}

                            <div className="bg-white rounded-xl border overflow-hidden">
                              <table className="w-full text-left">
                                <thead className="bg-slate-100/80 text-[10px] font-black text-slate-600 uppercase tracking-wider border-b">
                                  <tr>
                                    <th className="py-2.5 px-3">Order Ref</th>
                                    <th className="py-2.5 px-3">Date</th>
                                    <th className="py-2.5 px-3">Billing Mode</th>
                                    <th className="py-2.5 px-3 text-right">Total Invoice</th>
                                    {canViewProfit && <th className="py-2.5 px-3 text-right text-green-700">Estimated Profit</th>}
                                  </tr>
                                </thead>
                                <tbody className="text-xs font-semibold text-gray-700 divide-y">
                                  {salesOrders.filter(so => s.salesOrderIds?.includes(so.id)).map((so, soIdx) => (
                                    <tr key={so.id != null ? `rep-shift-so-${so.id}-${soIdx}` : `rep-shift-so-${soIdx}`} className="hover:bg-slate-50">
                                      <td className="py-2 px-3 font-mono font-bold text-gray-900">{so.soNumber}</td>
                                      <td className="py-2 px-3">{so.date}</td>
                                      <td className="py-2 px-3">
                                        <span className={`text-[9px] font-black px-1.5 py-0.5 rounded border uppercase ${
                                          so.priceType === 'Wholesale' ? 'bg-red-50 text-red-700 border-red-200' : 'bg-blue-50 text-blue-700 border-blue-200'
                                        }`}>
                                          {so.priceType}
                                        </span>
                                      </td>
                                      <td className="py-2 px-3 text-right font-mono font-bold">{formatMoney(so.total, currency, exchangeRate)}</td>
                                      {canViewProfit && <td className="py-2 px-3 text-right font-mono text-green-600 font-bold">+{formatMoney(so.profit, currency, exchangeRate)}</td>}
                                    </tr>
                                  ))}
                                  {(!s.salesOrderIds || s.salesOrderIds.length === 0) && (
                                    <tr>
                                      <td colSpan={canViewProfit ? 5 : 4} className="py-4 text-center text-gray-400 font-bold text-xs">{t('No transaction was registered in this shift.')}</td>
                                    </tr>
                                  )}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}

              {filteredShifts.length === 0 && (
                <tr>
                  <td colSpan={10} className="text-center py-10 text-gray-400 font-black text-xs">{t('No drawer shift sessions match your query.')}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  const renderReportUnitVelocity = () => {
    // 1. Calculate analyzed duration
    const effStart = reportStartDate || txStartDate;
    const effEnd = reportEndDate || txEndDate;
    const startMs = new Date(effStart).getTime();
    const endMs = new Date(effEnd).getTime();
    const msDiff = endMs - startMs;
    const daysCount = Math.max(1, Math.ceil(msDiff / (1000 * 60 * 60 * 24)) + 1);

    // 2. Filter orders
    const filteredOrders = salesOrders.filter(o => {
      if (o.status === 'Voided') return false;
      const orderDate = o.date; // YYYY-MM-DD
      const dateInRange = orderDate >= effStart && orderDate <= effEnd;
      const storeMatch = velocityStoreId === 'all' || o.storeId === Number(velocityStoreId);
      return dateInRange && storeMatch;
    });

    // 3. Aggregate sales by product
    const velocityMap: Record<number, {
      bulkCount: number;      // Packages sold
      subCount: number;       // Loose units sold
      bulkBaseUnits: number;  // Base units sold as package
      subBaseUnits: number;   // Base units sold loose
      bulkRevenue: number;
      subRevenue: number;
    }> = {};

    filteredOrders.forEach(o => {
      (o.items || []).forEach(item => {
        const pId = item.productId;
        const p = stockItems.find(x => x.id === pId);
        if (!p) return;

        if (!velocityMap[pId]) {
          velocityMap[pId] = {
            bulkCount: 0,
            subCount: 0,
            bulkBaseUnits: 0,
            subBaseUnits: 0,
            bulkRevenue: 0,
            subRevenue: 0
          };
        }

        const stats = velocityMap[pId];
        const qty = item.qty || 0;
        const conversion = p.subUnitConversion || 1;
        const isLoose = item.unitType === 'sub';

        if (isLoose) {
          stats.subCount += qty;
          stats.subBaseUnits += qty;
          stats.subRevenue += qty * (item.price || 0);
        } else {
          stats.bulkCount += qty;
          stats.bulkBaseUnits += qty * conversion;
          stats.bulkRevenue += qty * (item.price || 0);
        }
      });
    });

    // 4. Gather products matching filters (and registered in currentStoreId when selected)
    const displayProducts = stockItems.filter(p => {
      if (currentStoreId && !isProductRegisteredInStore(p, currentStoreId)) return false;
      const matchesSearch = safeLower(p.name).includes(velocitySearch.toLowerCase()) || safeLower(p.code).includes(velocitySearch.toLowerCase());
      const matchesCategory = velocityCategory === 'all' || p.category === velocityCategory;
      return matchesSearch && matchesCategory;
    });

    // Compute aggregate metrics for KPIs
    let aggregateBulkBase = 0;
    let aggregateSubBase = 0;
    let totalLooseAlerts = 0;

    displayProducts.forEach(p => {
      const stats = velocityMap[p.id];
      if (stats) {
        aggregateBulkBase += stats.bulkBaseUnits;
        aggregateSubBase += stats.subBaseUnits;
        
        const totalBase = stats.bulkBaseUnits + stats.subBaseUnits;
        if (totalBase > 0) {
          const subPct = (stats.subBaseUnits / totalBase) * 100;
          if (subPct >= 70) {
            totalLooseAlerts++;
          }
        }
      }
    });

    const aggregateTotalBase = aggregateBulkBase + aggregateSubBase;
    const globalBulkShare = aggregateTotalBase > 0 ? Math.round((aggregateBulkBase / aggregateTotalBase) * 100) : 0;
    const globalSubShare = aggregateTotalBase > 0 ? Math.round((aggregateSubBase / aggregateTotalBase) * 100) : 0;

    const categories = Array.from(new Set(stockItems.map(x => x.category)));

    return (
      <div className="space-y-6">
        {/* Dynamic Filters Bar */}
        <div className="bg-slate-50 p-4 border border-slate-200 rounded-xl no-print">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {/* Search Input */}
            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-black uppercase text-gray-400 tracking-wider">{t('Product Search')}</label>
              <input
                type="text"
                value={velocitySearch}
                onChange={(e) => setVelocitySearch(e.target.value)}
                placeholder={t('Search by name or code...')}
                className="w-full text-xs bg-white border border-gray-300 rounded-lg px-3 py-1.5 focus:ring-1 focus:ring-brand focus:border-brand font-bold text-gray-700"
              />
            </div>

            {/* Warehouse Select */}
            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-black uppercase text-gray-400 tracking-wider">{t('Warehouse / Store')}</label>
              <select
                value={velocityStoreId}
                onChange={(e) => setVelocityStoreId(e.target.value)}
                className="w-full text-xs bg-white border border-gray-300 rounded-lg px-3 py-1.5 focus:ring-1 focus:ring-brand focus:border-brand font-bold text-gray-700"
              >
                <option key="__all_wh_stores__" value="all">{t('All Warehouses & Stores')}</option>
                {companyStores.map((s, sIdx) => (
                  <option key={s.id != null ? `rep-wh-st-${s.id}-${sIdx}` : `rep-wh-st-${sIdx}`} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>

            {/* Category Select */}
            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-black uppercase text-gray-400 tracking-wider">{t('Product Category')}</label>
              <select
                value={velocityCategory}
                onChange={(e) => setVelocityCategory(e.target.value)}
                className="w-full text-xs bg-white border border-gray-300 rounded-lg px-3 py-1.5 focus:ring-1 focus:ring-brand focus:border-brand font-bold text-gray-700"
              >
                <option key="__all_rep_categories__" value="all">{t('All Categories')}</option>
                {categories.map((c, cIdx) => (
                  <option key={`rep-cat-opt-${c}-${cIdx}`} value={c}>{c}</option>
                ))}
              </select>
            </div>

            {/* Start Date */}
            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-black uppercase text-gray-400 tracking-wider">{t('From Date')}</label>
              <input
                type="date"
                value={txStartDate}
                onChange={(e) => setTxStartDate(e.target.value)}
                className="w-full text-xs bg-white border border-gray-300 rounded-lg px-3 py-1.5 focus:ring-1 focus:ring-brand focus:border-brand font-bold text-gray-700"
              />
            </div>

            {/* End Date */}
            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-black uppercase text-gray-400 tracking-wider">{t('To Date')}</label>
              <input
                type="date"
                value={txEndDate}
                onChange={(e) => setTxEndDate(e.target.value)}
                className="w-full text-xs bg-white border border-gray-300 rounded-lg px-3 py-1.5 focus:ring-1 focus:ring-brand focus:border-brand font-bold text-gray-700"
              />
            </div>
          </div>
        </div>

        {/* Aggregate KPI Display */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Total Units Sold */}
          <div className="bg-slate-50 border p-4 rounded-xl flex items-center justify-between shadow-xs">
            <div>
              <span className="text-[10px] font-black uppercase tracking-wider text-gray-400 block">{t('Total Units Sold')} ({t('Base')})</span>
              <span className="text-xl font-black text-slate-800 mt-1 block">
                {aggregateTotalBase} <span className="text-xs text-slate-400 font-bold">{t('units')}</span>
              </span>
            </div>
            <div className="bg-slate-200/50 text-slate-600 p-2.5 rounded-lg">
              <Calendar className="w-5 h-5" />
            </div>
          </div>

          {/* Bulk Case Volume */}
          <div className="bg-amber-50/50 border border-amber-100 p-4 rounded-xl flex items-center justify-between shadow-xs">
            <div>
              <span className="text-[10px] font-black uppercase tracking-wider text-amber-600 block">{t('Bulk Package Velocity')}</span>
              <span className="text-xl font-black text-amber-800 mt-1 block">
                {aggregateBulkBase} <span className="text-xs font-bold text-amber-500">({globalBulkShare}%)</span>
              </span>
            </div>
            <div className="bg-amber-100/50 text-amber-600 p-2.5 rounded-lg">
              <TrendingUp className="w-5 h-5" />
            </div>
          </div>

          {/* Loose Unit Volume */}
          <div className="bg-blue-50/50 border border-blue-100 p-4 rounded-xl flex items-center justify-between shadow-xs">
            <div>
              <span className="text-[10px] font-black uppercase tracking-wider text-blue-600 block">{t('Loose Sub-Unit Velocity')}</span>
              <span className="text-xl font-black text-blue-800 mt-1 block">
                {aggregateSubBase} <span className="text-xs font-bold text-blue-500">({globalSubShare}%)</span>
              </span>
            </div>
            <div className="bg-blue-100/50 text-blue-600 p-2.5 rounded-lg">
              <TrendingUp className="w-5 h-5" />
            </div>
          </div>

          {/* Replenishment Suggestion Alert count */}
          <div className="bg-rose-50/50 border border-rose-100 p-4 rounded-xl flex items-center justify-between shadow-xs">
            <div>
              <span className="text-[10px] font-black uppercase tracking-wider text-rose-600 block">{t('Warehouse Decant Alerts')}</span>
              <span className="text-xl font-black text-rose-800 mt-1 block">
                {totalLooseAlerts} <span className="text-xs text-rose-400 font-bold">{t('alerts')}</span>
              </span>
            </div>
            <div className="bg-rose-100/50 text-rose-600 p-2.5 rounded-lg">
              <ShieldAlert className="w-5 h-5" />
            </div>
          </div>
        </div>

        {/* Detailed Velocity Data Table */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table id="unit-velocity-table" className="w-full text-xs text-left min-w-[950px]">
              <thead className="bg-gray-50 border-b border-gray-200 text-gray-500 uppercase font-bold text-[10px]">
                <tr>
                  <th className="px-4 py-3">{t('Product Details')}</th>
                  <th className="px-4 py-3 text-center">{t('Unit Conversion Ratio')}</th>
                  <th className="px-4 py-3 text-right">{t('Bulk Cases Sold')}</th>
                  <th className="px-4 py-3 text-right">{t('Loose Units Sold')}</th>
                  <th className="px-4 py-3 text-right">{t('Total Sold (Base Units)')}</th>
                  <th className="px-4 py-3 text-right">{t('Sales Velocity (Units/Day)')}</th>
                  <th className="px-4 py-3 text-center w-48">{t('Velocity Split (Bulk vs Loose)')}</th>
                  <th className="px-4 py-3 text-center">{t('Warehouse Strategy')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 font-semibold text-gray-700">
                {displayProducts.map((p, pIdx) => {
                  const stats = velocityMap[p.id] || {
                    bulkCount: 0,
                    subCount: 0,
                    bulkBaseUnits: 0,
                    subBaseUnits: 0,
                    bulkRevenue: 0,
                    subRevenue: 0
                  };

                  const totalBaseUnits = stats.bulkBaseUnits + stats.subBaseUnits;
                  const velocityPerDay = parseFloat((totalBaseUnits / daysCount).toFixed(2));
                  const bulkPercentage = totalBaseUnits > 0 ? Math.round((stats.bulkBaseUnits / totalBaseUnits) * 100) : 0;
                  const subPercentage = totalBaseUnits > 0 ? Math.round((stats.subBaseUnits / totalBaseUnits) * 100) : 0;

                  // Determine recommendation strategy
                  let badgeClass = "text-gray-500 bg-gray-50 border-gray-200";
                  let badgeLabel = t('No Recent Sales');
                  let strategyHint = t('Monitor stock and set promotions to boost velocity.');

                  if (totalBaseUnits > 0) {
                    if (p.useSubUnitPricing) {
                      if (bulkPercentage >= 70) {
                        badgeClass = "text-amber-700 bg-amber-50 border-amber-200";
                        badgeLabel = t('Restock Bulk Packages');
                        strategyHint = `${t('High bulk sales volume')} (${bulkPercentage}%). ${t('Replenish intact packages.')}`;
                      } else if (subPercentage >= 70) {
                        badgeClass = "text-blue-700 bg-blue-50 border-blue-200";
                        badgeLabel = t('Pre-Unpack Bulk Stock');
                        strategyHint = `${t('High loose/sub-unit demand')} (${subPercentage}%). ${t('Convert bulk packages to loose units.')}`;
                      } else {
                        badgeClass = "text-emerald-700 bg-emerald-50 border-emerald-200";
                        badgeLabel = t('Balanced Restock');
                        strategyHint = t('Balanced demand. Maintain stock of both bulk and loose items.');
                      }
                    } else {
                      badgeClass = "text-slate-700 bg-slate-50 border-slate-200";
                      badgeLabel = t('Standard Restock');
                      strategyHint = t('Standard single-unit replenishment.');
                    }
                  }

                  return (
                    <tr key={p.id != null ? `rep-vel-p-${p.id}-${pIdx}` : `rep-vel-p-${pIdx}`} className="hover:bg-gray-50/40">
                      {/* Product details */}
                      <td className="px-4 py-3">
                        <div className="flex flex-col">
                          <span className="font-bold text-gray-900 block">{p.name}</span>
                          <span className="text-[9px] font-mono text-gray-400 mt-0.5">{p.code} | <span className="bg-gray-100 text-gray-500 px-1 py-0.2 rounded font-sans">{p.category}</span></span>
                        </div>
                      </td>

                      {/* Conversion Ratio */}
                      <td className="px-4 py-3 text-center">
                        {p.useSubUnitPricing ? (
                          <span className="bg-indigo-50 text-indigo-700 text-[10px] px-2 py-0.5 rounded-full font-bold whitespace-nowrap">
                            1 {p.unit || 'Pkg'} = {p.subUnitConversion || 1} {p.subUnitName || 'pcs'}
                          </span>
                        ) : (
                          <span className="text-gray-400">1 {p.unit || 'pcs'}</span>
                        )}
                      </td>

                      {/* Bulk Sales */}
                      <td className="px-4 py-3 text-right">
                        {p.useSubUnitPricing ? (
                          <div className="flex flex-col">
                            <span className="font-bold text-amber-700">{stats.bulkCount} {p.unit || 'Pkg'}</span>
                            <span className="text-[9px] text-gray-400 font-semibold">({stats.bulkBaseUnits} {p.subUnitName || 'pcs'})</span>
                          </div>
                        ) : (
                          <span className="font-bold text-gray-800">{stats.bulkCount} {p.unit || 'pcs'}</span>
                        )}
                      </td>

                      {/* Loose Sales */}
                      <td className="px-4 py-3 text-right text-blue-700">
                        {p.useSubUnitPricing ? (
                          <div className="flex flex-col">
                            <span className="font-bold">{stats.subCount} {p.subUnitName || 'pcs'}</span>
                            <span className="text-[9px] text-gray-400 font-semibold">({stats.subBaseUnits} {t('base')})</span>
                          </div>
                        ) : (
                          <span className="text-gray-400">-</span>
                        )}
                      </td>

                      {/* Total base sold */}
                      <td className="px-4 py-3 text-right font-black text-gray-900">
                        {totalBaseUnits} <span className="text-[10px] text-gray-400 font-bold">{p.useSubUnitPricing ? (p.subUnitName || 'pcs') : (p.unit || 'pcs')}</span>
                      </td>

                      {/* Velocity per day */}
                      <td className="px-4 py-3 text-right font-mono font-black text-indigo-600">
                        {velocityPerDay} <span className="text-[9px] text-gray-400 font-sans">/ {t('day')}</span>
                      </td>

                      {/* Visual split progress bar */}
                      <td className="px-4 py-3">
                        {p.useSubUnitPricing && totalBaseUnits > 0 ? (
                          <div className="flex flex-col gap-1">
                            <div className="w-full bg-gray-100 rounded-full h-3 overflow-hidden flex shadow-inner border border-gray-200">
                              <div
                                style={{ width: `${bulkPercentage}%` }}
                                className="bg-amber-400 h-full transition-all"
                                title={`${t('Bulk')}: ${bulkPercentage}%`}
                              />
                              <div
                                style={{ width: `${subPercentage}%` }}
                                className="bg-blue-400 h-full transition-all"
                                title={`${t('Loose')}: ${subPercentage}%`}
                              />
                            </div>
                            <div className="flex justify-between text-[9px] text-gray-400 font-black">
                              <span className="text-amber-600">{t('Bulk')} {bulkPercentage}%</span>
                              <span className="text-blue-600">{t('Loose')} {subPercentage}%</span>
                            </div>
                          </div>
                        ) : totalBaseUnits > 0 ? (
                          <div className="w-full bg-slate-100 text-slate-400 text-[10px] text-center rounded py-1 border border-slate-200">
                            {t('100% Standard Sales')}
                          </div>
                        ) : (
                          <span className="text-gray-300 italic text-[10px] block text-center">-</span>
                        )}
                      </td>

                      {/* Warehouse replenishment strategy */}
                      <td className="px-4 py-3">
                        <div className="flex flex-col items-center gap-1">
                          <span className={`px-2 py-0.5 rounded border text-[10px] font-bold text-center block ${badgeClass}`}>
                            {badgeLabel}
                          </span>
                          <span className="text-[9px] text-gray-400 text-center block max-w-[150px] leading-tight font-semibold">
                            {strategyHint}
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })}

                {displayProducts.length === 0 && (
                  <tr>
                    <td colSpan={8} className="text-center py-10 text-gray-400 font-black text-xs">
                      {t('No registered products match your filters.')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  };

  let currentTableId = 'report-tx-table';
  let reportTitle = '';

  if (currentPage === 'report-unit-velocity') {
    currentTableId = 'unit-velocity-table';
    reportTitle = t('Sub-Unit vs Bulk Velocity');
  } else if (currentPage === 'report-transaction') {
    currentTableId = 'report-tx-table';
    reportTitle = t('Transaction Report');
  } else if (currentPage === 'report-daily') {
    currentTableId = 'daily-sales-table'; // will export sales by default or daily tables
    reportTitle = t('Daily Activity Report (Today)');
  } else if (currentPage === 'report-monthly') {
    currentTableId = 'monthly-sales-table';
    reportTitle = t('Monthly Report');
  } else if (currentPage === 'report-sales') {
    currentTableId = 'sales-report-table';
    reportTitle = t('Sales Report');
  } else if (currentPage === 'report-purchase') {
    currentTableId = 'purchase-report-table';
    reportTitle = t('Purchase Report');
  } else if (currentPage === 'report-sales-outstanding') {
    currentTableId = 'sales-out-table';
    reportTitle = t('Sales Outstanding');
  } else if (currentPage === 'report-purchase-outstanding') {
    currentTableId = 'purchase-out-table';
    reportTitle = t('Purchase Outstanding');
  } else if (currentPage === 'report-lowstock') {
    currentTableId = 'lowstock-table';
    reportTitle = t('Low Stock Items Report');
  } else if (currentPage === 'report-po-details') {
    currentTableId = 'po-details-table';
    reportTitle = t('Purchase Order Details');
  } else if (currentPage === 'report-shifts') {
    currentTableId = 'report-shifts-table';
    reportTitle = t('POS Shift & Drawer Ledger');
  } else if (currentPage === 'report-tax-vat') {
    currentTableId = 'tax-vat-summary-table';
    reportTitle = t('Official Tax & VAT Filing Summary');
  } else if (currentPage === 'report-predictive-ai') {
    currentTableId = 'ai-predictive-table';
    reportTitle = t('AI Predictive Demand & Fraud Detector');
  }

  const renderContent = () => {
    switch (currentPage) {
      case 'report-unit-velocity': return renderReportUnitVelocity();
      case 'report-transaction': return renderReportTransaction();
      case 'report-daily': return renderReportDaily();
      case 'report-monthly': return renderReportMonthly();
      case 'report-sales': return renderReportSales();
      case 'report-purchase': return renderReportPurchase();
      case 'report-sales-outstanding': return renderReportSalesOutstanding();
      case 'report-purchase-outstanding': return renderReportPurchaseOutstanding();
      case 'report-lowstock': return renderReportLowStock();
      case 'report-po-details': return renderReportPODetails();
      case 'report-shifts': return renderReportShifts();
      case 'report-tax-vat':
        return (
          <TaxVatReport
            salesOrders={salesOrders}
            purchaseOrders={purchaseOrders}
            stores={stores}
            taxes={taxes}
            currencySymbol={currency === 'TZS' ? 'TZS ' : '$'}
          />
        );
      case 'report-predictive-ai':
        return (
          <PredictiveForecasting
            stockItems={stockItems}
            salesOrders={salesOrders}
            posShifts={posShifts}
            stores={stores}
            currencySymbol={currency === 'TZS' ? 'TZS ' : '$'}
          />
        );
      default: return null;
    }
  };

  const activeCompanyObj = companies.find(c => sameId(c.id, currentCompanyId));
  const activeBranchObj = branches.find(b => sameId(b.id, currentBranchId));
  const activeStoreObj = stores.find(s => sameId(s.id, currentStoreId));

  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 w-full">
      {/* Reporting Entity Context Header Banner */}
      <div className="bg-slate-900 text-white rounded-2xl p-4 shadow-sm border border-slate-800 flex flex-wrap items-center justify-between gap-3 mb-5 no-print">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-brand/20 text-brand flex items-center justify-center font-bold border border-brand/30">
            <Building2 className="w-5 h-5 text-brand" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-black uppercase tracking-wider text-brand">REPORTING ENTITY CONTEXT</span>
              <span className="text-[9px] bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 px-2 py-0.5 rounded-full font-bold uppercase">Active Scope</span>
            </div>
            <h3 className="text-sm font-black text-white flex flex-wrap items-center gap-2 mt-0.5">
              <span>Company: <strong className="text-brand">{activeCompanyObj?.name || 'All Companies'}</strong></span>
              <span className="text-slate-600">•</span>
              <span>Branch: <strong className="text-slate-200">{activeBranchObj?.name || 'All Branches'}</strong></span>
              <span className="text-slate-600">•</span>
              <span>Store Depot: <strong className="text-emerald-400">{activeStoreObj?.name || 'All Stores'}</strong></span>
            </h3>
          </div>
        </div>
      </div>

      <h3 className="font-bold text-lg text-gray-900 mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <span>{reportTitle}</span>
        <div className="flex items-center gap-2 no-print">
          <button
            onClick={() => handleExportCSV(currentTableId, reportTitle)}
            className="text-xs bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 px-3 py-1.5 rounded-lg flex items-center gap-1 font-semibold transition"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Export CSV
          </button>
          <button
            onClick={handlePrint}
            className="text-xs bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 px-3 py-1.5 rounded-lg flex items-center gap-1 font-semibold transition"
          >
            <Printer className="w-3.5 h-3.5" /> Export PDF / Print
          </button>
        </div>
      </h3>
      <div>
        {renderContent()}
      </div>
      
      <ConfirmActionModal
        isOpen={confirmModal.isOpen}
        onClose={() => setConfirmModal(prev => ({ ...prev, isOpen: false }))}
        onConfirm={confirmModal.onConfirm}
        title={confirmModal.title}
        description={confirmModal.description}
        confirmText={t('Got it')}
        cancelText={t('Close')}
      />

      {/* Debt Details Slide-Over Drawer */}
      {drawerSummary && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[1px] flex justify-end no-print" onClick={() => setSelectedDebtCustomerId(null)}>
          <div
            className="bg-white w-full max-w-2xl h-full shadow-2xl border-l border-gray-200 flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer Header */}
            <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between gap-3 bg-white">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-black text-gray-900">{drawerSummary.customer.name}</h3>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${drawerSummary.customer.type === 'Wholesale' ? 'bg-amber-50 text-amber-800 border-amber-200' : 'bg-blue-50 text-blue-800 border-blue-200'}`}>
                    {t(drawerSummary.customer.type)}
                  </span>
                  {drawerSummary.isSettled ? (
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">{t('Paid')}</span>
                  ) : drawerSummary.overdue ? (
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">{t('Overdue')}</span>
                  ) : (
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">{t('Active Unpaid')}</span>
                  )}
                </div>
                <p className="text-xs text-gray-500 mt-0.5">
                  {drawerSummary.customer.phone || t('No phone')} · {drawerSummary.unpaidOrders.length} {t('unpaid order(s)')}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {drawerSummary.remainingBalance > 0.005 && (
                  <button
                    type="button"
                    onClick={() => openRecordPaymentModal(drawerSummary)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand text-white hover:opacity-90 text-xs font-bold transition shadow-2xs"
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    {t('Record Payment')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedDebtCustomerId(null)}
                  className="p-1.5 rounded-lg border border-gray-200 text-gray-500 hover:text-gray-800 hover:bg-gray-50 transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Debt Financial Summary Strip */}
            <div className="px-6 py-3 bg-gray-50 border-b border-gray-200 grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
              <div>
                <span className="text-[10px] font-bold uppercase text-gray-400 block">{t('Credit Limit')}</span>
                <span className="font-mono tabular-nums font-bold text-gray-800">{fmt(drawerSummary.customer.creditLimit || 0)}</span>
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase text-gray-400 block">{t('Total Debt')}</span>
                <span className="font-mono tabular-nums font-bold text-gray-900">{fmt(drawerSummary.totalDebt)}</span>
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase text-gray-400 block">{t('Paid So Far')}</span>
                <span className="font-mono tabular-nums font-bold text-emerald-700">{fmt(drawerSummary.paidSoFar)}</span>
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase text-gray-400 block">{t('Remaining Balance')}</span>
                <span className={`font-mono tabular-nums font-black ${drawerSummary.isSettled ? 'text-emerald-700' : 'text-rose-600'}`}>
                  {fmt(drawerSummary.remainingBalance)}
                </span>
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase text-gray-400 block">{t('Due Date')}</span>
                <span className={`font-mono tabular-nums font-bold ${drawerSummary.overdue ? 'text-rose-600' : 'text-gray-700'}`}>
                  {drawerSummary.earliestDueDate || '—'}
                </span>
              </div>
            </div>

            {/* Tabs: Orders vs Payment History */}
            <div className="px-6 pt-3 border-b border-gray-200 flex items-center gap-4 text-xs font-bold">
              <button
                type="button"
                onClick={() => setDebtDrawerTab('orders')}
                className={`pb-2.5 border-b-2 transition ${debtDrawerTab === 'orders' ? 'border-brand text-brand' : 'border-transparent text-gray-500 hover:text-gray-800'}`}
              >
                {t('Orders')} ({drawerSummary.allOrders.length + (drawerSummary.openingBalance > 0.005 ? 1 : 0)})
              </button>
              <button
                type="button"
                onClick={() => setDebtDrawerTab('history')}
                className={`pb-2.5 border-b-2 transition flex items-center gap-1.5 ${debtDrawerTab === 'history' ? 'border-brand text-brand' : 'border-transparent text-gray-500 hover:text-gray-800'}`}
              >
                <History className="w-3.5 h-3.5" />
                {t('Payment History')} ({drawerSummary.payments.length})
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {debtDrawerTab === 'orders' ? (
                <div className="border border-gray-200 rounded-xl overflow-hidden">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-gray-50 border-b border-gray-200 text-gray-500 text-[10px] uppercase font-bold tracking-wider">
                      <tr>
                        <th className="p-2.5">{t('Order ID')}</th>
                        <th className="p-2.5">{t('Products')}</th>
                        <th className="p-2.5 text-right">{t('Order Total')}</th>
                        <th className="p-2.5 text-right">{t('Paid')}</th>
                        <th className="p-2.5 text-right">{t('Balance')}</th>
                        <th className="p-2.5">{t('Status')}</th>
                        <th className="p-2.5 text-right">{t('Action')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {drawerSummary.allOrders.map((ord) => {
                        const prodText = (ord.order.items || []).map(it => `${getProductName(it.productId)} (x${it.qty})`).join(', ');
                        return (
                          <tr key={ord.order.id} className="hover:bg-gray-50/70">
                            <td className="p-2.5">
                              <div className="font-bold text-gray-900 font-mono">{ord.order.soNumber}</div>
                              <div className="text-[10px] text-gray-500 font-mono">
                                {ord.order.date}{ord.dueDate ? ` · Due ${ord.dueDate}` : ''}
                              </div>
                            </td>
                            <td className="p-2.5 text-gray-600 max-w-[170px] truncate" title={prodText}>{prodText || '—'}</td>
                            <td className="p-2.5 text-right font-mono tabular-nums text-gray-800">{fmt(ord.total)}</td>
                            <td className="p-2.5 text-right font-mono tabular-nums text-emerald-700 font-semibold">{fmt(ord.amountPaid)}</td>
                            <td className={`p-2.5 text-right font-mono tabular-nums font-bold ${ord.balanceDue > 0.005 ? 'text-rose-600' : 'text-gray-500'}`}>
                              {fmt(ord.balanceDue)}
                            </td>
                            <td className="p-2.5">
                              <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                                ord.paymentStatus === 'Paid'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : ord.isOverdue
                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                  : ord.paymentStatus === 'Partially Paid'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-rose-50 text-rose-700 border-rose-200'
                              }`}>
                                {t(ord.paymentStatus)}{ord.isOverdue ? ` · ${t('Overdue')}` : ''}
                              </span>
                            </td>
                            <td className="p-2.5 text-right">
                              {ord.balanceDue > 0.005 ? (
                                <button
                                  type="button"
                                  onClick={() => openRecordPaymentModal(drawerSummary, String(ord.order.id))}
                                  className="px-2 py-1 rounded bg-brand text-white text-[11px] font-bold hover:opacity-90 transition"
                                >
                                  {t('Pay')}
                                </button>
                              ) : (
                                <span className="text-[10px] font-bold text-emerald-600">{t('Settled')}</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                      {drawerSummary.openingBalance > 0.005 && (
                        <tr className="bg-amber-50/30">
                          <td className="p-2.5 font-bold text-gray-900 font-mono">OPENING-BAL</td>
                          <td className="p-2.5 text-gray-600">{t('Opening Customer Balance')}</td>
                          <td className="p-2.5 text-right font-mono tabular-nums">{fmt(drawerSummary.openingBalance)}</td>
                          <td className="p-2.5 text-right font-mono tabular-nums text-emerald-700">{fmt(0)}</td>
                          <td className="p-2.5 text-right font-mono tabular-nums font-bold text-rose-600">{fmt(drawerSummary.openingBalance)}</td>
                          <td className="p-2.5">
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">{t('Credit')}</span>
                          </td>
                          <td className="p-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => openRecordPaymentModal(drawerSummary, '__opening__')}
                              className="px-2 py-1 rounded bg-brand text-white text-[11px] font-bold hover:opacity-90 transition"
                            >
                              {t('Pay')}
                            </button>
                          </td>
                        </tr>
                      )}
                      {drawerSummary.allOrders.length === 0 && drawerSummary.openingBalance <= 0.005 && (
                        <tr>
                          <td colSpan={7} className="p-6 text-center text-gray-400 font-semibold">{t('No debt orders found')}</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="border border-gray-200 rounded-xl overflow-hidden">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-gray-50 border-b border-gray-200 text-gray-500 text-[10px] uppercase font-bold tracking-wider">
                      <tr>
                        <th className="p-2.5">{t('Date')}</th>
                        <th className="p-2.5">{t('Order ID')}</th>
                        <th className="p-2.5">{t('Method')}</th>
                        <th className="p-2.5">{t('Reference')}</th>
                        <th className="p-2.5">{t('Received By')}</th>
                        <th className="p-2.5 text-right">{t('Amount')}</th>
                        <th className="p-2.5 text-right">{t('Receipt')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {drawerSummary.payments.map((p) => (
                        <tr key={p.id} className="hover:bg-gray-50/70">
                          <td className="p-2.5 font-mono text-gray-600">{p.paymentDate}</td>
                          <td className="p-2.5">
                            <div className="font-bold text-gray-900 font-mono">{p.soNumber}</div>
                            <div className="text-[10px] text-gray-400 uppercase">{p.paymentType === 'split_leg' ? t('Split Payment') : p.paymentType === 'initial' ? t('Initial Payment') : t('Debt Repayment')}</div>
                          </td>
                          <td className="p-2.5 font-semibold text-gray-800">{p.method}</td>
                          <td className="p-2.5 font-mono text-gray-600">{p.reference || '—'}</td>
                          <td className="p-2.5 text-gray-700">{p.receivedBy}</td>
                          <td className="p-2.5 text-right font-mono tabular-nums font-bold text-emerald-700">{fmt(p.amount)}</td>
                          <td className="p-2.5 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                setDebtReceiptData({
                                  receiptNumber: p.receiptNumber || `PAY-${String(p.id).slice(-6)}`,
                                  customerName: drawerSummary.customer.name,
                                  customerPhone: drawerSummary.customer.phone,
                                  paymentDate: p.paymentDate,
                                  method: p.method,
                                  reference: p.reference,
                                  previousBalance: round2(drawerSummary.remainingBalance + p.amount),
                                  paidNow: p.amount,
                                  remainingBalance: drawerSummary.remainingBalance,
                                  receivedBy: p.receivedBy,
                                  paidOrderNumbers: [p.soNumber],
                                  companyId: currentCompanyId ?? drawerSummary.customer.companyId ?? null,
                                  storeId: currentStoreId ?? p.storeId ?? drawerSummary.customer.storeId ?? null
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-gray-200 text-[11px] font-semibold text-gray-700 hover:bg-gray-50"
                            >
                              <Receipt className="w-3 h-3 text-brand" />
                              {t('View')}
                            </button>
                          </td>
                        </tr>
                      ))}
                      {drawerSummary.payments.length === 0 && (
                        <tr>
                          <td colSpan={7} className="p-6 text-center text-gray-400 font-semibold">{t('No payment history recorded yet')}</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Record Debt Payment Modal */}
      {paymentModalSummary && (() => {
        const selectedTargetOrder = paymentModalSummary.unpaidOrders.find(o => String(o.order.id) === String(targetOrderId));
        const maxPayable = paymentMode === 'specific'
          ? (targetOrderId === '__opening__' ? paymentModalSummary.openingBalance : (selectedTargetOrder?.balanceDue ?? 0))
          : paymentModalSummary.remainingBalance;
        const parsedAmt = round2(parseFloat(paymentAmountStr) || 0);
        const fifoPreview: { soNumber: string; applied: number; nextStatus: string }[] = [];
        if (paymentMode === 'fifo' && parsedAmt > 0) {
          let rem = Math.min(parsedAmt, paymentModalSummary.remainingBalance);
          for (const ord of paymentModalSummary.unpaidOrders) {
            if (rem <= 0.005) break;
            const take = round2(Math.min(rem, ord.balanceDue));
            if (take > 0) {
              fifoPreview.push({
                soNumber: ord.order.soNumber,
                applied: take,
                nextStatus: ord.balanceDue - take <= 0.005 ? t('Paid') : t('Partially Paid')
              });
              rem = round2(rem - take);
            }
          }
          if (rem > 0.005 && paymentModalSummary.openingBalance > 0.005) {
            fifoPreview.push({
              soNumber: 'OPENING-BAL',
              applied: round2(Math.min(rem, paymentModalSummary.openingBalance)),
              nextStatus: paymentModalSummary.openingBalance - rem <= 0.005 ? t('Paid') : t('Partially Paid')
            });
          }
        }

        const handleSubmitRepayment = async (e: React.FormEvent) => {
          e.preventDefault();
          setPaymentErrorMsg(null);
          if (!onRecordDebtPayment) {
            setPaymentErrorMsg(t('Debt repayment handler is not configured.'));
            return;
          }
          if (!Number.isFinite(parsedAmt) || parsedAmt <= 0) {
            setPaymentErrorMsg(t('Enter a valid payment amount greater than zero.'));
            return;
          }
          if (parsedAmt > maxPayable + 0.01) {
            setPaymentErrorMsg(`${t('Amount cannot exceed remaining balance')} (${fmt(maxPayable)}).`);
            return;
          }
          if (paymentMode === 'specific' && !targetOrderId) {
            setPaymentErrorMsg(t('Please select an order to pay.'));
            return;
          }

          try {
            setIsSubmittingPayment(true);
            const outcome = await onRecordDebtPayment({
              customer: paymentModalSummary.customer,
              mode: paymentMode,
              targetOrderId: paymentMode === 'specific' ? targetOrderId : null,
              amount: Math.min(parsedAmt, maxPayable),
              method: paymentMethodInput,
              reference: paymentRefInput.trim(),
              paymentDate: paymentDateInput || todayStr
            });
            setPaymentModalCustomerId(null);
            toast.success(`${t('Payment recorded')}: ${fmt(outcome.allocation.appliedTotal)} · ${t('Receipt')} ${outcome.receiptNumber}`);
            setDebtReceiptData({
              receiptNumber: outcome.receiptNumber,
              customerName: paymentModalSummary.customer.name,
              customerPhone: paymentModalSummary.customer.phone,
              paymentDate: paymentDateInput || todayStr,
              method: paymentMethodInput,
              reference: paymentRefInput.trim() || undefined,
              previousBalance: outcome.previousBalance,
              paidNow: outcome.allocation.appliedTotal,
              remainingBalance: outcome.allocation.newRemainingBalance,
              receivedBy: currentUser?.name || currentUser?.username || 'Admin',
              paidOrderNumbers: outcome.allocation.paidOrderNumbers,
              companyId: currentCompanyId ?? paymentModalSummary.customer.companyId ?? null,
              storeId: currentStoreId ?? paymentModalSummary.customer.storeId ?? null
            });
          } catch (err: any) {
            setPaymentErrorMsg(err?.message || t('Failed to record debt payment.'));
          } finally {
            setIsSubmittingPayment(false);
          }
        };

        return (
          <div className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 no-print" onClick={() => setPaymentModalCustomerId(null)}>
            <div className="bg-white rounded-2xl border border-gray-200 shadow-2xl w-full max-w-md overflow-hidden" onClick={(e) => e.stopPropagation()}>
              <div className="px-5 py-4 border-b border-gray-200 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-black text-gray-900">{t('Record Debt Payment')}</h3>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {paymentModalSummary.customer.name} · {t('Remaining Balance')}: <strong className="font-mono text-rose-600">{fmt(paymentModalSummary.remainingBalance)}</strong>
                  </p>
                </div>
                <button type="button" onClick={() => setPaymentModalCustomerId(null)} className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSubmitRepayment} className="p-5 space-y-4 text-xs">
                {/* Allocation Mode */}
                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold uppercase text-gray-500 block">{t('Payment Allocation')}</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentMode('fifo');
                        setPaymentErrorMsg(null);
                      }}
                      className={`py-2 px-3 rounded-lg border text-xs font-bold transition ${paymentMode === 'fifo' ? 'border-brand bg-brand/5 text-brand' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}
                    >
                      {t('Oldest First (FIFO)')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentMode('specific');
                        if (!targetOrderId) {
                          setTargetOrderId(paymentModalSummary.unpaidOrders[0]?.order.id != null ? String(paymentModalSummary.unpaidOrders[0].order.id) : '__opening__');
                        }
                        setPaymentErrorMsg(null);
                      }}
                      className={`py-2 px-3 rounded-lg border text-xs font-bold transition ${paymentMode === 'specific' ? 'border-brand bg-brand/5 text-brand' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}
                    >
                      {t('Specific Order')}
                    </button>
                  </div>
                </div>

                {paymentMode === 'specific' && (
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold uppercase text-gray-500 block">{t('Select Order to Pay')}</label>
                    <select
                      value={targetOrderId}
                      onChange={(e) => {
                        setTargetOrderId(e.target.value);
                        setPaymentErrorMsg(null);
                      }}
                      className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-white text-xs font-semibold text-gray-800 outline-none focus:border-brand"
                    >
                      {paymentModalSummary.unpaidOrders.map((o) => (
                        <option key={o.order.id} value={String(o.order.id)}>
                          {o.order.soNumber} ({o.order.date}) — {t('Balance')}: {fmt(o.balanceDue)}{o.isOverdue ? ` [${t('Overdue')}]` : ''}
                        </option>
                      ))}
                      {paymentModalSummary.openingBalance > 0.005 && (
                        <option value="__opening__">
                          OPENING-BAL — {t('Balance')}: {fmt(paymentModalSummary.openingBalance)}
                        </option>
                      )}
                    </select>
                  </div>
                )}

                {/* Amount + Full Remaining shortcut */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-bold uppercase text-gray-500">{t('Amount')}</label>
                    <button
                      type="button"
                      onClick={() => setPaymentAmountStr(String(round2(maxPayable)))}
                      className="text-[11px] font-bold text-brand hover:underline font-mono"
                    >
                      {t('Pay Full')}: {fmt(maxPayable)}
                    </button>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    max={maxPayable + 0.01}
                    required
                    value={paymentAmountStr}
                    onChange={(e) => {
                      setPaymentAmountStr(e.target.value);
                      setPaymentErrorMsg(null);
                    }}
                    placeholder={`Max ${round2(maxPayable).toFixed(2)}`}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg font-mono font-bold text-sm text-gray-900 outline-none focus:border-brand"
                  />
                </div>

                {/* Method + Date */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold uppercase text-gray-500 block">{t('Payment Method')}</label>
                    <select
                      value={paymentMethodInput}
                      onChange={(e) => setPaymentMethodInput(e.target.value as DebtRepaymentMethod)}
                      className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-white text-xs font-semibold text-gray-800 outline-none focus:border-brand"
                    >
                      <option value="Cash">{t('Cash')}</option>
                      <option value="M-Pesa">M-Pesa</option>
                      <option value="Card">{t('Card')}</option>
                      <option value="Bank">{t('Bank')}</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold uppercase text-gray-500 block">{t('Payment Date')}</label>
                    <input
                      type="date"
                      value={paymentDateInput}
                      onChange={(e) => setPaymentDateInput(e.target.value)}
                      required
                      className="w-full px-3 py-2 border border-gray-200 rounded-lg font-mono text-xs text-gray-800 outline-none focus:border-brand"
                    />
                  </div>
                </div>

                {/* Reference */}
                <div className="space-y-1">
                  <label className="text-[11px] font-bold uppercase text-gray-500 block">{t('Reference (M-Pesa Code / Receipt #)')}</label>
                  <input
                    type="text"
                    value={paymentRefInput}
                    onChange={(e) => setPaymentRefInput(e.target.value)}
                    placeholder={paymentMethodInput === 'M-Pesa' ? 'e.g. QJH928371K' : t('Optional transaction reference...')}
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-xs text-gray-800 outline-none focus:border-brand"
                  />
                </div>

                {/* Live FIFO Allocation Preview */}
                {paymentMode === 'fifo' && fifoPreview.length > 0 && (
                  <div className="bg-gray-50 border border-gray-200 rounded-lg p-2.5 space-y-1">
                    <span className="text-[10px] font-bold uppercase text-gray-500 block">{t('FIFO Allocation Preview')}</span>
                    {fifoPreview.map((item, idx) => (
                      <div key={idx} className="flex items-center justify-between text-[11px]">
                        <span className="font-mono font-semibold text-gray-800">{item.soNumber}</span>
                        <span className="font-mono text-emerald-700 font-bold">
                          {fmt(item.applied)} <ArrowRight className="w-3 h-3 inline mx-0.5 text-gray-400" /> {item.nextStatus}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {paymentErrorMsg && (
                  <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 flex-shrink-0" />
                    <span>{paymentErrorMsg}</span>
                  </div>
                )}

                <div className="pt-2 border-t border-gray-200 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPaymentModalCustomerId(null)}
                    className="px-3.5 py-2 rounded-lg border border-gray-200 text-gray-700 font-semibold hover:bg-gray-50 transition"
                  >
                    {t('Cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingPayment || parsedAmt <= 0 || parsedAmt > maxPayable + 0.01}
                    className="px-4 py-2 rounded-lg bg-brand text-white font-bold hover:opacity-90 disabled:opacity-50 transition"
                  >
                    {isSubmittingPayment ? t('Saving...') : t('Save Payment')}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* Debt Payment Receipt Modal (Print & PDF Download) */}
      {debtReceiptData && (() => {
        const receiptContacts = resolveReceiptHierarchyContacts({
          order: { companyId: debtReceiptData.companyId, storeId: debtReceiptData.storeId },
          companyId: debtReceiptData.companyId,
          storeId: debtReceiptData.storeId,
          companies,
          branches,
          stores,
          settings
        });
        const companyInfo = receiptContacts.company;
        const isCompReady = companyInfo.isConfigured || companyInfo.isDemo;

        return (
          <div className="fixed inset-0 z-[70] bg-slate-900/55 backdrop-blur-[1px] flex items-center justify-center p-4" onClick={() => setDebtReceiptData(null)}>
            <div className="bg-white rounded-2xl border border-gray-200 shadow-2xl w-full max-w-md overflow-hidden" onClick={(e) => e.stopPropagation()}>
              <div className="px-5 py-3.5 bg-emerald-600 text-white flex items-center justify-between no-print">
                <div className="flex items-center gap-2 font-bold text-sm">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{t('Debt Payment Receipt')}</span>
                </div>
                <button type="button" onClick={() => setDebtReceiptData(null)} className="p-1 rounded hover:bg-emerald-700">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-6 space-y-4 font-mono text-xs text-gray-800 print-container">
                <div className="text-center border-b border-dashed border-gray-300 pb-3 space-y-1">
                  {isCompReady && companyInfo.logo && (
                    <img src={companyInfo.logo} alt="Logo" className="w-12 h-12 object-contain mx-auto mb-1 rounded border border-gray-100 p-0.5" />
                  )}
                  <h4 className="text-sm font-black uppercase text-gray-900">
                    {isCompReady ? companyInfo.name : t('Company details not setup')}
                  </h4>
                  {isCompReady && companyInfo.address && <p className="text-[11px] text-gray-500">{companyInfo.address}</p>}
                  {isCompReady && companyInfo.phone && <p className="text-[11px] text-gray-500">Tel: {companyInfo.phone}</p>}
                  {isCompReady && companyInfo.tinNumber && <p className="text-[11px] font-bold text-gray-700">TIN: {companyInfo.tinNumber}</p>}
                  <div className="pt-1.5 text-[11px] font-black tracking-widest uppercase text-emerald-700">{t('DEBT PAYMENT RECEIPT')}</div>
                </div>

                <div className="space-y-1.5 text-[11px]">
                  <div className="flex justify-between"><span className="text-gray-500">{t('RECEIPT NO')}:</span><span className="font-bold">{debtReceiptData.receiptNumber}</span></div>
                  <div className="flex justify-between"><span className="text-gray-500">{t('DATE')}:</span><span>{debtReceiptData.paymentDate}</span></div>
                  <div className="flex justify-between"><span className="text-gray-500">{t('CUSTOMER')}:</span><span className="font-bold">{debtReceiptData.customerName}</span></div>
                  <div className="flex justify-between"><span className="text-gray-500">{t('METHOD')}:</span><span className="font-bold">{debtReceiptData.method}</span></div>
                  {debtReceiptData.reference && (
                    <div className="flex justify-between"><span className="text-gray-500">{t('REFERENCE')}:</span><span className="font-bold">{debtReceiptData.reference}</span></div>
                  )}
                  <div className="flex justify-between"><span className="text-gray-500">{t('RECEIVED BY')}:</span><span>{debtReceiptData.receivedBy}</span></div>
                  {debtReceiptData.paidOrderNumbers.length > 0 && (
                    <div className="flex justify-between gap-2"><span className="text-gray-500">{t('ORDERS')}:</span><span className="text-right font-semibold">{debtReceiptData.paidOrderNumbers.join(', ')}</span></div>
                  )}
                </div>

                <div className="border-t border-b border-dashed border-gray-300 py-3 space-y-1.5">
                  <div className="flex justify-between text-gray-600">
                    <span>{t('Previous Balance')}:</span>
                    <span>{fmt(debtReceiptData.previousBalance)}</span>
                  </div>
                  <div className="flex justify-between text-sm font-black text-emerald-700">
                    <span>{t('Amount Paid Now')}:</span>
                    <span>{fmt(debtReceiptData.paidNow)}</span>
                  </div>
                  <div className="flex justify-between font-black text-gray-900 pt-1 border-t border-dashed border-gray-200">
                    <span>{t('Remaining Balance')}:</span>
                    <span className={debtReceiptData.remainingBalance <= 0.005 ? 'text-emerald-700' : 'text-rose-600'}>
                      {fmt(debtReceiptData.remainingBalance)}
                    </span>
                  </div>
                </div>

                {(receiptContacts.storePhone || receiptContacts.branchPhone) && (
                  <div className="border-t border-dashed border-gray-300 pt-2.5 text-center text-[10px] text-gray-600 space-y-0.5">
                    <div className="font-black uppercase tracking-wider text-gray-800">{t('Customer Assistance')}</div>
                    {receiptContacts.storePhone && (
                      <div>
                        {t('Store Tel')}: <span className="font-bold">{receiptContacts.storePhone}</span>
                        {receiptContacts.storeName ? ` (${receiptContacts.storeName})` : ''}
                      </div>
                    )}
                    {receiptContacts.branchPhone && (
                      <div>
                        {t('Branch Tel')}: <span className="font-bold">{receiptContacts.branchPhone}</span>
                        {receiptContacts.branchName ? ` (${receiptContacts.branchName})` : ''}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="px-5 py-3.5 bg-gray-50 border-t border-gray-200 flex items-center justify-end gap-2 no-print">
                <button
                  type="button"
                  onClick={() => handlePrint()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 bg-white text-gray-700 text-xs font-bold hover:bg-gray-100"
                >
                  <Printer className="w-3.5 h-3.5" />
                  {t('Print Receipt')}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    generateDebtPaymentReceiptPDF({
                      receiptNumber: debtReceiptData.receiptNumber,
                      paymentDate: debtReceiptData.paymentDate,
                      customerName: debtReceiptData.customerName,
                      customerPhone: debtReceiptData.customerPhone,
                      method: debtReceiptData.method,
                      reference: debtReceiptData.reference,
                      receivedBy: debtReceiptData.receivedBy,
                      previousBalance: debtReceiptData.previousBalance,
                      amountPaid: debtReceiptData.paidNow,
                      remainingBalance: debtReceiptData.remainingBalance,
                      paidOrderNumbers: debtReceiptData.paidOrderNumbers,
                      storeName: receiptContacts.storeName || undefined,
                      storePhone: receiptContacts.storePhone || undefined,
                      branchName: receiptContacts.branchName || undefined,
                      branchPhone: receiptContacts.branchPhone || undefined,
                      currency,
                      exchangeRate,
                      language: settings?.language || 'en',
                      companyDetails: {
                        name: companyInfo.name,
                        branch: companyInfo.address || '',
                        phone: companyInfo.phone,
                        email: companyInfo.email,
                        tinNumber: companyInfo.tinNumber,
                        logo: companyInfo.logo,
                        isDemo: companyInfo.isDemo
                      }
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand text-white text-xs font-bold hover:opacity-90"
                >
                  <Download className="w-3.5 h-3.5" />
                  {t('Download PDF Receipt')}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Supplier Payables Details Drawer */}
      {payableDrawerSummary && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[1px] flex justify-end no-print" onClick={() => setSelectedPayableSupplierId(null)}>
          <div
            className="bg-white w-full max-w-2xl h-full shadow-2xl border-l border-gray-200 flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between gap-3 bg-white">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-black text-gray-900">{payableDrawerSummary.supplier.name}</h3>
                  {payableDrawerSummary.remainingBalance <= 0.005 ? (
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">{t('Paid')}</span>
                  ) : payableDrawerSummary.overdue ? (
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">{t('Overdue')}</span>
                  ) : (
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">{t('Active Unpaid')}</span>
                  )}
                </div>
                <p className="text-xs text-gray-500 mt-0.5">
                  {payableDrawerSummary.supplier.phone || t('No phone')} · {payableDrawerSummary.unpaidPOs.length} {t('unpaid PO(s)')}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {payableDrawerSummary.remainingBalance > 0.005 && (
                  <button
                    type="button"
                    onClick={() => openSupplierPayModal(payableDrawerSummary)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand text-white hover:opacity-90 text-xs font-bold transition shadow-2xs"
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    {t('Pay Supplier')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedPayableSupplierId(null)}
                  className="p-1.5 rounded-lg border border-gray-200 text-gray-500 hover:text-gray-800 hover:bg-gray-50 transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="px-6 py-3 bg-gray-50 border-b border-gray-200 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <span className="text-[10px] font-bold uppercase text-gray-400 block">{t('Total Billed')}</span>
                <span className="font-mono tabular-nums font-bold text-gray-900">{fmt(payableDrawerSummary.totalPayable)}</span>
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase text-gray-400 block">{t('Paid So Far')}</span>
                <span className="font-mono tabular-nums font-bold text-emerald-700">{fmt(payableDrawerSummary.paidSoFar)}</span>
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase text-gray-400 block">{t('Amount Payable')}</span>
                <span className={`font-mono tabular-nums font-black ${payableDrawerSummary.remainingBalance <= 0.005 ? 'text-emerald-700' : 'text-orange-600'}`}>
                  {fmt(payableDrawerSummary.remainingBalance)}
                </span>
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase text-gray-400 block">{t('Due Date')}</span>
                <span className={`font-mono tabular-nums font-bold ${payableDrawerSummary.overdue ? 'text-rose-600' : 'text-gray-700'}`}>
                  {payableDrawerSummary.dueDate || '—'}
                </span>
              </div>
            </div>

            <div className="px-6 pt-3 border-b border-gray-200 flex items-center gap-4 text-xs font-bold">
              <button
                type="button"
                onClick={() => setPayableDrawerTab('orders')}
                className={`pb-2.5 border-b-2 transition ${payableDrawerTab === 'orders' ? 'border-brand text-brand' : 'border-transparent text-gray-500 hover:text-gray-800'}`}
              >
                {t('Purchase Orders')} ({payableDrawerSummary.allCreditPOs.length})
              </button>
              <button
                type="button"
                onClick={() => setPayableDrawerTab('history')}
                className={`pb-2.5 border-b-2 transition flex items-center gap-1.5 ${payableDrawerTab === 'history' ? 'border-brand text-brand' : 'border-transparent text-gray-500 hover:text-gray-800'}`}
              >
                <History className="w-3.5 h-3.5" />
                {t('Payment History')} ({payableDrawerSummary.paymentHistory.length})
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {payableDrawerTab === 'orders' ? (
                <div className="border border-gray-200 rounded-xl overflow-hidden">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-gray-50 border-b border-gray-200 text-gray-500 text-[10px] uppercase font-bold tracking-wider">
                      <tr>
                        <th className="p-2.5">{t('PO #')}</th>
                        <th className="p-2.5">{t('Items')}</th>
                        <th className="p-2.5 text-right">{t('PO Total')}</th>
                        <th className="p-2.5 text-right">{t('Paid')}</th>
                        <th className="p-2.5 text-right">{t('Balance')}</th>
                        <th className="p-2.5">{t('Status')}</th>
                        <th className="p-2.5 text-right">{t('Action')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {payableDrawerSummary.allCreditPOs.map((poItem) => (
                        <tr key={poItem.poId} className="hover:bg-gray-50/70">
                          <td className="p-2.5">
                            <div className="font-bold text-gray-900 font-mono">{poItem.poNumber}</div>
                            <div className="text-[10px] text-gray-500 font-mono">
                              {poItem.date}{poItem.dueDate ? ` · Due ${poItem.dueDate}` : ''}
                            </div>
                          </td>
                          <td className="p-2.5 text-gray-600 max-w-[160px] truncate" title={poItem.productSummary}>{poItem.productSummary || '—'}</td>
                          <td className="p-2.5 text-right font-mono tabular-nums text-gray-800">{fmt(poItem.total)}</td>
                          <td className="p-2.5 text-right font-mono tabular-nums text-emerald-700 font-semibold">{fmt(poItem.amountPaid)}</td>
                          <td className={`p-2.5 text-right font-mono tabular-nums font-bold ${poItem.balanceDue > 0.005 ? 'text-orange-600' : 'text-gray-500'}`}>
                            {fmt(poItem.balanceDue)}
                          </td>
                          <td className="p-2.5">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                              poItem.paymentStatus === 'Paid'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : poItem.isOverdue
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : poItem.paymentStatus === 'Partially Paid'
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-orange-50 text-orange-700 border-orange-200'
                            }`}>
                              {t(poItem.paymentStatus)}{poItem.isOverdue ? ` · ${t('Overdue')}` : ''}
                            </span>
                          </td>
                          <td className="p-2.5 text-right">
                            {poItem.balanceDue > 0.005 ? (
                              <button
                                type="button"
                                onClick={() => openSupplierPayModal(payableDrawerSummary, String(poItem.poId))}
                                className="px-2 py-1 rounded bg-brand text-white text-[11px] font-bold hover:opacity-90 transition"
                              >
                                {t('Pay')}
                              </button>
                            ) : (
                              <span className="text-[10px] font-bold text-emerald-600">{t('Settled')}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="border border-gray-200 rounded-xl overflow-hidden">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-gray-50 border-b border-gray-200 text-gray-500 text-[10px] uppercase font-bold tracking-wider">
                      <tr>
                        <th className="p-2.5">{t('Date')}</th>
                        <th className="p-2.5">{t('PO #')}</th>
                        <th className="p-2.5">{t('Method')}</th>
                        <th className="p-2.5">{t('Reference')}</th>
                        <th className="p-2.5">{t('Paid By')}</th>
                        <th className="p-2.5 text-right">{t('Amount')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {payableDrawerSummary.paymentHistory.map((sp) => (
                        <tr key={sp.id} className="hover:bg-gray-50/70">
                          <td className="p-2.5 font-mono text-gray-600">{sp.paymentDate}</td>
                          <td className="p-2.5 font-bold text-gray-900 font-mono">{sp.poNumber}</td>
                          <td className="p-2.5 font-semibold text-gray-800">{sp.method}</td>
                          <td className="p-2.5 font-mono text-gray-600">{sp.reference || '—'}</td>
                          <td className="p-2.5 text-gray-700">{sp.paidBy}</td>
                          <td className="p-2.5 text-right font-mono tabular-nums font-bold text-emerald-700">{fmt(sp.amount)}</td>
                        </tr>
                      ))}
                      {payableDrawerSummary.paymentHistory.length === 0 && (
                        <tr>
                          <td colSpan={6} className="p-6 text-center text-gray-400 font-semibold">{t('No supplier payments recorded yet')}</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Record Supplier Payment Modal */}
      {supPayModalSummary && (() => {
        const selectedTargetPO = supPayModalSummary.unpaidPOs.find(p => String(p.poId) === String(supTargetPoId));
        const maxPayable = supPayMode === 'specific'
          ? (selectedTargetPO?.balanceDue ?? 0)
          : supPayModalSummary.remainingBalance;
        const parsedAmt = round2(parseFloat(supPayAmountStr) || 0);

        const handleSubmitSupPay = async (e: React.FormEvent) => {
          e.preventDefault();
          setSupPayError(null);
          if (!onRecordSupplierPayment) {
            setSupPayError(t('Supplier payment handler is not configured.'));
            return;
          }
          if (!Number.isFinite(parsedAmt) || parsedAmt <= 0) {
            setSupPayError(t('Enter a valid amount greater than zero.'));
            return;
          }
          if (parsedAmt > maxPayable + 0.01) {
            setSupPayError(`${t('Amount cannot exceed payable balance')} (${fmt(maxPayable)}).`);
            return;
          }
          try {
            setIsSubmittingSupPay(true);
            const res = await onRecordSupplierPayment({
              supplier: supPayModalSummary.supplier,
              mode: supPayMode,
              targetPoId: supPayMode === 'specific' ? supTargetPoId : null,
              amount: Math.min(parsedAmt, maxPayable),
              method: supPayMethod,
              reference: supPayRef.trim(),
              paymentDate: supPayDate || todayStr
            });
            setSupplierPayModalId(null);
            toast.success(`${t('Supplier payment recorded')}: ${fmt(Math.min(parsedAmt, maxPayable))}${res && (res as any).receiptNumber ? ` · ${(res as any).receiptNumber}` : ''}`);
          } catch (err: any) {
            setSupPayError(err?.message || t('Failed to record supplier payment.'));
          } finally {
            setIsSubmittingSupPay(false);
          }
        };

        return (
          <div className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 no-print" onClick={() => setSupplierPayModalId(null)}>
            <div className="bg-white rounded-2xl border border-gray-200 shadow-2xl w-full max-w-md overflow-hidden" onClick={(e) => e.stopPropagation()}>
              <div className="px-5 py-4 border-b border-gray-200 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-black text-gray-900">{t('Record Supplier Payment')}</h3>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {supPayModalSummary.supplier.name} · {t('Payable')}: <strong className="font-mono text-orange-600">{fmt(supPayModalSummary.remainingBalance)}</strong>
                  </p>
                </div>
                <button type="button" onClick={() => setSupplierPayModalId(null)} className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSubmitSupPay} className="p-5 space-y-4 text-xs">
                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold uppercase text-gray-500 block">{t('Payment Allocation')}</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => { setSupPayMode('fifo'); setSupPayError(null); }}
                      className={`py-2 px-3 rounded-lg border text-xs font-bold transition ${supPayMode === 'fifo' ? 'border-brand bg-brand/5 text-brand' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}
                    >
                      {t('Oldest PO First (FIFO)')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSupPayMode('specific');
                        if (!supTargetPoId && supPayModalSummary.unpaidPOs[0]) {
                          setSupTargetPoId(String(supPayModalSummary.unpaidPOs[0].poId));
                        }
                        setSupPayError(null);
                      }}
                      className={`py-2 px-3 rounded-lg border text-xs font-bold transition ${supPayMode === 'specific' ? 'border-brand bg-brand/5 text-brand' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}
                    >
                      {t('Specific PO')}
                    </button>
                  </div>
                </div>

                {supPayMode === 'specific' && (
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold uppercase text-gray-500 block">{t('Select Purchase Order')}</label>
                    <select
                      value={supTargetPoId}
                      onChange={(e) => { setSupTargetPoId(e.target.value); setSupPayError(null); }}
                      className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-white text-xs font-semibold text-gray-800 outline-none focus:border-brand"
                    >
                      {supPayModalSummary.unpaidPOs.map((po) => (
                        <option key={po.poId} value={String(po.poId)}>
                          {po.poNumber} ({po.date}) — {t('Balance')}: {fmt(po.balanceDue)}{po.isOverdue ? ` [${t('Overdue')}]` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-bold uppercase text-gray-500">{t('Amount (USD Base)')}</label>
                    <button
                      type="button"
                      onClick={() => setSupPayAmountStr(String(round2(maxPayable)))}
                      className="text-[11px] font-bold text-brand hover:underline font-mono"
                    >
                      {t('Pay Full')}: {fmt(maxPayable)}
                    </button>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    max={maxPayable + 0.01}
                    required
                    value={supPayAmountStr}
                    onChange={(e) => { setSupPayAmountStr(e.target.value); setSupPayError(null); }}
                    placeholder={`Max ${round2(maxPayable).toFixed(2)}`}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg font-mono font-bold text-sm text-gray-900 outline-none focus:border-brand"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold uppercase text-gray-500 block">{t('Payment Method')}</label>
                    <select
                      value={supPayMethod}
                      onChange={(e) => setSupPayMethod(e.target.value as DebtRepaymentMethod)}
                      className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-white text-xs font-semibold text-gray-800 outline-none focus:border-brand"
                    >
                      <option value="Bank">{t('Bank')}</option>
                      <option value="M-Pesa">M-Pesa</option>
                      <option value="Cash">{t('Cash')}</option>
                      <option value="Card">{t('Card')}</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold uppercase text-gray-500 block">{t('Payment Date')}</label>
                    <input
                      type="date"
                      value={supPayDate}
                      onChange={(e) => setSupPayDate(e.target.value)}
                      required
                      className="w-full px-3 py-2 border border-gray-200 rounded-lg font-mono text-xs text-gray-800 outline-none focus:border-brand"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-bold uppercase text-gray-500 block">{t('Reference / Bank Slip / M-Pesa Code')}</label>
                  <input
                    type="text"
                    value={supPayRef}
                    onChange={(e) => setSupPayRef(e.target.value)}
                    placeholder="e.g. CRDB-TX-9921"
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-xs text-gray-800 outline-none focus:border-brand"
                  />
                </div>

                {supPayError && (
                  <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 flex-shrink-0" />
                    <span>{supPayError}</span>
                  </div>
                )}

                <div className="pt-2 border-t border-gray-200 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setSupplierPayModalId(null)}
                    className="px-3.5 py-2 rounded-lg border border-gray-200 text-gray-700 font-semibold hover:bg-gray-50 transition"
                  >
                    {t('Cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingSupPay || parsedAmt <= 0 || parsedAmt > maxPayable + 0.01}
                    className="px-4 py-2 rounded-lg bg-brand text-white font-bold hover:opacity-90 disabled:opacity-50 transition"
                  >
                    {isSubmittingSupPay ? t('Saving...') : t('Save Payment')}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
