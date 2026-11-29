import React, { useState } from 'react';
import { SalesOrder, Expense, StockItem, Store, Company, Branch, MarketplaceOrder, Settings } from '../types';
import { formatMoney, exportToExcel, translate } from '../utils/format';
import { handlePrintWithFallback } from '../utils/printHelper';
import { ConfirmActionModal } from './ConfirmActionModal';
import { sameId } from '../utils/idUtils';
import { resolveOrderCompanyDetails, resolveReceiptHierarchyContacts } from '../utils/companyReceiptHelper';
import { 
  Printer, FileSpreadsheet, Calendar, Search, ArrowUpRight, ArrowDownRight, 
  DollarSign, TrendingUp, Briefcase, Mail, Send, CheckCircle2, Loader, Sparkles, AlertCircle, X, Building2, Eye
} from 'lucide-react';

interface FinancialReportProps {
  salesOrders: SalesOrder[];
  marketplaceOrders?: MarketplaceOrder[];
  expenses: Expense[];
  stockItems: StockItem[];
  stores: Store[];
  companies?: Company[];
  branches?: Branch[];
  settings?: Settings;
  currentCompanyId?: string | number | null;
  currentBranchId?: string | number | null;
  currentStoreId: string | number | null;
  currency: string;
  exchangeRate: number;
  language?: 'en' | 'sw' | 'fr' | 'es';
}

export default function FinancialReport({
  salesOrders,
  marketplaceOrders = [],
  expenses,
  stockItems,
  stores,
  companies = [],
  branches = [],
  settings,
  currentCompanyId,
  currentBranchId,
  currentStoreId,
  currency,
  exchangeRate,
  language = 'en'
}: FinancialReportProps) {
  const [periodType, setPeriodType] = useState<'day' | 'month'>('month');
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split('T')[0]);
  const [selectedMonth, setSelectedMonth] = useState(new Date().toISOString().slice(0, 7)); // e.g. "2026-07"
  const [sourceFilter, setSourceFilter] = useState<'all' | 'pos' | 'marketplace'>('all');
  const [drilldownOrder, setDrilldownOrder] = useState<{ source: 'pos' | 'marketplace'; order: any } | null>(null);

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

  const t = (text: string) => translate(text, language);

  // Email simulation states
  const [showEmailPreview, setShowEmailPreview] = useState(false);
  const [emailSending, setEmailSending] = useState(false);
  const [emailSent, setEmailSent] = useState(false);
  const [targetEmail, setTargetEmail] = useState('globaltradecore@gmail.com');

  const getStoreName = (id?: number | string | null) => {
    return stores.find(s => sameId(s.id, id))?.name || `Store #${id}`;
  };

  // Stores belonging to the currently active company
  const companyStoreIds = React.useMemo(() => {
    const companyBranchIds = branches.filter(b => sameId(b.companyId, currentCompanyId)).map(b => b.id);
    const companyStores = stores.filter(s => companyBranchIds.includes(s.branchId)).map(s => s.id);
    return companyStores.length > 0 ? companyStores : stores.filter(s => !s.isDeleted).map(s => s.id);
  }, [currentCompanyId, branches, stores]);

  const matchesStore = (id?: number | string | null) => {
    if (id == null) return true;
    if (currentStoreId) return sameId(id, currentStoreId);
    return companyStoreIds.length === 0 || companyStoreIds.some(csId => sameId(csId, id));
  };

  const getPeriodSales = () => {
    return salesOrders.filter(so => {
      const matchStore = matchesStore(so.storeId);
      const matchDate = periodType === 'day' 
        ? so.date === selectedDate 
        : so.date.startsWith(selectedMonth);
      return matchStore && matchDate;
    });
  };

  const getPeriodExpenses = () => {
    return expenses.filter(exp => {
      const matchStore = matchesStore(exp.storeId);
      const matchDate = periodType === 'day' 
        ? exp.date === selectedDate 
        : exp.date.startsWith(selectedMonth);
      return matchStore && matchDate;
    });
  };

  const sales = getPeriodSales();
  const periodExpenses = getPeriodExpenses();

  // Marketplace order filtering (by company + date, delivered/verified only)
  const getPeriodMpOrders = () => {
    return marketplaceOrders.filter(o => {
      if (currentCompanyId && !sameId(o.companyId, currentCompanyId)) return false;
      if (!['delivered', 'verified'].includes(o.status)) return false;
      const d = new Date(o.createdAt);
      const dateStr = d.toISOString().split('T')[0];
      return periodType === 'day' ? dateStr === selectedDate : dateStr.startsWith(selectedMonth);
    });
  };
  const mpOrders = getPeriodMpOrders();

  // POS calculations
  const posRevenue = sales.reduce((sum, so) => sum + so.total, 0);
  const posCOGS = sales.reduce((sum, so) => sum + (so.items || []).reduce((acc, item) => acc + (item.qty * item.cost), 0), 0);
  const posCount = sales.length;

  // Marketplace calculations — SEPARATING SHIPPING ZONE COSTS FROM PRODUCT SALES PRICE
  // Product revenue reflects exact merchandise sales price only; shipping zone fees are treated as fulfillment logistics expenses.
  const mpOrdersCalculated = mpOrders.map(o => {
    const shipping = o.shippingFee || (o as any).shippingCost || (o as any).shipping_cost || 0;
    const productPriceOnly = Math.max(0, o.totalAmount - shipping);
    const cogs = (o.items || []).reduce((acc: number, item: any) => acc + ((item.cost || 0) * (item.qty || item.quantity || 1)), 0);
    return { ...o, shippingFeeAmount: shipping, productPriceOnly, cogs };
  });

  const mpProductRevenue = mpOrdersCalculated.reduce((sum, o) => sum + o.productPriceOnly, 0);
  const mpShipping = mpOrdersCalculated.reduce((sum, o) => sum + o.shippingFeeAmount, 0);
  const mpCOGS = mpOrdersCalculated.reduce((sum, o) => sum + o.cogs, 0);
  const mpCount = mpOrders.length;

  // Exact Sales Prices: Gross sales revenue includes pure product sales (without shipping markup)
  const totalRevenue = (sourceFilter !== 'marketplace' ? posRevenue : 0) + (sourceFilter !== 'pos' ? mpProductRevenue : 0);
  const totalCOGS = (sourceFilter !== 'marketplace' ? posCOGS : 0) + (sourceFilter !== 'pos' ? mpCOGS : 0);
  const grossProfit = totalRevenue - totalCOGS;
  const grossMarginPercent = totalRevenue > 0 ? (grossProfit / totalRevenue) * 100 : 0;

  // Operating Expenses: Standard expenses + Shipping Zone Delivery Logistics Expenses
  const baseExpensesTotal = periodExpenses.reduce((sum, exp) => sum + exp.amount, 0);
  const shippingLogisticsExpense = sourceFilter !== 'pos' ? mpShipping : 0;
  const totalExpenses = baseExpensesTotal + shippingLogisticsExpense;

  const expensesByCategory = periodExpenses.reduce((acc, exp) => {
    acc[exp.category] = (acc[exp.category] || 0) + exp.amount;
    return acc;
  }, {} as Record<string, number>);

  if (shippingLogisticsExpense > 0) {
    expensesByCategory['Shipping & Delivery Logistics (Shipping Zones)'] = (expensesByCategory['Shipping & Delivery Logistics (Shipping Zones)'] || 0) + shippingLogisticsExpense;
  }

  const netProfit = grossProfit - totalExpenses;
  const netMarginPercent = totalRevenue > 0 ? (netProfit / totalRevenue) * 100 : 0;

  // GRAPHICAL PLOTTING DATA GENERATOR (SVG LINE CHART)
  const getChartPoints = () => {
    const isMonth = periodType === 'month';
    const points: { label: string; sales: number; expenses: number; net: number }[] = [];

    if (isMonth) {
      // Month breakdown (days 1-30/31)
      const year = parseInt(selectedMonth.split('-')[0]) || 2026;
      const month = parseInt(selectedMonth.split('-')[1]) || 7;
      const daysInMonth = new Date(year, month, 0).getDate();

      for (let d = 1; d <= daysInMonth; d++) {
        const dayStr = `${selectedMonth}-${String(d).padStart(2, '0')}`;
        const daySales = salesOrders.filter(so => 
          matchesStore(so.storeId) && so.date === dayStr
        );
        const dayExps = expenses.filter(exp => 
          matchesStore(exp.storeId) && exp.date === dayStr
        );
        const dayMp = mpOrdersCalculated.filter(o => {
          const dStr = new Date(o.createdAt).toISOString().split('T')[0];
          return dStr === dayStr;
        });

        const posRev = daySales.reduce((sum, so) => sum + so.total, 0);
        const posCost = daySales.reduce((sum, so) => sum + (so.items || []).reduce((acc, item) => acc + (item.qty * item.cost), 0), 0);
        const mpRev = dayMp.reduce((sum, o) => sum + o.productPriceOnly, 0);
        const mpCost = dayMp.reduce((sum, o) => sum + o.cogs, 0);
        const mpShipExp = dayMp.reduce((sum, o) => sum + o.shippingFeeAmount, 0);

        const rev = (sourceFilter !== 'marketplace' ? posRev : 0) + (sourceFilter !== 'pos' ? mpRev : 0);
        const cogs = (sourceFilter !== 'marketplace' ? posCost : 0) + (sourceFilter !== 'pos' ? mpCost : 0);
        const exp = dayExps.reduce((sum, e) => sum + e.amount, 0) + (sourceFilter !== 'pos' ? mpShipExp : 0);

        points.push({
          label: `${d}`,
          sales: rev,
          expenses: exp,
          net: (rev - cogs) - exp
        });
      }
    } else {
      // Last 7 days comparison leading up to selectedDate
      const baseDate = new Date(selectedDate);
      for (let i = 6; i >= 0; i--) {
        const d = new Date(baseDate);
        d.setDate(d.getDate() - i);
        const dayStr = d.toISOString().split('T')[0];
        const dayLabel = d.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric' });

        const daySales = salesOrders.filter(so => 
          matchesStore(so.storeId) && so.date === dayStr
        );
        const dayExps = expenses.filter(exp => 
          matchesStore(exp.storeId) && exp.date === dayStr
        );
        const dayMp = mpOrdersCalculated.filter(o => {
          const dStr = new Date(o.createdAt).toISOString().split('T')[0];
          return dStr === dayStr;
        });

        const posRev = daySales.reduce((sum, so) => sum + so.total, 0);
        const posCost = daySales.reduce((sum, so) => sum + (so.items || []).reduce((acc, item) => acc + (item.qty * item.cost), 0), 0);
        const mpRev = dayMp.reduce((sum, o) => sum + o.productPriceOnly, 0);
        const mpCost = dayMp.reduce((sum, o) => sum + o.cogs, 0);
        const mpShipExp = dayMp.reduce((sum, o) => sum + o.shippingFeeAmount, 0);

        const rev = (sourceFilter !== 'marketplace' ? posRev : 0) + (sourceFilter !== 'pos' ? mpRev : 0);
        const cogs = (sourceFilter !== 'marketplace' ? posCost : 0) + (sourceFilter !== 'pos' ? mpCost : 0);
        const exp = dayExps.reduce((sum, e) => sum + e.amount, 0) + (sourceFilter !== 'pos' ? mpShipExp : 0);

        points.push({
          label: dayLabel,
          sales: rev,
          expenses: exp,
          net: (rev - cogs) - exp
        });
      }
    }
    return points;
  };

  const chartData = getChartPoints();

  // Draw Line SVG Math Helper
  const renderSVGLineChart = () => {
    const width = 800;
    const height = 180;
    const paddingLeft = 55;
    const paddingRight = 20;
    const paddingTop = 15;
    const paddingBottom = 25;

    const chartW = width - paddingLeft - paddingRight;
    const chartH = height - paddingTop - paddingBottom;

    // Find Max Value for scaling
    const maxVal = Math.max(
      ...chartData.map(d => Math.max(d.sales, d.expenses, Math.abs(d.net))), 
      100
    );

    const getX = (index: number) => {
      if (chartData.length <= 1) return paddingLeft + chartW / 2;
      return paddingLeft + (index / (chartData.length - 1)) * chartW;
    };

    const getY = (val: number) => {
      // Maps value to SVG space, supports negative values by placing them lower
      const scale = chartH / maxVal;
      return paddingTop + chartH - (val * scale);
    };

    // Construct path segments
    let salesPath = '';
    let expensesPath = '';
    let netPath = '';

    chartData.forEach((d, idx) => {
      const x = getX(idx);
      const ySales = getY(d.sales);
      const yExpenses = getY(d.expenses);
      const yNet = getY(d.net);

      if (idx === 0) {
        salesPath = `M ${x} ${ySales}`;
        expensesPath = `M ${x} ${yExpenses}`;
        netPath = `M ${x} ${yNet}`;
      } else {
        salesPath += ` L ${x} ${ySales}`;
        expensesPath += ` L ${x} ${yExpenses}`;
        netPath += ` L ${x} ${yNet}`;
      }
    });

    const horizontalGridLines = [0.25, 0.5, 0.75, 1.0];

    return (
      <div className="overflow-x-auto select-none">
        <svg className="w-full min-w-[700px] h-[210px]" viewBox={`0 0 ${width} ${height + 30}`}>
          {/* Horizontal Gridlines */}
          {horizontalGridLines.map((ratio, idx) => {
            const y = paddingTop + chartH * (1 - ratio);
            const gridVal = maxVal * ratio;
            return (
              <g key={idx} className="opacity-40">
                <line 
                  x1={paddingLeft} 
                  y1={y} 
                  x2={width - paddingRight} 
                  y2={y} 
                  stroke="#e2e8f0" 
                  strokeDasharray="4 4" 
                  strokeWidth="1"
                />
                <text 
                  x={paddingLeft - 8} 
                  y={y + 4} 
                  className="text-[9px] font-mono font-bold text-gray-400 text-right"
                  textAnchor="end"
                >
                  {formatMoney(gridVal, currency, exchangeRate)}
                </text>
              </g>
            );
          })}

          {/* Zero baseline */}
          <line 
            x1={paddingLeft} 
            y1={getY(0)} 
            x2={width - paddingRight} 
            y2={getY(0)} 
            stroke="#94a3b8" 
            strokeWidth="1.5"
            className="opacity-60"
          />
          <text 
            x={paddingLeft - 8} 
            y={getY(0) + 4} 
            className="text-[9px] font-mono font-bold text-gray-500 text-right"
            textAnchor="end"
          >
            {formatMoney(0, currency, exchangeRate)}
          </text>

          {/* X Axis labels */}
          {chartData.map((d, idx) => {
            // Show all labels for weekly, show every 5th label for monthly to prevent overlapping
            const showLabel = periodType === 'day' || idx === 0 || idx === chartData.length - 1 || (idx + 1) % 5 === 0;
            if (!showLabel) return null;
            const x = getX(idx);
            return (
              <g key={idx}>
                <line x1={x} y1={paddingTop + chartH} x2={x} y2={paddingTop + chartH + 4} stroke="#cbd5e1" strokeWidth="1" />
                <text 
                  x={x} 
                  y={paddingTop + chartH + 16} 
                  className="text-[9px] font-bold text-gray-500 text-center"
                  textAnchor="middle"
                >
                  {d.label}
                </text>
              </g>
            );
          })}

          {/* Render lines */}
          {chartData.length > 1 && (
            <>
              {/* Sales Line */}
              <path d={salesPath} fill="none" stroke="#22c55e" strokeWidth="3" strokeLinecap="round" className="transition-all duration-300" />
              {/* Expenses Line */}
              <path d={expensesPath} fill="none" stroke="#f97316" strokeWidth="3" strokeLinecap="round" className="transition-all duration-300" />
              {/* Net Profit Line */}
              <path d={netPath} fill="none" stroke="#ef4444" strokeWidth="3" strokeLinecap="round" className="transition-all duration-300" />
            </>
          )}

          {/* Render interactive data circles */}
          {chartData.map((d, idx) => {
            const x = getX(idx);
            // Hover states circles for active nodes
            const showDetails = periodType === 'day' || idx % 4 === 0;
            if (!showDetails) return null;
            return (
              <g key={idx} className="group cursor-help">
                <circle cx={x} cy={getY(d.sales)} r="3.5" fill="#22c55e" className="hover:r-5 transition-all" />
                <circle cx={x} cy={getY(d.expenses)} r="3.5" fill="#f97316" className="hover:r-5 transition-all" />
                <circle cx={x} cy={getY(d.net)} r="3.5" fill="#ef4444" className="hover:r-5 transition-all" />
              </g>
            );
          })}
        </svg>
      </div>
    );
  };

  // EXPORT TO EXCEL SHEET (.XLS)
  const handleExportExcel = () => {
    const formattedPeriod = periodType === 'day' ? selectedDate : selectedMonth;
    const storeText = currentStoreId ? stores.find(s => sameId(s.id, currentStoreId))?.name : 'All Stores';
    const reportEntityTitle = (activeReportCompanyDetails.isConfigured ? activeReportCompanyDetails.name : activeCompanyObj?.name) || 'TRADECORE ERP';

    let tableHtml = `
      <table>
        <tr>
          <td colspan="4" style="font-size: 16px; font-weight: bold; color: #ef4444; text-align: center;">
            ${reportEntityTitle} - COMMERCIAL INCOME STATEMENT REPORT
          </td>
        </tr>
        <tr>
          <td colspan="4" style="text-align: center; color: #475569; font-weight: bold;">
            Statement period: ${formattedPeriod} | Store Depot: ${storeText}
          </td>
        </tr>
        <tr><td colspan="4"></td></tr>
        <tr style="background-color: #ef4444; color: white; font-weight: bold; font-size: 13px;">
          <th style="padding: 10px; border: 1px solid #cbd5e1;">Line Item Category</th>
          <th style="padding: 10px; border: 1px solid #cbd5e1; text-align: right;">Debit (Outflow)</th>
          <th style="padding: 10px; border: 1px solid #cbd5e1; text-align: right;">Credit (Inflow)</th>
          <th style="padding: 10px; border: 1px solid #cbd5e1; text-align: right;">Balance Statement Amount</th>
        </tr>
        
        <tr>
          <td style="font-weight: bold; color: #1e293b; padding-top: 10px; font-size: 12px;" colspan="4">1. OPERATING REVENUES</td>
        </tr>
        <tr>
          <td style="padding-left: 15px; border: 1px solid #e2e8f0;">Gross Merchandise Product Sales (Excluding Shipping Zone Fee)</td>
          <td style="border: 1px solid #e2e8f0;"></td>
          <td style="border: 1px solid #e2e8f0; text-align: right; color: #16a34a; font-weight: bold;">${formatMoney(totalRevenue, currency, exchangeRate)}</td>
          <td style="border: 1px solid #e2e8f0; text-align: right; font-weight: bold; color: #16a34a;">${formatMoney(totalRevenue, currency, exchangeRate)}</td>
        </tr>
        
        <tr>
          <td style="font-weight: bold; color: #1e293b; padding-top: 10px; font-size: 12px;" colspan="4">2. COST OF GOODS SOLD (COGS)</td>
        </tr>
        <tr>
          <td style="padding-left: 15px; border: 1px solid #e2e8f0;">Direct Product Inventory Purchase Cost</td>
          <td style="border: 1px solid #e2e8f0; text-align: right; color: #dc2626; font-weight: bold;">${formatMoney(totalCOGS, currency, exchangeRate)}</td>
          <td style="border: 1px solid #e2e8f0;"></td>
          <td style="border: 1px solid #e2e8f0; text-align: right; font-weight: bold; color: #dc2626;">-${formatMoney(totalCOGS, currency, exchangeRate)}</td>
        </tr>
        
        <tr style="background-color: #f8fafc; font-weight: bold; border: 1px solid #cbd5e1;">
          <td style="padding: 8px;">3. GROSS TRADING STATEMENT MARGIN</td>
          <td style="padding: 8px;"></td>
          <td style="padding: 8px;"></td>
          <td style="padding: 8px; text-align: right; color: #1e3a8a; font-size: 13px;">${formatMoney(grossProfit, currency, exchangeRate)}</td>
        </tr>
        
        <tr>
          <td style="font-weight: bold; color: #1e293b; padding-top: 10px; font-size: 12px;" colspan="4">4. OPERATING EXPENDITURES (OPEX)</td>
        </tr>
    `;

    Object.entries(expensesByCategory).forEach(([cat, val]) => {
      tableHtml += `
        <tr>
          <td style="padding-left: 15px; border: 1px solid #e2e8f0;">Expense Class: ${cat}</td>
          <td style="border: 1px solid #e2e8f0; text-align: right; color: #dc2626;">${formatMoney(val, currency, exchangeRate)}</td>
          <td style="border: 1px solid #e2e8f0;"></td>
          <td style="border: 1px solid #e2e8f0; text-align: right; font-weight: bold; color: #dc2626;">-${formatMoney(val, currency, exchangeRate)}</td>
        </tr>
      `;
    });

    tableHtml += `
        <tr style="font-weight: bold; background-color: #f8fafc;">
          <td style="padding-left: 15px; border: 1px solid #e2e8f0;">Total General Operating Expenses</td>
          <td style="border: 1px solid #e2e8f0; text-align: right; color: #dc2626;">${formatMoney(totalExpenses, currency, exchangeRate)}</td>
          <td style="border: 1px solid #e2e8f0;"></td>
          <td style="border: 1px solid #e2e8f0; text-align: right; font-weight: bold; color: #dc2626;">-${formatMoney(totalExpenses, currency, exchangeRate)}</td>
        </tr>
        <tr><td colspan="4"></td></tr>
        <tr style="background-color: #fef2f2; font-weight: bold; font-size: 13px; border-top: 2px solid #ef4444;">
          <td style="color: #dc2626; padding: 10px; border: 1px solid #cbd5e1;">NET STATEMENT SURPLUS (P&L)</td>
          <td style="border: 1px solid #cbd5e1;"></td>
          <td style="border: 1px solid #cbd5e1;"></td>
          <td style="text-align: right; color: #dc2626; font-size: 14px; padding: 10px; border: 1px solid #cbd5e1;">${formatMoney(netProfit, currency, exchangeRate)}</td>
        </tr>
      </table>
    `;

    exportToExcel(tableHtml, `Commercial_Income_Statement_${formattedPeriod}`);
  };

  const handleSimulateEmailDispatch = () => {
    setEmailSending(true);
    setEmailSent(false);
    setTimeout(() => {
      setEmailSending(false);
      setEmailSent(true);
      setTimeout(() => {
        setEmailSent(false);
        setShowEmailPreview(false);
      }, 3000);
    }, 2000);
  };

  const activeCompanyObj = companies.find(c => sameId(c.id, currentCompanyId));
  const activeBranchObj = branches.find(b => sameId(b.id, currentBranchId));
  const activeStoreObj = stores.find(s => sameId(s.id, currentStoreId));
  const activeReportCompanyDetails = resolveOrderCompanyDetails({
    companyId: currentCompanyId,
    companies,
    branches,
    stores,
    settings
  });

  return (
    <div className="space-y-6">
      {/* Entity Context Header Banner */}
      <div className="bg-slate-900 text-white rounded-2xl p-4 shadow-sm border border-slate-800 flex flex-wrap items-center justify-between gap-3 no-print">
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

      {/* Search Period and controls */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 flex flex-col lg:flex-row lg:items-end gap-4 no-print animate-fade-in">
        <div className="flex-1 space-y-1">
          <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Statement Period Scope</label>
          <div className="flex bg-gray-100 p-1 rounded-lg">
            <button
              onClick={() => setPeriodType('day')}
              className={`flex-1 py-1.5 rounded-md text-xs font-bold transition ${
                periodType === 'day' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-900'
              }`}
            >
              Daily Report
            </button>
            <button
              onClick={() => setPeriodType('month')}
              className={`flex-1 py-1.5 rounded-md text-xs font-bold transition ${
                periodType === 'month' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-900'
              }`}
            >
              Monthly Report
            </button>
          </div>
        </div>

        {periodType === 'day' ? (
          <div className="flex-1 space-y-1">
            <label className="text-xs font-bold text-gray-400 uppercase block tracking-wider">Select Day</label>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white font-medium focus:ring-2 focus:ring-brand/20 outline-none text-gray-700"
            />
          </div>
        ) : (
          <div className="flex-1 space-y-1">
            <label className="text-xs font-bold text-gray-400 uppercase block tracking-wider">Select Month</label>
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white font-medium focus:ring-2 focus:ring-brand/20 outline-none text-gray-700"
            />
          </div>
        )}

        <div className="flex-1 space-y-1">
          <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Revenue Source</label>
          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as any)}
            className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white font-medium focus:ring-2 focus:ring-brand/20 outline-none text-gray-700 cursor-pointer"
          >
            <option value="all">All Sources (POS + Marketplace)</option>
            <option value="pos">POS Only (In-Store)</option>
            <option value="marketplace">Marketplace Only (Online)</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Automated monthly email summary trigger */}
          <button
            onClick={() => setShowEmailPreview(true)}
            className="px-4 py-2 bg-brand/10 text-brand hover:bg-brand/15 border border-brand/20 rounded-lg text-xs font-bold flex items-center gap-1.5 transition shadow-sm"
            title="Dispatch simulated Monthly P&L to William's Email"
          >
            <Mail className="w-4 h-4 text-brand" /> Automated P&L Email
          </button>

          <button
            onClick={handleExportExcel}
            className="px-4 py-2 bg-green-50 text-green-700 hover:bg-green-100 border border-green-200 rounded-lg text-xs font-bold flex items-center gap-1.5 transition shadow-sm"
          >
            <FileSpreadsheet className="w-4 h-4 text-green-600" /> Export Excel
          </button>
          
          <button
            onClick={() => {
              handlePrintWithFallback((title, desc) => {
                setConfirmModal({
                  isOpen: true,
                  title: t(title),
                  description: t(desc),
                  onConfirm: () => {}
                });
              }, language);
            }}
            className="px-4 py-2 bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 rounded-lg text-xs font-bold flex items-center gap-1.5 transition shadow-sm"
          >
            <Printer className="w-4 h-4 text-blue-600" /> Print PDF
          </button>
        </div>
      </div>

      {/* Simplified Profit Calculation Breakdown Guide */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white rounded-2xl p-5 shadow-sm border border-slate-800 space-y-3 no-print">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold">
              <DollarSign className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-white">Simplified Profit Calculation Guide</h4>
              <p className="text-[11px] text-slate-400">Clear 4-step explanation of how business profit is measured</p>
            </div>
          </div>
          <span className="text-[10px] bg-emerald-500/20 text-emerald-300 px-2.5 py-1 rounded-full font-mono font-bold uppercase border border-emerald-500/30">
            Easy Understanding
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <div className="bg-slate-800/80 p-3 rounded-xl border border-slate-700/60">
            <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider block">1. Revenue (Sales)</span>
            <p className="text-slate-300 text-[11px] mt-1">Total cash collected from customer purchases in this period.</p>
          </div>
          <div className="bg-slate-800/80 p-3 rounded-xl border border-slate-700/60">
            <span className="text-[10px] font-bold text-amber-400 uppercase tracking-wider block">2. Cost of Goods (COGS)</span>
            <p className="text-slate-300 text-[11px] mt-1">Original purchase cost paid to suppliers for items sold.</p>
          </div>
          <div className="bg-slate-800/80 p-3 rounded-xl border border-slate-700/60">
            <span className="text-[10px] font-bold text-blue-400 uppercase tracking-wider block">3. Gross Profit</span>
            <p className="text-slate-300 text-[11px] mt-1"><strong>Revenue − COGS</strong> = Direct earnings on sold items before bills.</p>
          </div>
          <div className="bg-slate-800/80 p-3 rounded-xl border border-slate-700/60">
            <span className="text-[10px] font-bold text-purple-400 uppercase tracking-wider block">4. Final Net Profit</span>
            <p className="text-slate-300 text-[11px] mt-1"><strong>Gross Profit − Operating Expenses</strong> = Take-home net profit.</p>
          </div>
        </div>
      </div>

      {/* Core Revenue / Net cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-white p-5 rounded-2xl border border-gray-100 shadow-sm flex justify-between items-start">
          <div className="space-y-1">
            <span className="text-[10px] font-black text-gray-400 block tracking-widest uppercase">Gross Period Revenue</span>
            <span className="text-2xl font-black text-slate-800">{formatMoney(totalRevenue, currency, exchangeRate)}</span>
            <span className="text-[10px] text-emerald-600 font-bold bg-emerald-50 px-2.5 py-0.5 rounded-full inline-block mt-1">
              {sales.length} Orders Completed
            </span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-500">
            <TrendingUp className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-gray-100 shadow-sm flex justify-between items-start">
          <div className="space-y-1">
            <span className="text-[10px] font-black text-gray-400 block tracking-widest uppercase">Total Operating Costs</span>
            <span className="text-2xl font-black text-slate-800">{formatMoney(totalExpenses + totalCOGS, currency, exchangeRate)}</span>
            <span className="text-[10px] text-purple-600 font-bold bg-purple-50 px-2.5 py-0.5 rounded-full inline-block mt-1">
              COGS + Logged Expenses
            </span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-purple-50 flex items-center justify-center text-purple-500">
            <Briefcase className="w-5 h-5" />
          </div>
        </div>

        <div className={`p-5 rounded-2xl border shadow-sm flex justify-between items-start transition-colors ${
          netProfit >= 0 ? 'bg-emerald-50/50 border-emerald-200' : 'bg-red-50/50 border-red-200'
        }`}>
          <div className="space-y-1">
            <span className={`text-[10px] font-black block tracking-widest uppercase ${
              netProfit >= 0 ? 'text-emerald-800/80' : 'text-red-800/80'
            }`}>
              Net Margin Profit / Loss
            </span>
            <span className={`text-2xl font-black leading-none flex items-center gap-1.5 ${
              netProfit >= 0 ? 'text-emerald-700' : 'text-red-700'
            }`}>
              {netProfit >= 0 ? '+' : ''}{formatMoney(netProfit, currency, exchangeRate)}
              {netProfit >= 0 ? <ArrowUpRight className="w-5 h-5 text-emerald-600" /> : <ArrowDownRight className="w-5 h-5 text-red-600" />}
            </span>
            <span className={`text-[10px] block font-extrabold mt-1.5 ${
              netProfit >= 0 ? 'text-emerald-600' : 'text-red-600'
            }`}>
              Yield Yield Rate: {netMarginPercent.toFixed(1)}%
            </span>
          </div>
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${
            netProfit >= 0 ? 'bg-emerald-100 text-emerald-600' : 'bg-red-100 text-red-600'
          }`}>
            <DollarSign className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* NEW SECTION 1: AUTOMATIC PROFIT/LOSS CHART IN FINANCIAL REPORT */}
      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5 animate-fade-in no-print">
        <div className="border-b pb-4 mb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="font-bold text-gray-900 text-sm flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-brand" />
              Interactive Statement Graph
            </h3>
            <p className="text-[11px] text-gray-400 font-semibold mt-0.5">
              Live trendline comparing daily revenue flows for the chosen period scope.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-[10px] font-bold">
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full bg-green-500 block"></span>
              <span className="text-gray-600">Revenues (Green)</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full bg-orange-500 block"></span>
              <span className="text-gray-600">Expenses (Orange)</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full bg-red-500 block"></span>
              <span className="text-gray-600">Net Profits (Red)</span>
            </div>
          </div>
        </div>

        {/* Dynamic Vector SVG Renderer */}
        {renderSVGLineChart()}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Classical income spreadsheet layout */}
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-6 print-card">
          <div className="border-b pb-4 mb-4 flex items-center justify-between">
            <span className="font-bold text-gray-900 text-sm">Income Statement Summary</span>
            <span className="text-[10px] font-mono bg-gray-100 border px-2.5 py-1 rounded font-bold uppercase tracking-wider text-gray-500">
              Period: {periodType === 'day' ? selectedDate : selectedMonth}
            </span>
          </div>

          <div className="space-y-4 text-xs font-semibold">
            {/* 1. Revenues — Source Breakdown */}
            <div>
              <div className="text-gray-400 font-bold tracking-widest uppercase border-b pb-1 mb-2 text-[10px]">Revenues</div>
              {sourceFilter !== 'marketplace' && (
                <div className="flex justify-between py-1 text-gray-700">
                  <span>Gross Product Sales (POS)</span>
                  <span className="font-bold text-gray-900">{formatMoney(posRevenue, currency, exchangeRate)} <span className="text-[9px] text-gray-400">({posCount})</span></span>
                </div>
              )}
              {sourceFilter !== 'pos' && (
                <div className="flex justify-between py-1 text-gray-700">
                  <div>
                    <span>Gross Marketplace Sales (Online)</span>
                    <span className="block text-[9px] text-emerald-600 font-bold">✓ Bei Halisi ya Bidhaa (Shipping Zone excluded)</span>
                  </div>
                  <span className="font-bold text-indigo-700">{formatMoney(mpProductRevenue, currency, exchangeRate)} <span className="text-[9px] text-gray-400">({mpCount})</span></span>
                </div>
              )}
              <div className="flex justify-between py-1 font-bold border-t mt-1 text-gray-900 bg-gray-50 px-2 rounded">
                <span>Total Merchandise Sales Revenue</span>
                <span>{formatMoney(totalRevenue, currency, exchangeRate)}</span>
              </div>
            </div>

            {/* 2. Cost of Goods Sold */}
            <div>
              <div className="text-gray-400 font-bold tracking-widest uppercase border-b pb-1 mb-2 text-[10px]">Cost of Goods Sold (COGS)</div>
              <div className="flex justify-between py-1 text-gray-700">
                <span>Direct Product Inventory Cost</span>
                <span className="font-mono text-gray-900">({formatMoney(totalCOGS, currency, exchangeRate)})</span>
              </div>
              <div className="flex justify-between py-1 font-bold border-t mt-1 text-gray-900 bg-gray-50 px-2 rounded">
                <span>Total Cost of Goods Sold</span>
                <span>({formatMoney(totalCOGS, currency, exchangeRate)})</span>
              </div>
            </div>

            {/* 3. Gross Margin */}
            <div className="flex justify-between items-center py-2 border-y-2 border-double text-gray-900 text-sm bg-slate-50 px-3 rounded font-bold">
              <span>Gross Margin Profit</span>
              <div className="text-right">
                <span>{formatMoney(grossProfit, currency, exchangeRate)}</span>
                <span className="block text-[10px] text-gray-400 mt-0.5 font-bold">Gross Yield: {grossMarginPercent.toFixed(1)}%</span>
              </div>
            </div>

            {/* 4. Operating Expenses */}
            <div>
              <div className="text-gray-400 font-bold tracking-widest uppercase border-b pb-1 mb-2 text-[10px]">Operating Expenditures</div>
              {Object.keys(expensesByCategory).length > 0 ? (
                Object.entries(expensesByCategory).map(([cat, val]) => {
                  const isShippingZone = cat.includes('Shipping & Delivery');
                  return (
                    <div key={cat} className={`flex justify-between py-1 text-gray-700 ${isShippingZone ? 'bg-amber-50/80 px-2 py-1.5 rounded border border-amber-200 text-amber-900 font-bold' : ''}`}>
                      <span className="flex items-center gap-1.5">
                        {isShippingZone && <span>🚚</span>}
                        <span>{cat}{isShippingZone ? '' : ' expenditure'}</span>
                        {isShippingZone && <span className="text-[9px] bg-amber-200/80 text-amber-900 font-extrabold px-1.5 py-0.5 rounded uppercase">Zone Opex</span>}
                      </span>
                      <span className={`font-mono ${isShippingZone ? 'text-amber-900 font-black' : 'text-gray-900'}`}>({formatMoney(val, currency, exchangeRate)})</span>
                    </div>
                  );
                })
              ) : (
                <div className="text-gray-400 italic py-1 pl-1 font-medium">No dynamic expenses logged during this statement period.</div>
              )}
              <div className="flex justify-between py-1 font-bold border-t mt-1 text-gray-900 bg-gray-50 px-2 rounded">
                <span>Total Operating Expenditures</span>
                <span>({formatMoney(totalExpenses, currency, exchangeRate)})</span>
              </div>
            </div>

            {/* 5. Net Profit */}
            <div className={`flex justify-between items-center p-3.5 rounded-lg border text-sm font-black transition ${
              netProfit >= 0 ? 'bg-emerald-50 border-emerald-100 text-emerald-800' : 'bg-red-50 border-red-100 text-red-800'
            }`}>
              <span>NET STATEMENT SURPLUS (P&L)</span>
              <div className="text-right">
                <span className="text-base font-black">{netProfit >= 0 ? '+' : ''}{formatMoney(netProfit, currency, exchangeRate)}</span>
                <span className="block text-[10px] opacity-75 mt-0.5 font-bold">Net Margin Rate: {netMarginPercent.toFixed(1)}%</span>
              </div>
            </div>
          </div>
        </div>

        {/* Custom Visual Column comparison charts */}
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-6 flex flex-col justify-between print-hide">
          <div>
            <div className="border-b pb-4 mb-6">
              <span className="font-bold text-gray-900 text-sm">Visual Statement Breakdown</span>
              <p className="text-[11px] text-gray-400 font-semibold mt-1">Graphical comparison of period flow elements.</p>
            </div>

            <div className="space-y-6">
              {/* Gross Sales */}
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-semibold">
                  <span className="text-gray-700">Gross Sales Revenue</span>
                  <span className="font-bold text-gray-900">{formatMoney(totalRevenue, currency, exchangeRate)}</span>
                </div>
                <div className="w-full bg-gray-100 h-3.5 rounded-full overflow-hidden">
                  <div
                    className="bg-green-500 h-full rounded-full transition-all duration-500"
                    style={{ width: `${(totalRevenue / Math.max(totalRevenue, totalCOGS, totalExpenses, 1)) * 100}%` }}
                  ></div>
                </div>
              </div>

              {/* COGS */}
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-semibold">
                  <span className="text-gray-700">Cost of Goods Sold (COGS)</span>
                  <span className="font-bold text-gray-900">({formatMoney(totalCOGS, currency, exchangeRate)})</span>
                </div>
                <div className="w-full bg-gray-100 h-3.5 rounded-full overflow-hidden">
                  <div
                    className="bg-orange-500 h-full rounded-full transition-all duration-500"
                    style={{ width: `${(totalCOGS / Math.max(totalRevenue, totalCOGS, totalExpenses, 1)) * 100}%` }}
                  ></div>
                </div>
              </div>

              {/* Operating Expenses */}
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-semibold">
                  <span className="text-gray-700">Operating Expenses</span>
                  <span className="font-bold text-gray-900">({formatMoney(totalExpenses, currency, exchangeRate)})</span>
                </div>
                <div className="w-full bg-gray-100 h-3.5 rounded-full overflow-hidden">
                  <div
                    className="bg-amber-500 h-full rounded-full transition-all duration-500"
                    style={{ width: `${(totalExpenses / Math.max(totalRevenue, totalCOGS, totalExpenses, 1)) * 100}%` }}
                  ></div>
                </div>
              </div>

              {/* Net Profit */}
              <div className="space-y-1.5 pt-4 border-t">
                <div className="flex justify-between text-xs font-semibold">
                  <span className="font-bold text-gray-800">Net Profit Yield</span>
                  <span className={`font-black ${netProfit >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                    {netProfit >= 0 ? '+' : ''}{formatMoney(netProfit, currency, exchangeRate)}
                  </span>
                </div>
                <div className="w-full bg-gray-100 h-3.5 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${netProfit >= 0 ? 'bg-brand' : 'bg-red-500'}`}
                    style={{ width: `${(Math.abs(netProfit) / Math.max(totalRevenue, totalCOGS, totalExpenses, 1)) * 100}%` }}
                  ></div>
                </div>
              </div>
            </div>
          </div>

          <div className="bg-slate-50 border rounded-xl p-4 text-[11px] text-gray-500 mt-6 leading-relaxed font-semibold">
            Gross Margin measures how efficiently you buy goods from suppliers relative to sale prices. Operating Expenses measure rent, transport, and utilities. Net Margin represents the real survival liquidity of your commerce branches.
          </div>
        </div>
      </div>

      {/* Period Orders Drilldown */}
      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5 space-y-4 no-print">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
          <div>
            <h3 className="font-bold text-gray-900 text-sm">{t('Period Orders & Invoice Drilldown')}</h3>
            <p className="text-[11px] text-gray-500">{t('Inspect company-scoped billing details for orders completed in this period.')}</p>
          </div>
          <span className="text-[11px] font-bold bg-gray-100 text-gray-700 px-2.5 py-1 rounded-lg">
            {sales.length + mpOrders.length} {t('orders')}
          </span>
        </div>

        {(sales.length + mpOrders.length) === 0 ? (
          <div className="text-center py-6 text-xs text-gray-400 font-medium">{t('No records found')}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-gray-50 text-gray-500 uppercase text-[10px] font-bold border-b">
                <tr>
                  <th className="px-3 py-2">{t('Order')} #</th>
                  <th className="px-3 py-2">{t('Date')}</th>
                  <th className="px-3 py-2">{t('Type')}</th>
                  <th className="px-3 py-2">{t('Company')}</th>
                  <th className="px-3 py-2 text-right">{t('Total')}</th>
                  <th className="px-3 py-2 text-right">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {sourceFilter !== 'marketplace' && sales.slice(0, 20).map(so => {
                  const compInfo = resolveOrderCompanyDetails({ order: so, companyId: currentCompanyId, companies, branches, stores, settings });
                  const compReady = compInfo.isConfigured || compInfo.isDemo;
                  return (
                    <tr key={`pos-${so.id}`} className="hover:bg-gray-50">
                      <td className="px-3 py-2 font-mono font-bold text-gray-900">{so.soNumber}</td>
                      <td className="px-3 py-2 text-gray-600">{so.date}</td>
                      <td className="px-3 py-2"><span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 text-[10px] font-bold">POS</span></td>
                      <td className="px-3 py-2 font-semibold text-gray-800">
                        {compReady ? compInfo.name : <span className="text-amber-700">{t('Company details not setup')}</span>}
                      </td>
                      <td className="px-3 py-2 text-right font-bold text-gray-900">{formatMoney(so.total, currency, exchangeRate)}</td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => setDrilldownOrder({ source: 'pos', order: so })}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-[10px] font-bold cursor-pointer"
                        >
                          <Eye className="w-3 h-3" /> {t('View Details')}
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {sourceFilter !== 'pos' && mpOrdersCalculated.slice(0, 20).map(mo => {
                  const compInfo = resolveOrderCompanyDetails({ order: { companyId: mo.companyId }, companyId: mo.companyId, companies, branches, stores, settings });
                  const compReady = compInfo.isConfigured || compInfo.isDemo;
                  return (
                    <tr key={`mp-${mo.id}`} className="hover:bg-gray-50">
                      <td className="px-3 py-2 font-mono font-bold text-gray-900">{mo.orderNumber}</td>
                      <td className="px-3 py-2 text-gray-600">{new Date(mo.createdAt).toISOString().split('T')[0]}</td>
                      <td className="px-3 py-2"><span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-bold">Marketplace</span></td>
                      <td className="px-3 py-2 font-semibold text-gray-800">
                        {compReady ? compInfo.name : <span className="text-amber-700">{t('Company details not setup')}</span>}
                      </td>
                      <td className="px-3 py-2 text-right font-bold text-gray-900">{formatMoney(mo.productPriceOnly, currency, exchangeRate)}</td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => setDrilldownOrder({ source: 'marketplace', order: mo })}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[10px] font-bold cursor-pointer"
                        >
                          <Eye className="w-3 h-3" /> {t('View Details')}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* NEW MODAL 2: AUTOMATIC MONTHLY P&L EMAIL DISPATCH SYSTEM */}
      {showEmailPreview && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden border border-slate-700 animate-scale-in text-slate-100">
            {/* Header / Email client shell */}
            <div className="px-6 py-4 bg-slate-850 border-b border-slate-800 flex items-center justify-between">
              <span className="font-bold text-sm flex items-center gap-1.5 text-brand">
                <Mail className="w-4 h-4 text-red-500" />
                Automated ERP Email Dispatch Pipeline
              </span>
              <button 
                onClick={() => setShowEmailPreview(false)} 
                className="p-1 hover:bg-slate-800 rounded text-slate-400"
                disabled={emailSending}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Email addressing form */}
            <div className="p-4 bg-slate-950 border-b border-slate-800 space-y-2 text-xs">
              <div className="flex items-center gap-3">
                <span className="w-16 font-bold text-slate-500">Sender:</span>
                <span className="bg-slate-850 px-2.5 py-1 rounded border border-slate-800 font-mono text-slate-300">erp-dispatch-pipeline@tradecore.co.tz</span>
              </div>
              <div className="flex items-center gap-3">
                <span className="w-16 font-bold text-slate-500">Recipient:</span>
                <input 
                  type="email" 
                  value={targetEmail} 
                  onChange={(e) => setTargetEmail(e.target.value)}
                  className="bg-slate-850 px-2.5 py-1 rounded border border-slate-700 font-mono text-slate-200 outline-none focus:border-red-500 flex-1"
                  placeholder="Enter email address"
                  disabled={emailSending}
                />
              </div>
              <div className="flex items-center gap-3">
                <span className="w-16 font-bold text-slate-500">Subject:</span>
                <span className="font-semibold text-slate-300">Global TradeCore Automated Monthly P&L Financial Statement [{selectedMonth}]</span>
              </div>
              <div className="flex items-center gap-3">
                <span className="w-16 font-bold text-slate-500">Attachment:</span>
                <span className="bg-green-950/50 border border-green-800 text-green-400 px-2 py-0.5 rounded text-[10px] font-bold flex items-center gap-1 font-mono">
                  <FileSpreadsheet className="w-3 h-3" /> P_and_L_Statement_{selectedMonth}.xls (32 KB)
                </span>
              </div>
            </div>

            {/* Gorgeous HTML Email body render */}
            <div className="p-6 bg-slate-900 overflow-y-auto max-h-[350px] space-y-4">
              <div className="bg-white text-slate-800 rounded-xl p-6 shadow-sm border border-slate-200 space-y-4 font-sans text-xs">
                {/* Email Header */}
                <div className="border-b pb-4 flex justify-between items-center">
                  <div>
                    <h1 className="text-base font-black text-slate-900">Global TradeCore Ltd</h1>
                    <p className="text-[10px] text-slate-500 font-medium">Enterprise ERP Dispatch Core • Automated Reporting Service</p>
                  </div>
                  <div className="text-right">
                    <span className="text-[9px] bg-brand/15 text-brand font-bold px-2 py-0.5 rounded">CONFIDENTIAL REPORT</span>
                  </div>
                </div>

                <p className="font-semibold text-slate-700">Dear Stakeholder,</p>
                <p className="leading-relaxed text-slate-600">
                  Please find below the automatically generated commercial P&L and Operating Performance statement for period <strong className="text-slate-900">{selectedMonth}</strong>, compiled by Global TradeCore ERP Workspace.
                </p>

                {/* Simulated P&L mini table */}
                <div className="border border-slate-100 rounded-lg overflow-hidden my-3">
                  <table className="w-full text-left text-[11px] border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b font-bold text-slate-700">
                        <th className="px-3 py-2">Account Entry Class</th>
                        <th className="px-3 py-2 text-right">Debit (Costs)</th>
                        <th className="px-3 py-2 text-right">Credit (Revenue)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      <tr>
                        <td className="px-3 py-2 font-semibold">1. Merchandise Sales Revenue (Exact Product Prices)</td>
                        <td className="px-3 py-2"></td>
                        <td className="px-3 py-2 text-right text-green-600 font-bold">{formatMoney(totalRevenue, currency, exchangeRate)}</td>
                      </tr>
                      <tr>
                        <td className="px-3 py-2 font-semibold text-red-700">2. Direct Product Cost (COGS)</td>
                        <td className="px-3 py-2 text-right text-red-600">({formatMoney(totalCOGS, currency, exchangeRate)})</td>
                        <td className="px-3 py-2"></td>
                      </tr>
                      <tr className="bg-slate-50 font-bold">
                        <td className="px-3 py-2">3. Gross Period Margin</td>
                        <td className="px-3 py-2"></td>
                        <td className="px-3 py-2 text-right text-slate-900">{formatMoney(grossProfit, currency, exchangeRate)}</td>
                      </tr>
                      <tr>
                        <td className="px-3 py-2 font-semibold text-orange-700">4. Operating Expenditures (Incl. Shipping Zone Logistics)</td>
                        <td className="px-3 py-2 text-right text-orange-600">({formatMoney(totalExpenses, currency, exchangeRate)})</td>
                        <td className="px-3 py-2"></td>
                      </tr>
                      <tr className="bg-red-50/50 font-black text-xs text-red-800 border-t-2">
                        <td className="px-3 py-2.5">NET MARGIN SURPLUS (P&L)</td>
                        <td className="px-3 py-2.5"></td>
                        <td className="px-3 py-2.5 text-right font-mono">{formatMoney(netProfit, currency, exchangeRate)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div className="bg-slate-50 rounded-lg p-3 text-[10px] text-slate-500 leading-relaxed font-semibold">
                  This report has been compiled and synchronized under secure cryptographic standards. All figures correspond dynamically to active physical warehouse states.
                </div>

                <div className="border-t pt-4 text-center text-[9px] text-slate-400 font-bold">
                  {(activeReportCompanyDetails.isConfigured ? activeReportCompanyDetails.name : activeCompanyObj?.name) || 'TRADECORE ERP SYSTEM'}
                </div>
              </div>
            </div>

            {/* Simulated Email Controls */}
            <div className="px-6 py-4 bg-slate-950 border-t border-slate-800 flex items-center justify-between no-print">
              <div className="text-xs text-slate-400 font-semibold flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5 text-yellow-500" />
                This is a secure simulated transmission panel.
              </div>

              <div className="flex items-center gap-2">
                {emailSending ? (
                  <button className="bg-slate-800 text-slate-400 px-5 py-2.5 rounded-lg text-xs font-bold flex items-center gap-2" disabled>
                    <Loader className="w-4 h-4 animate-spin" /> Dispatching P&L ...
                  </button>
                ) : emailSent ? (
                  <button className="bg-green-600 text-white px-5 py-2.5 rounded-lg text-xs font-bold flex items-center gap-2" disabled>
                    <CheckCircle2 className="w-4 h-4" /> Dispatched Successfully!
                  </button>
                ) : (
                  <button
                    onClick={handleSimulateEmailDispatch}
                    className="bg-brand hover:bg-brand-hover text-white px-5 py-2.5 rounded-lg text-xs font-bold flex items-center gap-2 transition shadow-lg shadow-brand/10"
                  >
                    <Send className="w-4 h-4" /> Dispatch Monthly Report
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Order Drilldown View Details Modal */}
      {drilldownOrder && (() => {
        const isPos = drilldownOrder.source === 'pos';
        const ord = drilldownOrder.order;
        const contacts = resolveReceiptHierarchyContacts({
          order: isPos ? ord : { companyId: ord.companyId },
          companyId: isPos ? currentCompanyId : ord.companyId,
          companies,
          branches,
          stores,
          settings
        });
        const resolved = contacts.company;
        const ready = resolved.isConfigured || resolved.isDemo;
        const items = ord.items || [];
        return (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-xl overflow-hidden flex flex-col max-h-[90vh]">
              <div className="px-5 py-3.5 border-b flex items-center justify-between bg-gray-50">
                <span className="font-bold text-sm text-gray-900">
                  {t('Order Details')}: <span className="font-mono text-brand">{isPos ? ord.soNumber : ord.orderNumber}</span>
                </span>
                <button onClick={() => setDrilldownOrder(null)} className="p-1 rounded hover:bg-gray-200 text-gray-500">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-5 space-y-4 overflow-y-auto text-xs">
                <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex items-start gap-3">
                  {ready && resolved.logo ? (
                    <img src={resolved.logo} alt={resolved.name} className="w-11 h-11 object-contain rounded-lg border bg-white p-0.5 shrink-0" />
                  ) : (
                    <div className="w-11 h-11 rounded-lg bg-brand/10 border border-brand/20 flex items-center justify-center text-brand font-black shrink-0">
                      <Building2 className="w-5 h-5" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-black uppercase tracking-wider text-gray-400">{t('Seller Company Details')}</div>
                    {ready ? (
                      <>
                        <div className="font-bold text-gray-900 text-sm">{resolved.name}</div>
                        <div className="text-gray-600 mt-0.5 space-y-0.5">
                          {resolved.address && <div>{resolved.address}</div>}
                          {resolved.phone && <div>{t('Company Tel')}: {resolved.phone}</div>}
                          {contacts.branchName && (
                            <div>{t('Branch')}: {contacts.branchName}{contacts.branchPhone ? ` • ${contacts.branchPhone}` : ''}</div>
                          )}
                          {contacts.storeName && (
                            <div>{t('Store')}: {contacts.storeName}{contacts.storePhone ? ` • ${contacts.storePhone}` : ''}</div>
                          )}
                          {resolved.email && <div>{t('Email')}: {resolved.email}</div>}
                          {resolved.tinNumber && <div className="font-mono font-bold text-gray-800">{t('TIN')}: {resolved.tinNumber}</div>}
                        </div>
                      </>
                    ) : (
                      <div className="font-bold text-amber-700 mt-0.5">{t('Company details not setup')}</div>
                    )}
                  </div>
                </div>

                <div className="border rounded-lg overflow-hidden">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-gray-50 text-gray-500 uppercase text-[10px] font-bold border-b">
                      <tr>
                        <th className="px-3 py-2">{t('Product')}</th>
                        <th className="px-3 py-2 text-center">{t('Qty')}</th>
                        <th className="px-3 py-2 text-right">{t('Total')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {items.map((it: any, idx: number) => {
                        const qty = it.qty ?? it.quantity ?? 1;
                        const prodName = isPos
                          ? (stockItems.find(p => sameId(p.id, it.productId))?.name || `Item #${it.productId}`)
                          : (it.productName || 'Item');
                        const rowTotal = isPos ? (it.price * qty) : (it.subtotal ?? (it.price || 0) * qty);
                        return (
                          <tr key={idx}>
                            <td className="px-3 py-2 font-semibold text-gray-800">{prodName}</td>
                            <td className="px-3 py-2 text-center font-mono">{qty}</td>
                            <td className="px-3 py-2 text-right font-bold text-gray-900">{formatMoney(rowTotal, currency, exchangeRate)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
      
      {/* Confirm modal for print warning */}
      <ConfirmActionModal
        isOpen={confirmModal.isOpen}
        onClose={() => setConfirmModal(prev => ({ ...prev, isOpen: false }))}
        onConfirm={confirmModal.onConfirm}
        title={confirmModal.title}
        description={confirmModal.description}
        confirmText={t('Got it')}
        cancelText={t('Close')}
      />
    </div>
  );
}
