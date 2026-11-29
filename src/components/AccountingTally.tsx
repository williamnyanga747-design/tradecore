import React, { useState, useMemo } from 'react';
import { 
  BookOpen, 
  Plus, 
  Search, 
  Filter, 
  Scale, 
  Calendar, 
  CheckCircle2, 
  AlertCircle, 
  Printer, 
  Download, 
  ArrowRight, 
  Trash2, 
  X, 
  FileText, 
  ChevronRight, 
  Building2,
  TrendingUp,
  Receipt,
  Wallet,
  Pencil,
  Shield,
  ShieldCheck,
  Lock,
  Unlock,
  AlertTriangle,
  BarChart3,
  ArrowUpRight,
  ArrowDownLeft
} from 'lucide-react';
import { 
  AccountingAccount, 
  JournalVoucher, 
  JournalVoucherEntry, 
  AccountType, 
  AccountCategory, 
  VoucherType,
  Company,
  Settings
} from '../types';
import { toast } from '../utils/toast';
import { isDateInLockedFiscalPeriod } from '../utils/operationsHelper';
import { round2 } from '../utils/receivablesHelper';
import { sameId } from '../utils/idUtils';
import { dispatchPushEventToServer } from '../utils/webPushClient';

interface AccountingTallyProps {
  currentCompanyId: string;
  companies: Company[];
  stores?: any[];
  accounts: AccountingAccount[];
  vouchers: JournalVoucher[];
  onSaveAccounts: (accounts: AccountingAccount[]) => void;
  onSaveVouchers: (vouchers: JournalVoucher[]) => void;
  salesOrders?: any[];
  purchaseOrders?: any[];
  expenses?: any[];
  stockItems?: any[];
  customers?: any[];
  suppliers?: any[];
  orderPayments?: any[];
  supplierPayments?: any[];
  salesReturns?: any[];
  stocktakes?: any[];
  settings?: Settings;
  onUpdateSettings?: (next: Settings) => void;
  onSelectCompany?: (companyId: string) => void;
  activeCurrency?: string;
  activeExchangeRate?: number;
  currentUser?: any;
}

type TabMode = 'trial_balance' | 'balance_sheet' | 'vouchers' | 'ledger' | 'chart_of_accounts';

export const AccountingTally: React.FC<AccountingTallyProps> = ({
  currentCompanyId,
  companies,
  stores = [],
  accounts: propAccounts = [],
  vouchers: propVouchers = [],
  onSaveAccounts,
  onSaveVouchers,
  salesOrders = [],
  purchaseOrders = [],
  expenses = [],
  stockItems = [],
  customers = [],
  suppliers = [],
  orderPayments = [],
  supplierPayments = [],
  salesReturns = [],
  stocktakes = [],
  settings,
  onUpdateSettings,
  onSelectCompany,
  activeCurrency = 'TZS',
  activeExchangeRate = 1,
  currentUser
}) => {
  const [activeTab, setActiveTab] = useState<TabMode>('trial_balance');
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [voucherFilterType, setVoucherFilterType] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [dateFilter, setDateFilter] = useState<string>('');
  const [syncStatus, setSyncStatus] = useState<string>('');

  // Active company state — synchronized with currentCompanyId prop
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>(String(currentCompanyId || '1'));

  React.useEffect(() => {
    if (currentCompanyId) {
      setSelectedCompanyId(String(currentCompanyId));
    }
  }, [currentCompanyId]);

  // Active company resolution
  const currentCompany = useMemo(() => {
    return companies.find(c => String(c.id) === String(selectedCompanyId)) || companies[0] || {
      id: selectedCompanyId,
      name: 'Active Enterprise Company'
    };
  }, [companies, selectedCompanyId]);

  // Strict company entity matcher: matches direct companyId or indirectly via storeId -> companyId
  const isCompanyMatch = React.useCallback((entity: any) => {
    if (!entity) return false;
    const cid = entity.companyId ?? entity.company_id;
    if (cid != null && String(cid).trim() !== '') {
      return String(cid) === String(selectedCompanyId);
    }
    if (entity.storeId != null && Array.isArray(stores)) {
      const s = stores.find(st => String(st.id) === String(entity.storeId));
      if (s && s.companyId != null) {
        return String(s.companyId) === String(selectedCompanyId);
      }
    }
    return String(selectedCompanyId) === '1' || companies.length <= 1;
  }, [selectedCompanyId, stores, companies.length]);

  // --- DYNAMIC METRICS & SYSTEM DATA COMPUTED FOR THIS SPECIFIC COMPANY ---
  // 1. Inventory / Stock valuation for active company
  const companyProducts = useMemo(() => {
    if (!Array.isArray(stockItems)) return [];
    return stockItems.filter(p => !p.isDeleted && isCompanyMatch(p));
  }, [stockItems, isCompanyMatch]);

  const companyInventoryValuation = useMemo(() => {
    return companyProducts.reduce((sum, p) => {
      let qty = 0;
      if (p.stock && typeof p.stock === 'object') {
        qty = Object.values(p.stock).reduce((a: number, b: any) => a + (Number(b) || 0), 0) as number;
      } else if (typeof p.stock_qty === 'number') {
        qty = p.stock_qty;
      }
      const conv = p.subUnitConversion || 1;
      const mainQty = p.useSubUnitPricing ? qty / conv : qty;
      return sum + mainQty * (Number(p.purchasePrice) || 0);
    }, 0);
  }, [companyProducts]);

  // 2. Sales Orders for active company
  const companySales = useMemo(() => {
    if (!Array.isArray(salesOrders)) return [];
    return salesOrders.filter(so => !so.isDeleted && so.status !== 'Voided' && isCompanyMatch(so));
  }, [salesOrders, isCompanyMatch]);

  const totalRetailSales = useMemo(() => {
    return companySales
      .filter(so => so.orderType !== 'Wholesale' && so.priceType !== 'Wholesale')
      .reduce((sum, so) => sum + (Number(so.total) || 0), 0);
  }, [companySales]);

  const totalWholesaleSales = useMemo(() => {
    return companySales
      .filter(so => so.orderType === 'Wholesale' || so.priceType === 'Wholesale')
      .reduce((sum, so) => sum + (Number(so.total) || 0), 0);
  }, [companySales]);

  const totalCOGS = useMemo(() => {
    return companySales.reduce((sum, so) => {
      if (Array.isArray(so.items) && so.items.length > 0) {
        return sum + so.items.reduce((s: number, item: any) => {
          const qty = Number(item.qty || item.quantity) || 0;
          const cost = Number(item.cost || item.costPrice || item.purchasePrice || (item.price * 0.7)) || 0;
          return s + (qty * cost);
        }, 0);
      }
      return sum + (Number(so.total) || 0) * 0.7;
    }, 0);
  }, [companySales]);

  // 3. Accounts Receivable (Debtors from credit & partially paid sales)
  const totalReceivables = useMemo(() => {
    return companySales.reduce((sum, so) => {
      const status = String(so.paymentStatus || so.status || '');
      const isRec = status === 'Credit' || status === 'Partial' || status === 'Partially Paid';
      const total = Number(so.total) || 0;
      const paid = Number(so.amountPaid ?? so.paidAmount) || 0;
      const bal = typeof so.balanceDue === 'number'
        ? so.balanceDue
        : (typeof so.dueAmount === 'number' ? so.dueAmount : (isRec ? Math.max(0, total - paid) : 0));
      return sum + (bal > 0.005 ? bal : 0);
    }, 0);
  }, [companySales]);

  // 4. Purchase Orders & Accounts Payable for active company
  const companyPurchases = useMemo(() => {
    if (!Array.isArray(purchaseOrders)) return [];
    return purchaseOrders.filter(po => !po.isDeleted && po.status !== 'Cancelled' && isCompanyMatch(po));
  }, [purchaseOrders, isCompanyMatch]);

  const totalPayables = useMemo(() => {
    return companyPurchases.reduce((sum, po) => {
      const pStatus = String(po.paymentStatus || '');
      const pTerms = String(po.paymentTerms || '');
      const isPayable =
        po.status === 'Pending' ||
        pStatus === 'Credit' ||
        pStatus === 'Pending' ||
        pStatus === 'Partial' ||
        pStatus === 'Partially Paid' ||
        pTerms === 'Credit / On Account' ||
        pTerms === 'Partial Deposit';
      const total = Number(po.total) || 0;
      const paid = Number(po.amountPaid ?? po.paidAmount) || 0;
      const bal = typeof po.balanceDue === 'number'
        ? po.balanceDue
        : (typeof po.dueAmount === 'number' ? po.dueAmount : (isPayable ? Math.max(0, total - paid) : 0));
      return sum + (bal > 0.005 ? bal : 0);
    }, 0);
  }, [companyPurchases]);

  // 5. Operating Expenses for active company
  const companyExpensesList = useMemo(() => {
    if (!Array.isArray(expenses)) return [];
    return expenses.filter(e => !e.isDeleted && isCompanyMatch(e));
  }, [expenses, isCompanyMatch]);

  const expenseRent = useMemo(() => {
    return companyExpensesList
      .filter(e => /rent|kodi|lease/i.test(e.category || ''))
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  }, [companyExpensesList]);

  const expenseSalaries = useMemo(() => {
    return companyExpensesList
      .filter(e => /salar|mshahara|wage|staff/i.test(e.category || ''))
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  }, [companyExpensesList]);

  const expenseUtilities = useMemo(() => {
    return companyExpensesList
      .filter(e => /utilit|umeme|maji|electric|water|luku/i.test(e.category || ''))
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  }, [companyExpensesList]);

  const expensePackagingLogistics = useMemo(() => {
    return companyExpensesList
      .filter(e => /pack|logist|delivery|fuel|transport/i.test(e.category || ''))
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  }, [companyExpensesList]);

  // 6. TRA VAT collected for active company
  const totalVatPayable = useMemo(() => {
    return companySales.reduce((sum, so) => sum + (Number(so.taxAmount || so.vatAmount) || 0), 0);
  }, [companySales]);

  // Role checks for accounting module
  const isBranchAdmin = useMemo(() => {
    if (!currentUser) return false;
    const r = String(currentUser.role || '').toLowerCase().trim();
    return r === 'branch administrator' || r === 'branch admin';
  }, [currentUser]);

  // Company Administrator role authorization check
  const isCompanyAdmin = useMemo(() => {
    if (!currentUser) return false;
    const r = String(currentUser.role || '').toLowerCase().trim();
    const isRoot = currentUser.isRoot === true || currentUser.username === 'root_mandate' || currentUser.username === 'superadmin';
    const isSuper = isRoot || r === 'super admin' || r === 'superadmin' || r === 'super_admin';
    if (isSuper) return true;
    const isAdmin = r === 'admin' || r === 'company admin' || r === 'company administrator' || r === 'administrator' || r === 'branch administrator' || r === 'branch admin' || r === 'manager' || r === 'user admin' || r === 'user_admin' || r === 'useradmin';
    if (isAdmin) {
      const userCid = currentUser.companyId ?? currentUser.company_id;
      if (!userCid || String(userCid) === 'all') return true;
      return String(userCid) === String(selectedCompanyId);
    }
    return false;
  }, [currentUser, selectedCompanyId]);

  // Chart of Accounts CRUD is strictly restricted: Branch Administrators CANNOT perform CRUD on it!
  const canManageCOA = useMemo(() => {
    if (!currentUser) return false;
    if (isBranchAdmin) return false; // Strictly restricted from COA CRUD
    return isCompanyAdmin;
  }, [currentUser, isBranchAdmin, isCompanyAdmin]);

  // Modals & CRUD state
  const [showVoucherModal, setShowVoucherModal] = useState<boolean>(false);
  const [showAccountModal, setShowAccountModal] = useState<boolean>(false);
  const [selectedVoucherDetail, setSelectedVoucherDetail] = useState<JournalVoucher | null>(null);

  // Edit / Delete states
  const [editingAccount, setEditingAccount] = useState<AccountingAccount | null>(null);
  const [accountToDelete, setAccountToDelete] = useState<AccountingAccount | null>(null);
  const [accountDeleteWarning, setAccountDeleteWarning] = useState<string | null>(null);

  const [editingVoucher, setEditingVoucher] = useState<JournalVoucher | null>(null);
  const [voucherToDelete, setVoucherToDelete] = useState<JournalVoucher | null>(null);

  // Fiscal Period Lock controls
  const [periodMonthInput, setPeriodMonthInput] = useState<string>(new Date().toISOString().slice(0, 7));
  const lockedFiscalMonths = useMemo(() => {
    return settings?.lockedFiscalPeriods?.[String(selectedCompanyId)] || [];
  }, [settings, selectedCompanyId]);

  const handleToggleFiscalPeriodLock = (monthKey: string) => {
    if (!canManageCOA) {
      toast.error('Only Company Administrators can lock or unlock fiscal periods.');
      return;
    }
    if (!/^\d{4}-\d{2}$/.test(monthKey)) {
      toast.error('Select a valid fiscal month (YYYY-MM).');
      return;
    }
    if (!onUpdateSettings || !settings) {
      toast.error('Settings persistence is unavailable in this view.');
      return;
    }
    const currentList = settings.lockedFiscalPeriods?.[String(selectedCompanyId)] || [];
    const exists = currentList.includes(monthKey);
    const nextList = exists
      ? currentList.filter(m => m !== monthKey)
      : [...currentList, monthKey].sort();
    onUpdateSettings({
      ...settings,
      lockedFiscalPeriods: {
        ...(settings.lockedFiscalPeriods || {}),
        [String(selectedCompanyId)]: nextList
      }
    });
    if (!exists) {
      let actorId: string | number | null = null;
      try {
        const stored = localStorage.getItem('tradecore_user');
        if (stored) actorId = JSON.parse(stored)?.id ?? null;
      } catch {}
      void dispatchPushEventToServer({
        type: 'fiscal_period_locked',
        title: `Fiscal Period Locked: ${monthKey}`,
        body: `${currentCompany.name} fiscal period ${monthKey} has been locked by administration.`,
        companyId: selectedCompanyId,
        companyName: currentCompany.name,
        actorUserId: actorId,
        relatedId: monthKey,
        relatedPage: 'accounting',
      });
    }
    toast.success(
      exists
        ? `Unlocked fiscal period ${monthKey} for ${currentCompany.name}.`
        : `Locked fiscal period ${monthKey} for ${currentCompany.name}.`
    );
  };

  // Pre-seed standard accounts tailored specifically to this active company with double-entry balanced initial state
  const defaultAccounts: AccountingAccount[] = useMemo(() => {
    const initialCash = 1000000;
    const initialBank = 2000000;
    const initialEquip = 1000000;
    const initialEquity = initialCash + initialBank + initialEquip; // 4,000,000

    return [
      { id: `acc_1010_${selectedCompanyId}`, companyId: String(selectedCompanyId), code: '1010', name: 'Cash in Hand', type: 'Asset', category: 'Current Assets', openingBalance: initialCash, currentBalance: initialCash, createdAt: new Date().toISOString() },
      { id: `acc_1020_${selectedCompanyId}`, companyId: String(selectedCompanyId), code: '1020', name: 'Bank & Mobile Money (CRDB / NMB / M-Pesa)', type: 'Asset', category: 'Current Assets', openingBalance: initialBank, currentBalance: initialBank, createdAt: new Date().toISOString() },
      { id: `acc_1030_${selectedCompanyId}`, companyId: String(selectedCompanyId), code: '1030', name: 'Accounts Receivable (Debtors)', type: 'Asset', category: 'Current Assets', openingBalance: 0, currentBalance: 0, createdAt: new Date().toISOString() },
      { id: `acc_1040_${selectedCompanyId}`, companyId: String(selectedCompanyId), code: '1040', name: 'Inventory / Stock Asset', type: 'Asset', category: 'Current Assets', openingBalance: 0, currentBalance: 0, createdAt: new Date().toISOString() },
      { id: `acc_1050_${selectedCompanyId}`, companyId: String(selectedCompanyId), code: '1050', name: 'Store Furniture & Equipment', type: 'Asset', category: 'Fixed Assets', openingBalance: initialEquip, currentBalance: initialEquip, createdAt: new Date().toISOString() },
      { id: `acc_2010_${selectedCompanyId}`, companyId: String(selectedCompanyId), code: '2010', name: 'Accounts Payable (Creditors / Suppliers)', type: 'Liability', category: 'Current Liabilities', openingBalance: 0, currentBalance: 0, createdAt: new Date().toISOString() },
      { id: `acc_2020_${selectedCompanyId}`, companyId: String(selectedCompanyId), code: '2020', name: 'TRA VAT Payable (18%)', type: 'Liability', category: 'Current Liabilities', openingBalance: 0, currentBalance: 0, createdAt: new Date().toISOString() },
      { id: `acc_3010_${selectedCompanyId}`, companyId: String(selectedCompanyId), code: '3010', name: "Owner's Equity & Initial Capital", type: 'Equity', category: 'Equity', openingBalance: initialEquity, currentBalance: initialEquity, createdAt: new Date().toISOString() },
      { id: `acc_4010_${selectedCompanyId}`, companyId: String(selectedCompanyId), code: '4010', name: 'Sales Revenue - Retail', type: 'Income', category: 'Direct Incomes', openingBalance: 0, currentBalance: 0, createdAt: new Date().toISOString() },
      { id: `acc_4020_${selectedCompanyId}`, companyId: String(selectedCompanyId), code: '4020', name: 'Sales Revenue - Wholesale', type: 'Income', category: 'Direct Incomes', openingBalance: 0, currentBalance: 0, createdAt: new Date().toISOString() },
      { id: `acc_5010_${selectedCompanyId}`, companyId: String(selectedCompanyId), code: '5010', name: 'Cost of Goods Sold (COGS)', type: 'Expense', category: 'Direct Expenses', openingBalance: 0, currentBalance: 0, createdAt: new Date().toISOString() },
      { id: `acc_5020_${selectedCompanyId}`, companyId: String(selectedCompanyId), code: '5020', name: 'Store Rent Expense', type: 'Expense', category: 'Indirect Expenses', openingBalance: 0, currentBalance: 0, createdAt: new Date().toISOString() },
      { id: `acc_5030_${selectedCompanyId}`, companyId: String(selectedCompanyId), code: '5030', name: 'Staff Salaries & Wages', type: 'Expense', category: 'Indirect Expenses', openingBalance: 0, currentBalance: 0, createdAt: new Date().toISOString() },
      { id: `acc_5040_${selectedCompanyId}`, companyId: String(selectedCompanyId), code: '5040', name: 'Electricity & Water Utilities', type: 'Expense', category: 'Indirect Expenses', openingBalance: 0, currentBalance: 0, createdAt: new Date().toISOString() },
      { id: `acc_5050_${selectedCompanyId}`, companyId: String(selectedCompanyId), code: '5050', name: 'Packaging & Delivery Logistics', type: 'Expense', category: 'Direct Expenses', openingBalance: 0, currentBalance: 0, createdAt: new Date().toISOString() },
      { id: `acc_5060_${selectedCompanyId}`, companyId: String(selectedCompanyId), code: '5060', name: 'General & Administrative Expenses', type: 'Expense', category: 'Indirect Expenses', openingBalance: 0, currentBalance: 0, createdAt: new Date().toISOString() }
    ];
  }, [selectedCompanyId]);

  // Scoped accounts strictly matching active company, guaranteeing all standard accounts exist
  const accounts = useMemo(() => {
    const list = propAccounts.filter(a => String(a.companyId) === String(selectedCompanyId));
    if (list.length === 0) {
      return defaultAccounts;
    }
    const existingCodes = new Set(list.map(a => a.code));
    const missingDefaults = defaultAccounts.filter(d => !existingCodes.has(d.code));
    return [...list, ...missingDefaults];
  }, [propAccounts, selectedCompanyId, defaultAccounts]);

  // --- AUTOMATED REAL-TIME DOUBLE-ENTRY JOURNAL VOUCHERS GENERATION ---
  // Transforms ALL live sales, purchases, and expenses conducted in the system for this company into Tally vouchers
  const systemGeneratedVouchers = useMemo(() => {
    const list: JournalVoucher[] = [];
    const dateToday = new Date().toISOString().split('T')[0];

    const cashAcc = accounts.find(a => a.code === '1010') || accounts[0];
    const bankAcc = accounts.find(a => a.code === '1020') || accounts[1] || accounts[0];
    const debtorAcc = accounts.find(a => a.code === '1030') || accounts[0];
    const stockAcc = accounts.find(a => a.code === '1040') || accounts[0];
    const payableAcc = accounts.find(a => a.code === '2010') || accounts[1] || accounts[0];
    const retailSalesAcc = accounts.find(a => a.code === '4010') || accounts[2] || accounts[0];
    const wholesaleSalesAcc = accounts.find(a => a.code === '4020') || accounts[2] || accounts[0];
    const rentAcc = accounts.find(a => a.code === '5020') || accounts[3] || accounts[0];
    const salaryAcc = accounts.find(a => a.code === '5030') || accounts[3] || accounts[0];
    const utilityAcc = accounts.find(a => a.code === '5040') || accounts[3] || accounts[0];
    const packagingAcc = accounts.find(a => a.code === '5050') || accounts[3] || accounts[0];
    const generalExpAcc = accounts.find(a => a.code === '5060') || packagingAcc || accounts[3] || accounts[0];

    // Company-scoped repayments, supplier payments, sales returns & approved stocktakes
    const compOrderRepayments = (Array.isArray(orderPayments) ? orderPayments : []).filter(
      p => p && p.paymentType === 'repayment' && isCompanyMatch(p)
    );
    const compSupplierPayments = (Array.isArray(supplierPayments) ? supplierPayments : []).filter(
      p => p && !p.isDeleted && isCompanyMatch(p)
    );
    const compSalesReturns = (Array.isArray(salesReturns) ? salesReturns : []).filter(
      r => r && !r.isDeleted && isCompanyMatch(r)
    );
    const compApprovedStocktakes = (Array.isArray(stocktakes) ? stocktakes : []).filter(
      st => st && st.status === 'Approved' && isCompanyMatch(st)
    );

    // 1. Live Sales Orders -> Sales Vouchers (SV)
    companySales.forEach((so, idx) => {
      const total = round2(Number(so.total) || 0);
      if (total <= 0) return;

      const cust = customers.find(c => String(c.id) === String(so.customerId));
      const customerName = cust?.name || so.customerName || 'Walk-in Customer';
      const isWholesale = so.priceType === 'Wholesale' || so.orderType === 'Wholesale';
      const salesAccount = isWholesale ? wholesaleSalesAcc : retailSalesAcc;
      const soNum = so.soNumber || `SO-${so.id}`;
      const vNo = `SV-${soNum}`;

      const repaidLaterForOrder = round2(
        compOrderRepayments
          .filter(p => sameId(p.orderId, so.id))
          .reduce((s, p) => s + (Number(p.amount) || 0), 0)
      );
      const currentPaid = typeof so.amountPaid === 'number'
        ? so.amountPaid
        : (so.paymentStatus === 'Paid'
            ? total
            : (so.paymentStatus === 'Credit'
                ? 0
                : (Number(so.paidAmount) || 0)));
      const initialPaidTotal = round2(Math.max(0, Math.min(total, currentPaid - repaidLaterForOrder)));
      const initialUnpaid = round2(Math.max(0, total - initialPaidTotal));

      const entries: JournalVoucherEntry[] = [];

      if (so.paymentMethod === 'Split' && so.paymentSplit) {
        const cashAmt = round2(Number(so.paymentSplit.cash) || 0);
        const bankAmt = round2((Number(so.paymentSplit.bank) || 0) + (Number(so.paymentSplit.mobile) || 0) + (Number(so.paymentSplit.mpesa) || 0) + (Number(so.paymentSplit.card) || 0));
        const creditAmt = round2(Math.max(0, total - (cashAmt + bankAmt)));

        if (cashAmt > 0) {
          entries.push({
            id: `ent_dr_cash_${so.id}_${idx}`,
            accountId: cashAcc.id,
            accountName: cashAcc.name,
            type: 'Debit',
            amount: cashAmt,
            notes: `[${cashAcc.code}] Cash receipt on Order #${soNum}`
          });
        }
        if (bankAmt > 0) {
          entries.push({
            id: `ent_dr_bank_${so.id}_${idx}`,
            accountId: bankAcc.id,
            accountName: bankAcc.name,
            type: 'Debit',
            amount: bankAmt,
            notes: `[${bankAcc.code}] Bank / Mobile / Card transfer on Order #${soNum}`
          });
        }
        if (creditAmt > 0) {
          entries.push({
            id: `ent_dr_ar_${so.id}_${idx}`,
            accountId: debtorAcc.id,
            accountName: debtorAcc.name,
            type: 'Debit',
            amount: creditAmt,
            notes: `[${debtorAcc.code}] Credit portion receivable from ${customerName}`
          });
        }
      } else if (initialUnpaid > 0.005) {
        const isBank = so.paymentMethod === 'Bank' || so.paymentMethod === 'Mobile Money' || so.paymentMethod === 'M-Pesa' || so.paymentMethod === 'Card';
        const targetSettlementAcc = isBank ? bankAcc : cashAcc;
        if (initialPaidTotal > 0.005) {
          entries.push({
            id: `ent_dr_part_${so.id}_${idx}`,
            accountId: targetSettlementAcc.id,
            accountName: targetSettlementAcc.name,
            type: 'Debit',
            amount: initialPaidTotal,
            notes: `[${targetSettlementAcc.code}] Initial payment collected on Order #${soNum}`
          });
        }
        entries.push({
          id: `ent_dr_ar_${so.id}_${idx}`,
          accountId: debtorAcc.id,
          accountName: debtorAcc.name,
          type: 'Debit',
          amount: initialUnpaid,
          notes: `[${debtorAcc.code}] Receivable balance from ${customerName}`
        });
      } else {
        const isBank = so.paymentMethod === 'Bank' || so.paymentMethod === 'Mobile Money' || so.paymentMethod === 'M-Pesa' || so.paymentMethod === 'Card';
        const targetSettlementAcc = isBank ? bankAcc : cashAcc;
        entries.push({
          id: `ent_dr_full_${so.id}_${idx}`,
          accountId: targetSettlementAcc.id,
          accountName: targetSettlementAcc.name,
          type: 'Debit',
          amount: total,
          notes: `[${targetSettlementAcc.code}] Sales receipt (${so.paymentMethod || 'Cash'}) from ${customerName}`
        });
      }

      entries.push({
        id: `ent_cr_sales_${so.id}_${idx}`,
        accountId: salesAccount.id,
        accountName: salesAccount.name,
        type: 'Credit',
        amount: total,
        notes: `[${salesAccount.code}] Revenue recognized on Order #${soNum} - ${customerName}`
      });

      const totalDr = round2(entries.filter(e => e.type === 'Debit').reduce((s, e) => s + e.amount, 0));
      const totalCr = round2(entries.filter(e => e.type === 'Credit').reduce((s, e) => s + e.amount, 0));

      list.push({
        id: `sys_v_so_${so.id}`,
        companyId: String(selectedCompanyId),
        voucherNo: vNo,
        date: so.date || dateToday,
        type: 'Sales',
        narration: `Sales Order #${soNum} - ${customerName} (${so.paymentMethod || 'Cash'}, ${so.paymentStatus || 'Paid'})`,
        entries,
        totalDebit: totalDr,
        totalCredit: totalCr,
        createdBy: 'Sales Terminal System',
        createdAt: so.date || new Date().toISOString()
      });
    });

    // 1b. Customer Debt Repayments -> Receipt Vouchers (RV)
    compOrderRepayments.forEach((pay, idx) => {
      const amt = round2(Number(pay.amount) || 0);
      if (amt <= 0) return;
      const isBank = pay.method === 'Bank' || pay.method === 'Mobile Money' || pay.method === 'M-Pesa' || pay.method === 'Card';
      const targetAcc = isBank ? bankAcc : cashAcc;
      const vNo = `RV-${pay.receiptNumber || pay.id}`;
      const custName = customers.find(c => sameId(c.id, pay.customerId))?.name || 'Customer';

      list.push({
        id: `sys_v_repay_${pay.id}_${idx}`,
        companyId: String(selectedCompanyId),
        voucherNo: vNo,
        date: pay.paymentDate || String(pay.createdAt || '').slice(0, 10) || dateToday,
        type: 'Receipt',
        narration: `Debt Repayment (${pay.method}) from ${custName} · Order #${pay.soNumber || pay.orderId}${pay.reference ? ` · Ref: ${pay.reference}` : ''}`,
        entries: [
          {
            id: `ent_dr_repay_${pay.id}`,
            accountId: targetAcc.id,
            accountName: targetAcc.name,
            type: 'Debit',
            amount: amt,
            notes: `[${targetAcc.code}] Debt repayment received (${pay.method})`
          },
          {
            id: `ent_cr_repay_${pay.id}`,
            accountId: debtorAcc.id,
            accountName: debtorAcc.name,
            type: 'Credit',
            amount: amt,
            notes: `[${debtorAcc.code}] Settled AR for ${custName}`
          }
        ],
        totalDebit: amt,
        totalCredit: amt,
        createdBy: pay.receivedBy || 'Accounts Receivable',
        createdAt: pay.createdAt || new Date().toISOString()
      });
    });

    // 2. Live Purchase Orders -> Purchase Vouchers (PV)
    companyPurchases.forEach((po, idx) => {
      const total = round2(Number(po.total) || 0);
      if (total <= 0) return;

      const supp = suppliers.find(s => String(s.id) === String(po.supplierId));
      const supplierName = supp?.name || po.supplierName || 'Trade Supplier';
      const poNum = po.poNumber || `PO-${po.id}`;
      const vNo = `PV-${poNum}`;

      const repaidLaterForPo = round2(
        compSupplierPayments
          .filter(sp => sameId(sp.poId, po.id))
          .reduce((s, sp) => s + (Number(sp.amount) || 0), 0)
      );
      const isCreditTerms = po.paymentTerms === 'Credit / On Account' || po.paymentStatus === 'Credit' || po.paymentStatus === 'Pending' || po.status === 'Pending';
      const currentPoPaid = typeof po.amountPaid === 'number'
        ? po.amountPaid
        : (po.paymentStatus === 'Paid' && po.status !== 'Pending'
            ? total
            : (isCreditTerms && po.paymentStatus !== 'Partially Paid' && po.paymentStatus !== 'Partial'
                ? 0
                : (Number(po.paidAmount) || 0)));
      const initialPoPaid = round2(Math.max(0, Math.min(total, currentPoPaid - repaidLaterForPo)));
      const initialPoUnpaid = round2(Math.max(0, total - initialPoPaid));

      const entries: JournalVoucherEntry[] = [];

      entries.push({
        id: `ent_dr_stock_${po.id}_${idx}`,
        accountId: stockAcc.id,
        accountName: stockAcc.name,
        type: 'Debit',
        amount: total,
        notes: `[${stockAcc.code}] Inventory stock receipt from ${supplierName}`
      });

      const isBank = po.paymentMethod === 'Bank' || po.paymentMethod === 'Mobile Money' || po.paymentMethod === 'M-Pesa' || po.paymentMethod === 'Card';
      const targetPaymentAcc = isBank ? bankAcc : cashAcc;

      if (initialPoPaid > 0.005) {
        entries.push({
          id: `ent_cr_paid_${po.id}_${idx}`,
          accountId: targetPaymentAcc.id,
          accountName: targetPaymentAcc.name,
          type: 'Credit',
          amount: initialPoPaid,
          notes: `[${targetPaymentAcc.code}] Initial disbursement for PO #${poNum} to ${supplierName}`
        });
      }
      if (initialPoUnpaid > 0.005) {
        entries.push({
          id: `ent_cr_ap_${po.id}_${idx}`,
          accountId: payableAcc.id,
          accountName: payableAcc.name,
          type: 'Credit',
          amount: initialPoUnpaid,
          notes: `[${payableAcc.code}] Outstanding supplier payable for PO #${poNum} (${supplierName})`
        });
      }

      const totalDr = round2(entries.filter(e => e.type === 'Debit').reduce((s, e) => s + e.amount, 0));
      const totalCr = round2(entries.filter(e => e.type === 'Credit').reduce((s, e) => s + e.amount, 0));

      list.push({
        id: `sys_v_po_${po.id}`,
        companyId: String(selectedCompanyId),
        voucherNo: vNo,
        date: po.date || dateToday,
        type: 'Purchase',
        narration: `Purchase Order #${poNum} from ${supplierName} (${po.status || 'Received'})`,
        entries,
        totalDebit: totalDr,
        totalCredit: totalCr,
        createdBy: 'Procurement System',
        createdAt: po.date || new Date().toISOString()
      });
    });

    // 2b. Supplier Payable Settlements -> Payment Vouchers (SPAY)
    compSupplierPayments.forEach((sp, idx) => {
      const amt = round2(Number(sp.amount) || 0);
      if (amt <= 0) return;
      const isBank = sp.method === 'Bank' || sp.method === 'M-Pesa' || sp.method === 'Card';
      const srcAcc = isBank ? bankAcc : cashAcc;
      const suppName = suppliers.find(s => sameId(s.id, sp.supplierId))?.name || sp.supplierName || 'Supplier';
      const vNo = `SPAY-${sp.receiptNumber || sp.id}`;

      list.push({
        id: `sys_v_spay_${sp.id}_${idx}`,
        companyId: String(selectedCompanyId),
        voucherNo: vNo,
        date: sp.paymentDate || String(sp.createdAt || '').slice(0, 10) || dateToday,
        type: 'Payment',
        narration: `Supplier Payment (${sp.method}) to ${suppName} · PO #${sp.poNumber || sp.poId}${sp.reference ? ` · Ref: ${sp.reference}` : ''}`,
        entries: [
          {
            id: `ent_dr_spay_${sp.id}`,
            accountId: payableAcc.id,
            accountName: payableAcc.name,
            type: 'Debit',
            amount: amt,
            notes: `[${payableAcc.code}] Settled AP for ${suppName}`
          },
          {
            id: `ent_cr_spay_${sp.id}`,
            accountId: srcAcc.id,
            accountName: srcAcc.name,
            type: 'Credit',
            amount: amt,
            notes: `[${srcAcc.code}] Supplier payout (${sp.method})`
          }
        ],
        totalDebit: amt,
        totalCredit: amt,
        createdBy: sp.paidBy || 'Accounts Payable',
        createdAt: sp.createdAt || new Date().toISOString()
      });
    });

    // 3. Live Operating Expenses -> Payment Vouchers (EXP)
    companyExpensesList.forEach((e, idx) => {
      if (e.status === 'Rejected') return;
      const amount = round2(Number(e.amount) || 0);
      if (amount <= 0) return;

      const expNum = e.expenseNumber || `EXP-${e.id}`;
      const vNo = `EXP-${expNum}`;

      let expAcc = generalExpAcc;
      const cat = String(e.category || '').toLowerCase();
      if (/rent|kodi|lease/i.test(cat)) expAcc = rentAcc;
      else if (/salar|mshahara|wage|staff/i.test(cat)) expAcc = salaryAcc;
      else if (/utilit|umeme|maji|electric|water|luku/i.test(cat)) expAcc = utilityAcc;
      else if (/pack|logist|delivery|fuel|transport/i.test(cat)) expAcc = packagingAcc;

      const isBank = e.paymentMethod === 'Bank' || e.paymentMethod === 'Mobile Money';
      const sourcePaymentAcc = (e.paidFromDrawerFloat || !isBank) ? cashAcc : bankAcc;
      const paymentTag = e.paidFromDrawerFloat ? 'POS Drawer Float' : (e.paymentMethod || 'Cash');

      const entries: JournalVoucherEntry[] = [
        {
          id: `ent_dr_exp_${e.id}_${idx}`,
          accountId: expAcc.id,
          accountName: expAcc.name,
          type: 'Debit',
          amount: amount,
          notes: `[${expAcc.code}] ${e.category || 'Expense'}: ${e.description || 'Operating disbursement'}`
        },
        {
          id: `ent_cr_src_${e.id}_${idx}`,
          accountId: sourcePaymentAcc.id,
          accountName: sourcePaymentAcc.name,
          type: 'Credit',
          amount: amount,
          notes: `[${sourcePaymentAcc.code}] Disbursed via ${paymentTag}`
        }
      ];

      list.push({
        id: `sys_v_exp_${e.id}`,
        companyId: String(selectedCompanyId),
        voucherNo: vNo,
        date: e.date || dateToday,
        type: 'Payment',
        narration: `Operating Expense: [${e.category || 'General'}] ${e.description || 'Disbursement'} (${paymentTag})`,
        entries,
        totalDebit: amount,
        totalCredit: amount,
        createdBy: 'Expense Management System',
        createdAt: e.date || new Date().toISOString()
      });
    });

    // 4. Sales Returns / Credit Notes -> Journal Reversal (CN)
    compSalesReturns.forEach((ret, idx) => {
      const amt = round2(Number(ret.totalRefund ?? ret.totalRefundAmount) || 0);
      if (amt <= 0) return;
      const origOrder = companySales.find(so => sameId(so.id, ret.orderId));
      const isWholesale = origOrder?.priceType === 'Wholesale' || origOrder?.orderType === 'Wholesale';
      const revAcc = isWholesale ? wholesaleSalesAcc : retailSalesAcc;
      const crAcc = (ret.refundMethod === 'Credit Adjustment' || ret.refundMethod === 'Credit Offset')
        ? debtorAcc
        : (ret.refundMethod === 'M-Pesa' || ret.refundMethod === 'Bank' || ret.refundMethod === 'Card')
          ? bankAcc
          : cashAcc;
      const vNo = `CN-${ret.creditNoteNumber || ret.id}`;

      list.push({
        id: `sys_v_ret_${ret.id}_${idx}`,
        companyId: String(selectedCompanyId),
        voucherNo: vNo,
        date: ret.date || String(ret.createdAt || '').slice(0, 10) || dateToday,
        type: 'Journal',
        narration: `Sales Return / Credit Note ${ret.creditNoteNumber} for Order #${ret.soNumber} (${ret.refundMethod})`,
        entries: [
          {
            id: `ent_dr_ret_${ret.id}`,
            accountId: revAcc.id,
            accountName: revAcc.name,
            type: 'Debit',
            amount: amt,
            notes: `[${revAcc.code}] Sales return reversal`
          },
          {
            id: `ent_cr_ret_${ret.id}`,
            accountId: crAcc.id,
            accountName: crAcc.name,
            type: 'Credit',
            amount: amt,
            notes: `[${crAcc.code}] Refunded via ${ret.refundMethod}`
          }
        ],
        totalDebit: amt,
        totalCredit: amt,
        createdBy: ret.processedBy || 'Returns System',
        createdAt: ret.createdAt || new Date().toISOString()
      });
    });

    // 5. Approved Physical Stocktake Adjustments -> Journal Voucher (STK)
    compApprovedStocktakes.forEach((st, idx) => {
      const variance = round2(Number(st.totalVarianceValue) || 0);
      if (Math.abs(variance) <= 0.005) return;
      const absAmt = round2(Math.abs(variance));
      const isShrinkage = variance < 0;
      const vNo = `STK-${st.sessionNumber || st.id}`;

      list.push({
        id: `sys_v_stk_${st.id}_${idx}`,
        companyId: String(selectedCompanyId),
        voucherNo: vNo,
        date: st.date || String(st.approvedAt || st.createdAt || '').slice(0, 10) || dateToday,
        type: 'Journal',
        narration: `Stocktake Variance Adjustment #${st.sessionNumber} (${isShrinkage ? 'Shrinkage / Loss' : 'Surplus'})`,
        entries: [
          {
            id: `ent_dr_stk_${st.id}`,
            accountId: isShrinkage ? generalExpAcc.id : stockAcc.id,
            accountName: isShrinkage ? generalExpAcc.name : stockAcc.name,
            type: 'Debit',
            amount: absAmt,
            notes: isShrinkage
              ? `[${generalExpAcc.code}] Inventory shrinkage write-off`
              : `[${stockAcc.code}] Inventory surplus adjustment`
          },
          {
            id: `ent_cr_stk_${st.id}`,
            accountId: isShrinkage ? stockAcc.id : generalExpAcc.id,
            accountName: isShrinkage ? stockAcc.name : generalExpAcc.name,
            type: 'Credit',
            amount: absAmt,
            notes: isShrinkage
              ? `[${stockAcc.code}] Inventory reduced from stocktake`
              : `[${generalExpAcc.code}] Inventory surplus credit`
          }
        ],
        totalDebit: absAmt,
        totalCredit: absAmt,
        createdBy: st.approvedBy || 'Stocktake Audit',
        createdAt: st.approvedAt || st.createdAt || new Date().toISOString()
      });
    });

    return list;
  }, [
    companySales,
    companyPurchases,
    companyExpensesList,
    orderPayments,
    supplierPayments,
    salesReturns,
    stocktakes,
    accounts,
    customers,
    suppliers,
    selectedCompanyId,
    isCompanyMatch
  ]);

  // Combined Vouchers strictly matching active company:
  // Merges custom/edited user vouchers with live system vouchers seamlessly
  const vouchers = useMemo(() => {
    const customVouchers = propVouchers.filter(v => String(v.companyId) === String(selectedCompanyId));
    const customVoucherNos = new Set(customVouchers.map(v => v.voucherNo));
    const activeSysVouchers = systemGeneratedVouchers.filter(sv => !customVoucherNos.has(sv.voucherNo));

    return [...customVouchers, ...activeSysVouchers].sort((a, b) => {
      const timeA = new Date(a.date).getTime() || 0;
      const timeB = new Date(b.date).getTime() || 0;
      return timeB - timeA;
    });
  }, [propVouchers, selectedCompanyId, systemGeneratedVouchers]);

  // Voucher distribution stats by category
  const voucherStats = useMemo(() => {
    let salesCount = 0;
    let purchaseCount = 0;
    let expenseCount = 0;
    let journalCount = 0;
    let receiptCount = 0;

    vouchers.forEach(v => {
      if (v.type === 'Sales') salesCount++;
      else if (v.type === 'Purchase') purchaseCount++;
      else if (v.type === 'Payment') expenseCount++;
      else if (v.type === 'Journal') journalCount++;
      else if (v.type === 'Receipt') receiptCount++;
    });

    return { salesCount, purchaseCount, expenseCount, journalCount, receiptCount, total: vouchers.length };
  }, [vouchers]);

  // Multi-Company isolated persistence helpers:
  // Preserves other companies' accounts and vouchers while saving active company updates
  const persistAccounts = (nextCurrentCompanyAccounts: AccountingAccount[]) => {
    const otherAccounts = propAccounts.filter(a => String(a.companyId) !== String(selectedCompanyId));
    onSaveAccounts([...otherAccounts, ...nextCurrentCompanyAccounts]);
  };

  const persistVouchers = (nextCurrentCompanyVouchers: JournalVoucher[]) => {
    const otherVouchers = propVouchers.filter(v => String(v.companyId) !== String(selectedCompanyId));
    onSaveVouchers([...otherVouchers, ...nextCurrentCompanyVouchers]);
  };

  // Format currency helper
  const fmt = (num: number) => {
    const safe = Number.isFinite(num) ? num : 0;
    return `${safe.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${activeCurrency}`;
  };

  // --- TRIAL BALANCE CALCULATION ---
  // Double-entry computation: for each account, balance = opening + debits - credits (or vice-versa depending on normal balance)
  const accountBalances = useMemo(() => {
    const balances: Record<string, { debit: number; credit: number; netDebit: number; netCredit: number }> = {};

    accounts.forEach(acc => {
      balances[acc.id] = { debit: 0, credit: 0, netDebit: 0, netCredit: 0 };
    });

    // Process all posted vouchers
    vouchers.forEach(v => {
      v.entries.forEach(entry => {
        if (!balances[entry.accountId]) {
          balances[entry.accountId] = { debit: 0, credit: 0, netDebit: 0, netCredit: 0 };
        }
        if (entry.type === 'Debit') {
          balances[entry.accountId].debit += entry.amount;
        } else {
          balances[entry.accountId].credit += entry.amount;
        }
      });
    });

    // Compute net positions considering normal balance
    // Assets & Expenses: normal balance = DEBIT (opening + debits - credits)
    // Liabilities, Equity, Incomes: normal balance = CREDIT (opening + credits - debits)
    let totalDebitSum = 0;
    let totalCreditSum = 0;

    accounts.forEach(acc => {
      const b = balances[acc.id] || { debit: 0, credit: 0, netDebit: 0, netCredit: 0 };
      if (acc.type === 'Asset' || acc.type === 'Expense') {
        const net = (acc.openingBalance || 0) + b.debit - b.credit;
        if (net >= 0) {
          b.netDebit = net;
          b.netCredit = 0;
          totalDebitSum += net;
        } else {
          b.netDebit = 0;
          b.netCredit = Math.abs(net);
          totalCreditSum += Math.abs(net);
        }
      } else {
        const net = (acc.openingBalance || 0) + b.credit - b.debit;
        if (net >= 0) {
          b.netCredit = net;
          b.netDebit = 0;
          totalCreditSum += net;
        } else {
          b.netCredit = 0;
          b.netDebit = Math.abs(net);
          totalDebitSum += Math.abs(net);
        }
      }
    });

    return {
      balances,
      totalDebitSum,
      totalCreditSum,
      isBalanced: Math.abs(totalDebitSum - totalCreditSum) < 0.01,
      difference: Math.abs(totalDebitSum - totalCreditSum)
    };
  }, [accounts, vouchers]);

  // --- BALANCE SHEET & CASH FLOW STATEMENT COMPUTATION ---
  const financialStatements = useMemo(() => {
    const assets: Array<{ code: string; name: string; category: string; amount: number }> = [];
    const liabilities: Array<{ code: string; name: string; category: string; amount: number }> = [];
    const equities: Array<{ code: string; name: string; category: string; amount: number }> = [];

    let totalAssets = 0;
    let totalLiabilities = 0;
    let totalBaseEquity = 0;
    let totalIncome = 0;
    let totalExpense = 0;

    accounts.forEach(acc => {
      const b = accountBalances.balances[acc.id] || { netDebit: 0, netCredit: 0 };
      if (acc.type === 'Asset') {
        const val = round2(b.netDebit - b.netCredit);
        assets.push({ code: acc.code, name: acc.name, category: acc.category, amount: val });
        totalAssets = round2(totalAssets + val);
      } else if (acc.type === 'Liability') {
        const val = round2(b.netCredit - b.netDebit);
        liabilities.push({ code: acc.code, name: acc.name, category: acc.category, amount: val });
        totalLiabilities = round2(totalLiabilities + val);
      } else if (acc.type === 'Equity') {
        const val = round2(b.netCredit - b.netDebit);
        equities.push({ code: acc.code, name: acc.name, category: acc.category, amount: val });
        totalBaseEquity = round2(totalBaseEquity + val);
      } else if (acc.type === 'Income') {
        totalIncome = round2(totalIncome + (b.netCredit - b.netDebit));
      } else if (acc.type === 'Expense') {
        totalExpense = round2(totalExpense + (b.netDebit - b.netCredit));
      }
    });

    const netProfit = round2(totalIncome - totalExpense);
    const totalEquityWithProfit = round2(totalBaseEquity + netProfit);
    const totalLiabilitiesAndEquity = round2(totalLiabilities + totalEquityWithProfit);
    const bsDiff = round2(Math.abs(totalAssets - totalLiabilitiesAndEquity));

    // Direct Cash Flow Statement across Liquid Cash (1010) and Bank/Mobile Money (1020)
    const cashAccIds = new Set(
      accounts.filter(a => a.code === '1010' || a.code === '1020' || /cash|bank|mobile/i.test(a.name)).map(a => a.id)
    );
    const openingCashBalance = round2(
      accounts.filter(a => cashAccIds.has(a.id)).reduce((s, a) => s + (Number(a.openingBalance) || 0), 0)
    );

    let cashFromSales = 0;
    let cashFromDebtors = 0;
    let cashToSuppliers = 0;
    let cashForExpenses = 0;
    let cashOtherIn = 0;
    let cashOtherOut = 0;

    vouchers.forEach(v => {
      v.entries.forEach(e => {
        if (!cashAccIds.has(e.accountId)) return;
        const amt = Number(e.amount) || 0;
        if (e.type === 'Debit') {
          if (v.type === 'Sales') cashFromSales = round2(cashFromSales + amt);
          else if (v.type === 'Receipt') cashFromDebtors = round2(cashFromDebtors + amt);
          else cashOtherIn = round2(cashOtherIn + amt);
        } else {
          if (v.type === 'Purchase') cashToSuppliers = round2(cashToSuppliers + amt);
          else if (v.type === 'Payment' && String(v.voucherNo || '').startsWith('SPAY-')) {
            cashToSuppliers = round2(cashToSuppliers + amt);
          } else if (v.type === 'Payment') {
            cashForExpenses = round2(cashForExpenses + amt);
          } else {
            cashOtherOut = round2(cashOtherOut + amt);
          }
        }
      });
    });

    const totalCashInflows = round2(cashFromSales + cashFromDebtors + cashOtherIn);
    const totalCashOutflows = round2(cashToSuppliers + cashForExpenses + cashOtherOut);
    const netCashChange = round2(totalCashInflows - totalCashOutflows);
    const closingCashBalance = round2(openingCashBalance + netCashChange);

    return {
      assets,
      liabilities,
      equities,
      totalAssets,
      totalLiabilities,
      totalBaseEquity,
      totalIncome,
      totalExpense,
      netProfit,
      totalEquityWithProfit,
      totalLiabilitiesAndEquity,
      bsBalanced: bsDiff < 0.05,
      bsDiff,
      openingCashBalance,
      cashFromSales,
      cashFromDebtors,
      cashToSuppliers,
      cashForExpenses,
      cashOtherIn,
      cashOtherOut,
      totalCashInflows,
      totalCashOutflows,
      netCashChange,
      closingCashBalance
    };
  }, [accounts, accountBalances, vouchers]);

  // Selected ledger transactions
  const selectedLedgerEntries = useMemo(() => {
    if (!selectedAccountId) return [];
    const entries: Array<{
      date: string;
      voucherNo: string;
      voucherType: string;
      narration: string;
      debit: number;
      credit: number;
      runningBalance: number;
    }> = [];

    const targetAccount = accounts.find(a => a.id === selectedAccountId);
    if (!targetAccount) return [];

    let current = targetAccount.openingBalance || 0;
    const isDebitNormal = targetAccount.type === 'Asset' || targetAccount.type === 'Expense';

    // Sort vouchers chronologically
    const sorted = [...vouchers].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    sorted.forEach(v => {
      v.entries.forEach(e => {
        if (e.accountId === selectedAccountId) {
          const dr = e.type === 'Debit' ? e.amount : 0;
          const cr = e.type === 'Credit' ? e.amount : 0;

          if (isDebitNormal) {
            current = current + dr - cr;
          } else {
            current = current + cr - dr;
          }

          entries.push({
            date: v.date,
            voucherNo: v.voucherNo,
            voucherType: v.type,
            narration: e.notes || v.narration,
            debit: dr,
            credit: cr,
            runningBalance: current
          });
        }
      });
    });

    return entries;
  }, [selectedAccountId, vouchers, accounts]);

  // --- NEW VOUCHER FORM STATE ---
  const [voucherForm, setVoucherForm] = useState<{
    voucherNo: string;
    date: string;
    type: VoucherType;
    narration: string;
    entries: Array<{
      id: string;
      accountId: string;
      type: 'Debit' | 'Credit';
      amount: string;
      notes: string;
    }>;
  }>({
    voucherNo: `JV-${new Date().getFullYear()}-${String(vouchers.length + 1).padStart(4, '0')}`,
    date: new Date().toISOString().split('T')[0],
    type: 'Journal',
    narration: '',
    entries: [
      { id: 'e1', accountId: accounts[0]?.id || '', type: 'Debit', amount: '', notes: '' },
      { id: 'e2', accountId: accounts[1]?.id || '', type: 'Credit', amount: '', notes: '' }
    ]
  });

  // Calculate live voucher debit vs credit totals
  const voucherTotals = useMemo(() => {
    let debits = 0;
    let credits = 0;
    voucherForm.entries.forEach(e => {
      const val = parseFloat(e.amount) || 0;
      if (e.type === 'Debit') debits += val;
      else credits += val;
    });
    const diff = Math.abs(debits - credits);
    const isBalanced = debits > 0 && credits > 0 && diff < 0.01;
    return { debits, credits, diff, isBalanced };
  }, [voucherForm.entries]);

  const handleAddVoucherRow = () => {
    setVoucherForm(prev => ({
      ...prev,
      entries: [
        ...prev.entries,
        {
          id: `e_${Date.now()}_${Math.random()}`,
          accountId: accounts[0]?.id || '',
          type: prev.entries[prev.entries.length - 1]?.type === 'Debit' ? 'Credit' : 'Debit',
          amount: '',
          notes: ''
        }
      ]
    }));
  };

  const handleRemoveVoucherRow = (id: string) => {
    if (voucherForm.entries.length <= 2) return;
    setVoucherForm(prev => ({
      ...prev,
      entries: prev.entries.filter(e => e.id !== id)
    }));
  };

  const handleStartEditVoucher = (v: JournalVoucher) => {
    if (!isCompanyAdmin) return;
    if (isDateInLockedFiscalPeriod(v.date, selectedCompanyId, settings?.lockedFiscalPeriods)) {
      toast.error(`Fiscal period ${v.date.slice(0, 7)} is locked. Unlock it first to edit this voucher.`);
      return;
    }
    setEditingVoucher(v);
    setVoucherForm({
      voucherNo: v.voucherNo,
      date: v.date,
      type: v.type,
      narration: v.narration,
      entries: v.entries.map(e => ({
        id: e.id,
        accountId: e.accountId,
        type: e.type,
        amount: String(e.amount),
        notes: e.notes ? e.notes.replace(/^\[.*?\]\s*/, '') : ''
      }))
    });
    setSelectedVoucherDetail(null);
    setShowVoucherModal(true);
  };

  const handleConfirmDeleteVoucher = () => {
    if (!isCompanyAdmin || !voucherToDelete) return;
    if (isDateInLockedFiscalPeriod(voucherToDelete.date, selectedCompanyId, settings?.lockedFiscalPeriods)) {
      toast.error(`Fiscal period ${voucherToDelete.date.slice(0, 7)} is locked. Cannot delete locked voucher.`);
      setVoucherToDelete(null);
      return;
    }
    const nextCurrentCompanyVouchers = vouchers.filter(v => v.id !== voucherToDelete.id);
    persistVouchers(nextCurrentCompanyVouchers);
    setSyncStatus(`Voucher #${voucherToDelete.voucherNo} was deleted.`);
    setTimeout(() => setSyncStatus(''), 4000);
    setVoucherToDelete(null);
    if (selectedVoucherDetail?.id === voucherToDelete.id) {
      setSelectedVoucherDetail(null);
    }
  };

  const handleSaveVoucher = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isCompanyAdmin) {
      toast.error('Action unauthorized: Only company administrators can post or edit journal vouchers.');
      return;
    }
    if (isDateInLockedFiscalPeriod(voucherForm.date, selectedCompanyId, settings?.lockedFiscalPeriods)) {
      toast.error(`Fiscal period ${voucherForm.date.slice(0, 7)} is locked. Postings into locked months are blocked.`);
      return;
    }
    if (editingVoucher && isDateInLockedFiscalPeriod(editingVoucher.date, selectedCompanyId, settings?.lockedFiscalPeriods)) {
      toast.error(`Original fiscal period ${editingVoucher.date.slice(0, 7)} is locked.`);
      return;
    }
    if (!voucherTotals.isBalanced) {
      toast.warning('Cannot post voucher: Total Debits must strictly equal Total Credits (Double-Entry Invariant).');
      return;
    }

    const cleanEntries: JournalVoucherEntry[] = voucherForm.entries.map(e => {
      const acc = accounts.find(a => a.id === e.accountId);
      return {
        id: e.id,
        accountId: e.accountId,
        accountName: acc?.name || 'Account',
        type: e.type,
        amount: parseFloat(e.amount) || 0,
        notes: e.notes ? `[${acc?.code || ''}] ${e.notes}` : `[${acc?.code || ''}]`
      };
    });

    if (editingVoucher) {
      const nextCurrentCompanyVouchers = vouchers.map(v => {
        if (v.id === editingVoucher.id) {
          return {
            ...v,
            voucherNo: voucherForm.voucherNo,
            date: voucherForm.date,
            type: voucherForm.type,
            narration: voucherForm.narration,
            entries: cleanEntries,
            totalDebit: voucherTotals.debits,
            totalCredit: voucherTotals.credits
          };
        }
        return v;
      });
      persistVouchers(nextCurrentCompanyVouchers);
      setSyncStatus(`Voucher #${voucherForm.voucherNo} updated successfully!`);
      setTimeout(() => setSyncStatus(''), 4000);
    } else {
      const newVoucher: JournalVoucher = {
        id: `vouch_${Date.now()}`,
        voucherNo: voucherForm.voucherNo,
        companyId: String(selectedCompanyId),
        date: voucherForm.date,
        type: voucherForm.type,
        narration: voucherForm.narration,
        entries: cleanEntries,
        totalDebit: voucherTotals.debits,
        totalCredit: voucherTotals.credits,
        createdAt: new Date().toISOString(),
        createdBy: currentUser?.name || 'Company Admin'
      };
      persistVouchers([newVoucher, ...vouchers]);
      setSyncStatus(`Voucher #${newVoucher.voucherNo} posted to general ledger!`);
      setTimeout(() => setSyncStatus(''), 4000);
    }

    setShowVoucherModal(false);
    setEditingVoucher(null);

    // Reset form
    setVoucherForm({
      voucherNo: `JV-${new Date().getFullYear()}-${String(vouchers.length + 2).padStart(4, '0')}`,
      date: new Date().toISOString().split('T')[0],
      type: 'Journal',
      narration: '',
      entries: [
        { id: 'e1', accountId: accounts[0]?.id || '', type: 'Debit', amount: '', notes: '' },
        { id: 'e2', accountId: accounts[1]?.id || '', type: 'Credit', amount: '', notes: '' }
      ]
    });
  };

  // --- ACCOUNT CRUD STATE & HANDLERS ---
  const [newAccountForm, setNewAccountForm] = useState<{
    code: string;
    name: string;
    type: AccountType;
    category: AccountCategory;
    openingBalance: string;
    description: string;
  }>({
    code: '',
    name: '',
    type: 'Asset',
    category: 'Current Assets',
    openingBalance: '0',
    description: ''
  });

  const handleStartEditAccount = (acc: AccountingAccount) => {
    if (!canManageCOA) {
      toast.error('Action unauthorized: Branch Administrators cannot modify accounts in the Chart of Accounts.');
      return;
    }
    setEditingAccount(acc);
    setNewAccountForm({
      code: acc.code,
      name: acc.name,
      type: acc.type,
      category: acc.category,
      openingBalance: String(acc.openingBalance ?? 0),
      description: acc.description || ''
    });
    setShowAccountModal(true);
  };

  const handleConfirmDeleteAccount = () => {
    if (!canManageCOA || !accountToDelete) {
      toast.error('Action unauthorized: Branch Administrators cannot delete accounts from the Chart of Accounts.');
      return;
    }
    const hasLinkedVouchers = vouchers.some(v => v.entries.some(e => String(e.accountId) === String(accountToDelete.id)));
    if (hasLinkedVouchers) {
      setAccountDeleteWarning(`Cannot delete '${accountToDelete.code} - ${accountToDelete.name}' because journal vouchers reference this account. Please delete or reassign those vouchers first to preserve ledger integrity.`);
      return;
    }
    const nextCurrentCompanyAccounts = accounts.filter(a => a.id !== accountToDelete.id);
    persistAccounts(nextCurrentCompanyAccounts);
    setSyncStatus(`Account '${accountToDelete.name}' was removed.`);
    setTimeout(() => setSyncStatus(''), 4000);
    setAccountToDelete(null);
    setAccountDeleteWarning(null);
  };

  const handleSaveAccount = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageCOA) {
      toast.error('Action unauthorized: Branch Administrators cannot create or edit accounts in the Chart of Accounts.');
      return;
    }
    if (!newAccountForm.name.trim() || !newAccountForm.code.trim()) return;

    const opBal = parseFloat(newAccountForm.openingBalance) || 0;

    if (editingAccount) {
      const nextCurrentCompanyAccounts = accounts.map(a => {
        if (a.id === editingAccount.id) {
          return {
            ...a,
            code: newAccountForm.code.trim(),
            name: newAccountForm.name.trim(),
            type: newAccountForm.type,
            category: newAccountForm.category,
            openingBalance: opBal,
            description: newAccountForm.description
          };
        }
        return a;
      });
      persistAccounts(nextCurrentCompanyAccounts);
      setSyncStatus(`Account '${newAccountForm.name}' updated successfully!`);
      setTimeout(() => setSyncStatus(''), 4000);
    } else {
      const existingCode = accounts.some(a => a.code.toLowerCase() === newAccountForm.code.trim().toLowerCase());
      if (existingCode) {
        toast.warning(`Account code '${newAccountForm.code.trim()}' is already in use by another account in this company.`);
        return;
      }
      const newAcc: AccountingAccount = {
        id: `acc_${Date.now()}`,
        companyId: String(selectedCompanyId),
        code: newAccountForm.code.trim(),
        name: newAccountForm.name.trim(),
        type: newAccountForm.type,
        category: newAccountForm.category,
        openingBalance: opBal,
        currentBalance: opBal,
        description: newAccountForm.description,
        createdAt: new Date().toISOString()
      };
      persistAccounts([...accounts, newAcc]);
      setSyncStatus(`Account '${newAccountForm.name}' created successfully!`);
      setTimeout(() => setSyncStatus(''), 4000);
    }

    setShowAccountModal(false);
    setEditingAccount(null);
    setNewAccountForm({
      code: '',
      name: '',
      type: 'Asset',
      category: 'Current Assets',
      openingBalance: '0',
      description: ''
    });
  };

  // Synchronize and persist all current double-entry vouchers for this company
  const handleSyncCompanyTransactions = () => {
    if (!isCompanyAdmin) {
      toast.error('Action unauthorized: Only company administrators can persist or sync vouchers.');
      return;
    }
    persistVouchers(vouchers);
    setSyncStatus(`Successfully synchronized & saved ${vouchers.length} double-entry vouchers for ${currentCompany.name}! (${voucherStats.salesCount} Sales, ${voucherStats.purchaseCount} Purchases, ${voucherStats.expenseCount} Expenses)`);
    setTimeout(() => setSyncStatus(''), 4000);
  };

  return (
    <div className="space-y-6">
      {/* Top Banner / Summary Header */}
      <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 p-5 shadow-2xs">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center font-bold shadow-sm">
              <BookOpen className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg font-bold text-slate-900 dark:text-white">
                  Tally Double-Entry Accounting
                </h1>
                
                {/* Active Company Selector */}
                <div className="flex items-center gap-1.5 bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 px-2.5 py-1 rounded-lg">
                  <Building2 className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-400">Company:</span>
                  {companies.length > 1 ? (
                    <select
                      value={selectedCompanyId}
                      onChange={(e) => {
                        const newId = e.target.value;
                        setSelectedCompanyId(newId);
                        if (onSelectCompany) onSelectCompany(newId);
                      }}
                      className="bg-transparent text-xs font-black text-indigo-700 dark:text-indigo-300 focus:outline-hidden cursor-pointer"
                      title="Switch active company scope for Tally accounting"
                    >
                      {companies.map(c => (
                        <option key={c.id} value={String(c.id)}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-xs font-black text-indigo-700 dark:text-indigo-300">
                      {currentCompany.name}
                    </span>
                  )}
                </div>
              </div>
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                Compliant double-entry financial ledger, Day Book, and Trial Balance isolated strictly to <strong className="text-slate-800 dark:text-zinc-200">{currentCompany.name}</strong>.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {isCompanyAdmin ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Admin Mode: Full CRUD Access</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400 border border-slate-200 dark:border-zinc-700" title="Only company administrators can create, edit, or delete accounts and vouchers">
                <Lock className="w-3.5 h-3.5 text-slate-400" />
                <span>Read-Only (Admin required for CRUD)</span>
              </span>
            )}
            <button
              onClick={() => {
                if (!isCompanyAdmin) {
                  toast.error('Action unauthorized: Only company administrators can auto-sync vouchers.');
                  return;
                }
                handleSyncCompanyTransactions();
              }}
              disabled={!isCompanyAdmin}
              className={`px-3.5 py-2 rounded-lg text-xs font-extrabold transition shadow-xs flex items-center gap-1.5 ${
                isCompanyAdmin
                  ? 'bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white cursor-pointer'
                  : 'bg-slate-200 dark:bg-zinc-800 text-slate-400 dark:text-zinc-500 cursor-not-allowed opacity-60'
              }`}
              title={isCompanyAdmin ? "Auto-generate double-entry vouchers for this company's sales, purchases, and expenses into Tally" : "Only company administrators can auto-sync vouchers"}
            >
              <span>⚡</span>
              Auto-Sync Vouchers
            </button>
            <button
              onClick={() => {
                if (!canManageCOA) {
                  toast.error('Action unauthorized: Only company administrators can create account heads.');
                  return;
                }
                setEditingAccount(null);
                setNewAccountForm({
                  code: '',
                  name: '',
                  type: 'Asset',
                  category: 'Current Assets',
                  openingBalance: '0',
                  description: ''
                });
                setShowAccountModal(true);
              }}
              disabled={!canManageCOA}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 ${
                canManageCOA
                  ? 'bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-200 cursor-pointer'
                  : 'bg-slate-100 dark:bg-zinc-800/50 text-slate-400 dark:text-zinc-500 cursor-not-allowed opacity-60'
              }`}
              title={canManageCOA ? "Create a new ledger account head" : "Only company administrators can create account heads"}
            >
              <Plus className="w-4 h-4" />
              New Account Head
            </button>
            <button
              onClick={() => {
                if (!isCompanyAdmin) {
                  toast.error('Action unauthorized: Only company administrators can post journal vouchers.');
                  return;
                }
                setEditingVoucher(null);
                setShowVoucherModal(true);
              }}
              disabled={!isCompanyAdmin}
              className={`px-4 py-2 rounded-lg text-xs font-bold transition shadow-sm flex items-center gap-1.5 ${
                isCompanyAdmin
                  ? 'bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer'
                  : 'bg-slate-200 dark:bg-zinc-800 text-slate-400 dark:text-zinc-500 cursor-not-allowed opacity-60'
              }`}
              title={isCompanyAdmin ? "Post a double-entry journal voucher" : "Only company administrators can post vouchers"}
            >
              <FileText className="w-4 h-4" />
              Post Journal Voucher
            </button>
          </div>
        </div>

        {/* Fiscal Period Lock Control Bar */}
        <div className="mt-4 pt-3 border-t border-slate-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-600 dark:text-zinc-300">
              <Lock className="w-3.5 h-3.5 text-amber-600" />
              Locked Fiscal Periods:
            </span>
            {lockedFiscalMonths.length === 0 ? (
              <span className="text-[11px] text-slate-400 italic">None locked</span>
            ) : (
              lockedFiscalMonths.map(m => (
                <button
                  key={m}
                  type="button"
                  disabled={!canManageCOA}
                  onClick={() => handleToggleFiscalPeriodLock(m)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-[11px] font-mono font-bold hover:bg-amber-100 disabled:opacity-60"
                  title={canManageCOA ? `Click to unlock ${m}` : `Period ${m} locked by Company Admin`}
                >
                  <Lock className="w-3 h-3" />
                  {m}
                  {canManageCOA && <X className="w-3 h-3 ml-0.5" />}
                </button>
              ))
            )}
          </div>
          {canManageCOA && onUpdateSettings && (
            <div className="flex items-center gap-1.5">
              <input
                type="month"
                aria-label="Fiscal period month"
                value={periodMonthInput}
                onChange={(e) => setPeriodMonthInput(e.target.value)}
                className="px-2 py-1 border rounded-lg text-xs font-mono bg-white dark:bg-zinc-800 text-slate-800 dark:text-zinc-200"
              />
              <button
                type="button"
                onClick={() => handleToggleFiscalPeriodLock(periodMonthInput)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 transition cursor-pointer ${
                  lockedFiscalMonths.includes(periodMonthInput)
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'bg-amber-600 hover:bg-amber-700 text-white'
                }`}
              >
                {lockedFiscalMonths.includes(periodMonthInput) ? (
                  <>
                    <Unlock className="w-3 h-3" /> Unlock Month
                  </>
                ) : (
                  <>
                    <Lock className="w-3 h-3" /> Lock Month
                  </>
                )}
              </button>
            </div>
          )}
        </div>

        {/* Sync notification banner */}
        {syncStatus && (
          <div className="mt-3 p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs font-semibold flex items-center gap-2 animate-fadeIn">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{syncStatus}</span>
          </div>
        )}

        {/* Financial KPI Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 mt-5 pt-4 border-t border-slate-100 dark:border-zinc-800">
          <div className="bg-slate-50 dark:bg-zinc-800/50 p-3 rounded-lg border border-slate-100 dark:border-zinc-800">
            <span className="text-[11px] font-medium text-slate-500 block">Total Ledger Debits</span>
            <span className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {fmt(accountBalances.totalDebitSum)}
            </span>
          </div>

          <div className="bg-slate-50 dark:bg-zinc-800/50 p-3 rounded-lg border border-slate-100 dark:border-zinc-800">
            <span className="text-[11px] font-medium text-slate-500 block">Total Ledger Credits</span>
            <span className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {fmt(accountBalances.totalCreditSum)}
            </span>
          </div>

          <div className="bg-slate-50 dark:bg-zinc-800/50 p-3 rounded-lg border border-slate-100 dark:border-zinc-800">
            <span className="text-[11px] font-medium text-slate-500 block">Balance Variance</span>
            <div className="flex items-center gap-1.5 mt-0.5">
              {accountBalances.isBalanced ? (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-600">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  0.00 (Balanced)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-rose-600">
                  <AlertCircle className="w-3.5 h-3.5" />
                  {fmt(accountBalances.difference)} Unbalanced
                </span>
              )}
            </div>
          </div>

          <div className="bg-slate-50 dark:bg-zinc-800/50 p-3 rounded-lg border border-slate-100 dark:border-zinc-800">
            <span className="text-[11px] font-medium text-slate-500 block">Total Live Vouchers</span>
            <span className="text-base font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
              {vouchers.length} Vouchers
            </span>
            <span className="text-[10px] text-slate-500 dark:text-zinc-400 block truncate mt-0.5 font-medium">
              {voucherStats.salesCount} Sales · {voucherStats.purchaseCount} Purchases · {voucherStats.expenseCount} Expenses
            </span>
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-zinc-800 rounded-xl border border-slate-200 dark:border-zinc-700 w-fit flex-wrap">
        <button
          onClick={() => setActiveTab('trial_balance')}
          className={`px-4 py-2 text-xs font-bold rounded-lg transition flex items-center gap-2 ${
            activeTab === 'trial_balance'
              ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-2xs'
              : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900'
          }`}
        >
          <Scale className="w-4 h-4" />
          Trial Balance
        </button>
        <button
          onClick={() => setActiveTab('balance_sheet')}
          className={`px-4 py-2 text-xs font-bold rounded-lg transition flex items-center gap-2 ${
            activeTab === 'balance_sheet'
              ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-2xs'
              : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900'
          }`}
        >
          <BarChart3 className="w-4 h-4" />
          Balance Sheet & Cash Flow
        </button>
        <button
          onClick={() => setActiveTab('vouchers')}
          className={`px-4 py-2 text-xs font-bold rounded-lg transition flex items-center gap-2 ${
            activeTab === 'vouchers'
              ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-2xs'
              : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900'
          }`}
        >
          <Calendar className="w-4 h-4" />
          Day Book & Vouchers
        </button>
        <button
          onClick={() => {
            setActiveTab('ledger');
            if (!selectedAccountId && accounts.length > 0) {
              setSelectedAccountId(accounts[0].id);
            }
          }}
          className={`px-4 py-2 text-xs font-bold rounded-lg transition flex items-center gap-2 ${
            activeTab === 'ledger'
              ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-2xs'
              : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900'
          }`}
        >
          <BookOpen className="w-4 h-4" />
          General Ledger (Khata)
        </button>
        <button
          onClick={() => setActiveTab('chart_of_accounts')}
          className={`px-4 py-2 text-xs font-bold rounded-lg transition flex items-center gap-2 ${
            activeTab === 'chart_of_accounts'
              ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-2xs'
              : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900'
          }`}
        >
          <Building2 className="w-4 h-4" />
          Chart of Accounts ({accounts.length})
        </button>
      </div>

      {/* TAB 1: TRIAL BALANCE */}
      {activeTab === 'trial_balance' && (
        <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 shadow-2xs overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between">
            <div>
              <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                Trial Balance Summary
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Double-entry balances verifying arithmetic equality across all ledger accounts.
              </p>
            </div>
            <button
              onClick={() => window.print()}
              className="px-3 py-1.5 border rounded-lg text-xs font-semibold text-slate-700 dark:text-zinc-300 hover:bg-slate-50 flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Trial Balance
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-zinc-800/60 border-b border-slate-200 dark:border-zinc-800 text-[11px] uppercase font-bold text-slate-500 tracking-wider">
                <tr>
                  <th className="px-4 py-3">Code</th>
                  <th className="px-4 py-3">Account Head</th>
                  <th className="px-4 py-3">Classification</th>
                  <th className="px-4 py-3 text-right">Debit Balance ({activeCurrency})</th>
                  <th className="px-4 py-3 text-right">Credit Balance ({activeCurrency})</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-zinc-800 font-mono">
                {accounts.map(acc => {
                  const b = accountBalances.balances[acc.id] || { netDebit: 0, netCredit: 0 };
                  return (
                    <tr 
                      key={acc.id} 
                      onClick={() => { setSelectedAccountId(acc.id); setActiveTab('ledger'); }}
                      className="hover:bg-slate-50/70 dark:hover:bg-zinc-800/40 cursor-pointer transition"
                    >
                      <td className="px-4 py-3 font-bold text-indigo-600 dark:text-indigo-400">
                        {acc.code}
                      </td>
                      <td className="px-4 py-3 font-sans font-semibold text-slate-900 dark:text-white flex items-center justify-between">
                        <span>{acc.name}</span>
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 opacity-0 group-hover:opacity-100" />
                      </td>
                      <td className="px-4 py-3 font-sans text-slate-500">
                        <span className="px-2 py-0.5 rounded text-[10px] bg-slate-100 dark:bg-zinc-800 font-medium">
                          {acc.category} ({acc.type})
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums font-bold text-slate-800 dark:text-zinc-200">
                        {b.netDebit > 0 ? b.netDebit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums font-bold text-slate-800 dark:text-zinc-200">
                        {b.netCredit > 0 ? b.netCredit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="bg-slate-100/80 dark:bg-zinc-800 font-mono font-bold text-xs border-t-2 border-slate-300 dark:border-zinc-700">
                <tr>
                  <td colSpan={3} className="px-4 py-3 font-sans uppercase tracking-wider text-slate-900 dark:text-white">
                    Grand Total
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-900 dark:text-white">
                    {accountBalances.totalDebitSum.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-900 dark:text-white">
                    {accountBalances.totalCreditSum.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* TAB 1B: BALANCE SHEET & CASH FLOW */}
      {activeTab === 'balance_sheet' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 p-4">
              <span className="text-[11px] font-semibold text-slate-500 block">Total Assets</span>
              <span className="text-base font-black font-mono text-indigo-700 dark:text-indigo-400">
                {fmt(financialStatements.totalAssets)}
              </span>
            </div>
            <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 p-4">
              <span className="text-[11px] font-semibold text-slate-500 block">Liabilities + Equity</span>
              <span className="text-base font-black font-mono text-slate-900 dark:text-white">
                {fmt(financialStatements.totalLiabilitiesAndEquity)}
              </span>
            </div>
            <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 p-4">
              <span className="text-[11px] font-semibold text-slate-500 block">Net Profit (Period)</span>
              <span className={`text-base font-black font-mono ${financialStatements.netProfit >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                {fmt(financialStatements.netProfit)}
              </span>
            </div>
            <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 p-4">
              <span className="text-[11px] font-semibold text-slate-500 block">Closing Liquid Cash & Bank</span>
              <span className="text-base font-black font-mono text-emerald-700 dark:text-emerald-400">
                {fmt(financialStatements.closingCashBalance)}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Balance Sheet Card */}
            <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 shadow-2xs overflow-hidden">
              <div className="p-4 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between">
                <div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                    Statement of Financial Position (Balance Sheet)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Live Assets = Liabilities + Owner&apos;s Equity &amp; Retained Earnings
                  </p>
                </div>
                <span className={`px-2 py-1 rounded text-[11px] font-bold ${
                  financialStatements.bsBalanced ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                }`}>
                  {financialStatements.bsBalanced ? 'Balanced' : `Diff: ${fmt(financialStatements.bsDiff)}`}
                </span>
              </div>
              <div className="p-4 space-y-4 text-xs">
                <div>
                  <div className="font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-400 text-[11px] mb-2 border-b pb-1">
                    Assets
                  </div>
                  <div className="space-y-1.5">
                    {financialStatements.assets.map(a => (
                      <div key={a.code} className="flex items-center justify-between">
                        <span className="text-slate-700 dark:text-zinc-300">{a.code} · {a.name}</span>
                        <span className="font-mono font-bold tabular-nums">{fmt(a.amount)}</span>
                      </div>
                    ))}
                    <div className="flex items-center justify-between pt-1.5 border-t font-bold text-slate-900 dark:text-white">
                      <span>Total Assets</span>
                      <span className="font-mono">{fmt(financialStatements.totalAssets)}</span>
                    </div>
                  </div>
                </div>

                <div>
                  <div className="font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400 text-[11px] mb-2 border-b pb-1">
                    Liabilities
                  </div>
                  <div className="space-y-1.5">
                    {financialStatements.liabilities.map(l => (
                      <div key={l.code} className="flex items-center justify-between">
                        <span className="text-slate-700 dark:text-zinc-300">{l.code} · {l.name}</span>
                        <span className="font-mono font-bold tabular-nums">{fmt(l.amount)}</span>
                      </div>
                    ))}
                    <div className="flex items-center justify-between pt-1.5 border-t font-bold">
                      <span>Total Liabilities</span>
                      <span className="font-mono">{fmt(financialStatements.totalLiabilities)}</span>
                    </div>
                  </div>
                </div>

                <div>
                  <div className="font-bold uppercase tracking-wider text-purple-700 dark:text-purple-400 text-[11px] mb-2 border-b pb-1">
                    Equity &amp; Current Earnings
                  </div>
                  <div className="space-y-1.5">
                    {financialStatements.equities.map(eq => (
                      <div key={eq.code} className="flex items-center justify-between">
                        <span className="text-slate-700 dark:text-zinc-300">{eq.code} · {eq.name}</span>
                        <span className="font-mono font-bold tabular-nums">{fmt(eq.amount)}</span>
                      </div>
                    ))}
                    <div className="flex items-center justify-between">
                      <span className="text-slate-700 dark:text-zinc-300">Current Period Net Profit (Revenue − Expenses)</span>
                      <span className={`font-mono font-bold tabular-nums ${financialStatements.netProfit >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                        {fmt(financialStatements.netProfit)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between pt-1.5 border-t font-bold text-slate-900 dark:text-white">
                      <span>Total Liabilities + Equity</span>
                      <span className="font-mono">{fmt(financialStatements.totalLiabilitiesAndEquity)}</span>
                    </div>
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-slate-50 dark:bg-zinc-800/60 border border-slate-200 dark:border-zinc-700 text-[11px] text-slate-600 dark:text-zinc-300 space-y-1">
                  <div className="flex justify-between">
                    <span>Subledger Active AR (Debtors)</span>
                    <span className="font-mono font-bold">{fmt(totalReceivables)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Subledger Active AP (Suppliers)</span>
                    <span className="font-mono font-bold">{fmt(totalPayables)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Physical Stock Valuation (at Cost)</span>
                    <span className="font-mono font-bold">{fmt(companyInventoryValuation)}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Cash Flow Card */}
            <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 shadow-2xs overflow-hidden">
              <div className="p-4 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between">
                <div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                    Cash &amp; Bank Flow Statement (Direct)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Real cash, mobile money &amp; bank inflows vs outflows
                  </p>
                </div>
                <button
                  onClick={() => window.print()}
                  className="px-3 py-1.5 border rounded-lg text-xs font-semibold text-slate-700 dark:text-zinc-300 hover:bg-slate-50 flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print
                </button>
              </div>
              <div className="p-4 space-y-4 text-xs">
                <div className="flex items-center justify-between p-3 rounded-lg bg-slate-50 dark:bg-zinc-800/50 border">
                  <span className="font-semibold text-slate-600 dark:text-zinc-300">Opening Cash &amp; Bank Balance</span>
                  <span className="font-mono font-bold">{fmt(financialStatements.openingCashBalance)}</span>
                </div>

                <div>
                  <div className="font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 text-[11px] mb-2 flex items-center gap-1">
                    <ArrowDownLeft className="w-3.5 h-3.5" /> Cash Inflows
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex justify-between">
                      <span>Cash / Bank / M-Pesa Sales Receipts</span>
                      <span className="font-mono font-bold text-emerald-700">{fmt(financialStatements.cashFromSales)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Customer Debt Repayments Collected</span>
                      <span className="font-mono font-bold text-emerald-700">{fmt(financialStatements.cashFromDebtors)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Other Journal / Capital Cash Receipts</span>
                      <span className="font-mono font-bold text-emerald-700">{fmt(financialStatements.cashOtherIn)}</span>
                    </div>
                    <div className="flex justify-between pt-1.5 border-t font-bold">
                      <span>Total Inflows</span>
                      <span className="font-mono text-emerald-700">+{fmt(financialStatements.totalCashInflows)}</span>
                    </div>
                  </div>
                </div>

                <div>
                  <div className="font-bold uppercase tracking-wider text-rose-700 dark:text-rose-400 text-[11px] mb-2 flex items-center gap-1">
                    <ArrowUpRight className="w-3.5 h-3.5" /> Cash Outflows
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex justify-between">
                      <span>Supplier Purchases &amp; Payables Settled</span>
                      <span className="font-mono font-bold text-rose-700">{fmt(financialStatements.cashToSuppliers)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Operating Expenses Paid</span>
                      <span className="font-mono font-bold text-rose-700">{fmt(financialStatements.cashForExpenses)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Sales Refunds &amp; Other Cash Outflows</span>
                      <span className="font-mono font-bold text-rose-700">{fmt(financialStatements.cashOtherOut)}</span>
                    </div>
                    <div className="flex justify-between pt-1.5 border-t font-bold">
                      <span>Total Outflows</span>
                      <span className="font-mono text-rose-700">-{fmt(financialStatements.totalCashOutflows)}</span>
                    </div>
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 space-y-1">
                  <div className="flex justify-between font-bold text-slate-700 dark:text-zinc-200">
                    <span>Net Cash Flow Movement</span>
                    <span className="font-mono">{fmt(financialStatements.netCashChange)}</span>
                  </div>
                  <div className="flex justify-between text-sm font-black text-emerald-800 dark:text-emerald-300">
                    <span>Closing Cash &amp; Bank Balance</span>
                    <span className="font-mono">{fmt(financialStatements.closingCashBalance)}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: DAY BOOK & VOUCHERS */}
      {activeTab === 'vouchers' && (
        <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 shadow-2xs overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                Day Book (Journal Transactions)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Chronological list of all double-entry postings and accounting entries.
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 border rounded-lg px-2.5 py-1.5 bg-slate-50 dark:bg-zinc-800">
                <Search className="w-3.5 h-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search voucher # or note..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="bg-transparent border-none text-xs outline-none w-36 sm:w-48 text-slate-800 dark:text-zinc-200"
                />
              </div>

              <select
                value={voucherFilterType}
                onChange={(e) => setVoucherFilterType(e.target.value)}
                className="px-2.5 py-1.5 border rounded-lg text-xs bg-white dark:bg-zinc-800 outline-none font-semibold text-slate-700 dark:text-zinc-200"
              >
                <option value="all">All Voucher Types</option>
                <option value="Journal">Journal (JV)</option>
                <option value="Payment">Payment (PV)</option>
                <option value="Receipt">Receipt (RV)</option>
                <option value="Contra">Contra (CV)</option>
                <option value="Sales">Sales (SV)</option>
                <option value="Purchase">Purchase (PU)</option>
              </select>

              <input
                type="date"
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                className="px-2.5 py-1.5 border rounded-lg text-xs bg-white dark:bg-zinc-800 outline-none font-mono text-slate-700 dark:text-zinc-200"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-zinc-800/60 border-b border-slate-200 dark:border-zinc-800 text-[11px] uppercase font-bold text-slate-500 tracking-wider">
                <tr>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Voucher #</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Narration</th>
                  <th className="px-4 py-3 text-right">Debit</th>
                  <th className="px-4 py-3 text-right">Credit</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-zinc-800 font-mono">
                {vouchers
                  .filter(v => {
                    if (voucherFilterType !== 'all' && v.type !== voucherFilterType) return false;
                    if (dateFilter && v.date !== dateFilter) return false;
                    if (searchQuery && !v.voucherNo.toLowerCase().includes(searchQuery.toLowerCase()) && !v.narration.toLowerCase().includes(searchQuery.toLowerCase())) {
                      return false;
                    }
                    return true;
                  })
                  .map(v => (
                    <tr 
                      key={v.id}
                      onClick={() => setSelectedVoucherDetail(v)}
                      className="hover:bg-slate-50/70 dark:hover:bg-zinc-800/40 cursor-pointer transition"
                    >
                      <td className="px-4 py-3 text-slate-600 dark:text-zinc-400">
                        {v.date}
                      </td>
                      <td className="px-4 py-3 font-bold text-indigo-600 dark:text-indigo-400">
                        {v.voucherNo}
                      </td>
                      <td className="px-4 py-3 font-sans">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                          v.type === 'Sales' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800' :
                          v.type === 'Purchase' ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border-blue-200 dark:border-blue-800' :
                          v.type === 'Payment' ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border-amber-200 dark:border-amber-800' :
                          v.type === 'Receipt' ? 'bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300 border-teal-200 dark:border-teal-800' :
                          v.type === 'Contra' ? 'bg-purple-50 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300 border-purple-200 dark:border-purple-800' :
                          'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
                        }`}>
                          {v.type}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-sans text-slate-800 dark:text-zinc-200 max-w-xs truncate">
                        {v.narration || '-'}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums font-bold text-slate-900 dark:text-white">
                        {v.totalDebit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums font-bold text-slate-900 dark:text-white">
                        {v.totalCredit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className="px-4 py-3 text-right font-sans">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={(e) => { e.stopPropagation(); setSelectedVoucherDetail(v); }}
                            className="px-2.5 py-1 text-[11px] font-semibold text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 rounded-md transition cursor-pointer"
                            title="View Voucher Entries"
                          >
                            View
                          </button>
                          {isCompanyAdmin && (
                            <>
                              <button
                                onClick={(e) => { e.stopPropagation(); handleStartEditVoucher(v); }}
                                className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 rounded-md transition cursor-pointer"
                                title="Edit Voucher (Admin only)"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={(e) => { e.stopPropagation(); setVoucherToDelete(v); }}
                                className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-md transition cursor-pointer"
                                title="Delete Voucher (Admin only)"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                {vouchers.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-400 font-sans italic">
                      No vouchers posted yet. Click "Post Journal Voucher" to record your first transaction.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: GENERAL LEDGER */}
      {activeTab === 'ledger' && (
        <div className="space-y-4">
          {/* Account Selector */}
          <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 p-4 shadow-2xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-center gap-3">
              <label className="text-xs font-bold text-slate-700 dark:text-zinc-300 uppercase tracking-wider">
                Select Account Head:
              </label>
              <select
                value={selectedAccountId}
                onChange={(e) => setSelectedAccountId(e.target.value)}
                className="px-3 py-2 border rounded-lg text-sm bg-white dark:bg-zinc-800 outline-none font-bold text-slate-900 dark:text-white focus:border-indigo-500"
              >
                {accounts.map(a => (
                  <option key={a.id} value={a.id}>
                    {a.code} - {a.name} ({a.category})
                  </option>
                ))}
              </select>
            </div>

            {selectedAccountId && (() => {
              const acc = accounts.find(a => a.id === selectedAccountId);
              const b = accountBalances.balances[selectedAccountId];
              return (
                <div className="flex items-center gap-4 text-xs font-mono">
                  <div>
                    <span className="text-slate-400 block text-[10px]">Opening Bal</span>
                    <span className="font-bold text-slate-700 dark:text-zinc-300">
                      {fmt(acc?.openingBalance || 0)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">Closing Position</span>
                    <span className="font-bold text-indigo-600 dark:text-indigo-400 text-sm">
                      {fmt(b ? (b.netDebit > 0 ? b.netDebit : b.netCredit) : 0)} {b?.netDebit > 0 ? 'Dr' : 'Cr'}
                    </span>
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Ledger Table */}
          <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 shadow-2xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-zinc-800/60 border-b border-slate-200 dark:border-zinc-800 text-[11px] uppercase font-bold text-slate-500 tracking-wider">
                  <tr>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Voucher #</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3">Particulars / Notes</th>
                    <th className="px-4 py-3 text-right">Debit ({activeCurrency})</th>
                    <th className="px-4 py-3 text-right">Credit ({activeCurrency})</th>
                    <th className="px-4 py-3 text-right">Running Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-zinc-800 font-mono">
                  {/* Opening Balance Row */}
                  {selectedAccountId && (() => {
                    const acc = accounts.find(a => a.id === selectedAccountId);
                    return (
                      <tr className="bg-slate-50/50 dark:bg-zinc-800/20 italic">
                        <td className="px-4 py-2.5 text-slate-500">Period Start</td>
                        <td className="px-4 py-2.5 text-slate-400">-</td>
                        <td className="px-4 py-2.5 text-slate-400">Opening</td>
                        <td className="px-4 py-2.5 font-sans font-semibold text-slate-700 dark:text-zinc-300">
                          To / By Opening Balance
                        </td>
                        <td className="px-4 py-2.5 text-right">-</td>
                        <td className="px-4 py-2.5 text-right">-</td>
                        <td className="px-4 py-2.5 text-right font-bold text-slate-900 dark:text-white">
                          {(acc?.openingBalance || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </td>
                      </tr>
                    );
                  })()}

                  {selectedLedgerEntries.map((row, idx) => (
                    <tr key={idx} className="hover:bg-slate-50/70 dark:hover:bg-zinc-800/40">
                      <td className="px-4 py-3 text-slate-600 dark:text-zinc-400">{row.date}</td>
                      <td className="px-4 py-3 font-bold text-indigo-600 dark:text-indigo-400">{row.voucherNo}</td>
                      <td className="px-4 py-3 font-sans">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300">
                          {row.voucherType}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-sans text-slate-800 dark:text-zinc-200">{row.narration}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-900 dark:text-white">
                        {row.debit > 0 ? row.debit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-900 dark:text-white">
                        {row.credit > 0 ? row.credit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums font-bold text-indigo-700 dark:text-indigo-300">
                        {row.runningBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                    </tr>
                  ))}
                  {selectedLedgerEntries.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-slate-400 font-sans italic">
                        No transactions recorded for this account head yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: CHART OF ACCOUNTS */}
      {activeTab === 'chart_of_accounts' && (
        <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 shadow-2xs overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between">
            <div>
              <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                Chart of Accounts Master (Tally Grouping)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Standard ledger account directory categorized by Assets, Liabilities, Equity, Incomes, and Expenses.
              </p>
            </div>
            {canManageCOA ? (
              <button
                onClick={() => {
                  setEditingAccount(null);
                  setNewAccountForm({
                    code: '',
                    name: '',
                    type: 'Asset',
                    category: 'Current Assets',
                    openingBalance: '0',
                    description: ''
                  });
                  setShowAccountModal(true);
                }}
                className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Account
              </button>
            ) : isBranchAdmin ? (
              <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1.5 rounded-lg border border-amber-200 dark:border-amber-900/60 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5" />
                Read-Only (Branch Administrator)
              </span>
            ) : null}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-zinc-800/60 border-b border-slate-200 dark:border-zinc-800 text-[11px] uppercase font-bold text-slate-500 tracking-wider">
                <tr>
                  <th className="px-4 py-3">Code</th>
                  <th className="px-4 py-3">Account Name</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Category Group</th>
                  <th className="px-4 py-3 text-right">Opening Balance</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-zinc-800 font-mono">
                {accounts.map(acc => (
                  <tr key={acc.id} className="hover:bg-slate-50/70 dark:hover:bg-zinc-800/40">
                    <td className="px-4 py-3 font-bold text-indigo-600 dark:text-indigo-400">{acc.code}</td>
                    <td className="px-4 py-3 font-sans font-semibold text-slate-900 dark:text-white">{acc.name}</td>
                    <td className="px-4 py-3 font-sans">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        acc.type === 'Asset' ? 'bg-blue-50 text-blue-700' :
                        acc.type === 'Liability' ? 'bg-amber-50 text-amber-700' :
                        acc.type === 'Equity' ? 'bg-purple-50 text-purple-700' :
                        acc.type === 'Income' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                      }`}>
                        {acc.type}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-sans text-slate-600 dark:text-zinc-400">{acc.category}</td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums text-slate-900 dark:text-white">
                      {fmt(acc.openingBalance)}
                    </td>
                    <td className="px-4 py-3 text-right font-sans">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          onClick={() => { setSelectedAccountId(acc.id); setActiveTab('ledger'); }}
                          className="px-2.5 py-1 text-[11px] font-semibold text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 rounded-md transition cursor-pointer"
                        >
                          View Ledger
                        </button>
                        {canManageCOA && (
                          <>
                            <button
                              onClick={() => handleStartEditAccount(acc)}
                              className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 rounded-md transition cursor-pointer"
                              title="Edit Account (Admin only)"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => { setAccountToDelete(acc); setAccountDeleteWarning(null); }}
                              className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-md transition cursor-pointer"
                              title="Delete Account (Admin only)"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL: POST JOURNAL VOUCHER (DOUBLE-ENTRY) */}
      {showVoucherModal && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-zinc-900 rounded-xl max-w-2xl w-full border border-slate-200 dark:border-zinc-800 shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="p-4 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between bg-slate-50/70 dark:bg-zinc-800/40">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center font-bold">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                    {editingVoucher ? `Edit Journal Voucher #${editingVoucher.voucherNo}` : 'Post Journal Voucher (Tally Double-Entry)'}
                  </h3>
                  <span className="text-[11px] text-slate-500">
                    Debits must strictly equal credits before posting to general ledger.
                  </span>
                </div>
              </div>
              <button
                onClick={() => setShowVoucherModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:text-zinc-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveVoucher} className="p-5 space-y-4">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-zinc-400 block mb-1 uppercase">
                    Voucher #
                  </label>
                  <input
                    type="text"
                    required
                    value={voucherForm.voucherNo}
                    onChange={(e) => setVoucherForm({ ...voucherForm, voucherNo: e.target.value })}
                    className="w-full px-3 py-2 border rounded-lg text-xs font-mono font-bold bg-white dark:bg-zinc-800 outline-none"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-zinc-400 block mb-1 uppercase">
                    Voucher Date
                  </label>
                  <input
                    type="date"
                    required
                    value={voucherForm.date}
                    onChange={(e) => setVoucherForm({ ...voucherForm, date: e.target.value })}
                    className="w-full px-3 py-2 border rounded-lg text-xs font-mono bg-white dark:bg-zinc-800 outline-none"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-zinc-400 block mb-1 uppercase">
                    Voucher Type
                  </label>
                  <select
                    value={voucherForm.type}
                    onChange={(e) => setVoucherForm({ ...voucherForm, type: e.target.value as VoucherType })}
                    className="w-full px-3 py-2 border rounded-lg text-xs font-bold bg-white dark:bg-zinc-800 outline-none"
                  >
                    <option value="Journal">Journal (JV)</option>
                    <option value="Payment">Payment (PV)</option>
                    <option value="Receipt">Receipt (RV)</option>
                    <option value="Contra">Contra (CV)</option>
                    <option value="Sales">Sales (SV)</option>
                    <option value="Purchase">Purchase (PU)</option>
                  </select>
                </div>
              </div>

              {/* Entries Table */}
              <div className="border border-slate-200 dark:border-zinc-800 rounded-xl overflow-hidden">
                <div className="p-2.5 bg-slate-50 dark:bg-zinc-800/60 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between text-xs font-bold text-slate-700 dark:text-zinc-300">
                  <span>Voucher Line Entries</span>
                  <button
                    type="button"
                    onClick={handleAddVoucherRow}
                    className="px-2 py-1 bg-white dark:bg-zinc-800 border rounded text-[11px] font-semibold text-indigo-600 hover:bg-slate-50 flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" /> Add Line
                  </button>
                </div>

                <div className="p-3 space-y-2 max-h-60 overflow-y-auto">
                  {voucherForm.entries.map((entry, idx) => (
                    <div key={entry.id} className="flex items-center gap-2 text-xs">
                      {/* Dr / Cr toggle */}
                      <select
                        value={entry.type}
                        onChange={(e) => {
                          const next = [...voucherForm.entries];
                          next[idx].type = e.target.value as 'Debit' | 'Credit';
                          setVoucherForm({ ...voucherForm, entries: next });
                        }}
                        className={`w-20 px-2 py-1.5 border rounded-lg font-bold font-mono outline-none ${
                          entry.type === 'Debit' ? 'bg-indigo-50 text-indigo-700 border-indigo-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        }`}
                      >
                        <option value="Debit">Dr (Debit)</option>
                        <option value="Credit">Cr (Credit)</option>
                      </select>

                      {/* Account selection */}
                      <select
                        value={entry.accountId}
                        onChange={(e) => {
                          const next = [...voucherForm.entries];
                          next[idx].accountId = e.target.value;
                          setVoucherForm({ ...voucherForm, entries: next });
                        }}
                        className="flex-1 px-3 py-1.5 border rounded-lg bg-white dark:bg-zinc-800 font-semibold outline-none"
                      >
                        {accounts.map(acc => (
                          <option key={acc.id} value={acc.id}>
                            {acc.code} - {acc.name}
                          </option>
                        ))}
                      </select>

                      {/* Amount */}
                      <input
                        type="number"
                        step="any"
                        placeholder="Amount"
                        required
                        value={entry.amount}
                        onChange={(e) => {
                          const next = [...voucherForm.entries];
                          next[idx].amount = e.target.value;
                          setVoucherForm({ ...voucherForm, entries: next });
                        }}
                        className="w-32 px-3 py-1.5 border rounded-lg font-mono font-bold bg-white dark:bg-zinc-800 outline-none text-right"
                      />

                      {/* Delete row */}
                      {voucherForm.entries.length > 2 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveVoucherRow(entry.id)}
                          className="p-1.5 text-slate-400 hover:text-rose-600 rounded"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                {/* Invariant Balance Footer */}
                <div className={`p-3 border-t text-xs flex items-center justify-between font-mono font-bold ${
                  voucherTotals.isBalanced 
                    ? 'bg-emerald-50 dark:bg-emerald-950/20 text-emerald-900 dark:text-emerald-300 border-emerald-200'
                    : 'bg-rose-50 dark:bg-rose-950/20 text-rose-900 dark:text-rose-300 border-rose-200'
                }`}>
                  <div className="flex items-center gap-4">
                    <span>Total Debits: {voucherTotals.debits.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    <span>Total Credits: {voucherTotals.credits.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                  </div>

                  <div>
                    {voucherTotals.isBalanced ? (
                      <span className="flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-4 h-4" /> Balanced & Valid
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 text-rose-700 dark:text-rose-400 font-bold">
                        <AlertCircle className="w-4 h-4" /> Diff: {voucherTotals.diff.toFixed(2)} (Must be 0.00)
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-zinc-400 block mb-1 uppercase">
                  Narration / Audit Reference
                </label>
                <textarea
                  rows={2}
                  required
                  placeholder="e.g. Paid monthly shop rent via CRDB Bank transfer"
                  value={voucherForm.narration}
                  onChange={(e) => setVoucherForm({ ...voucherForm, narration: e.target.value })}
                  className="w-full px-3 py-2 border rounded-lg text-xs bg-white dark:bg-zinc-800 outline-none"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setShowVoucherModal(false)}
                  className="px-4 py-2 border rounded-lg text-xs font-semibold text-slate-700 dark:text-zinc-300 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!voucherTotals.isBalanced}
                  className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-lg text-xs font-bold transition shadow-sm"
                >
                  {editingVoucher ? 'Update Voucher' : 'Post Voucher to Ledger'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: ADD ACCOUNT HEAD */}
      {showAccountModal && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-zinc-900 rounded-xl max-w-md w-full border border-slate-200 dark:border-zinc-800 shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="p-4 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between bg-slate-50/70 dark:bg-zinc-800/40">
              <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                {editingAccount ? 'Edit Ledger Account Head' : 'Create New Ledger Account Head'}
              </h3>
              <button
                onClick={() => setShowAccountModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveAccount} className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-600 dark:text-zinc-400 block mb-1">
                    Account Code *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 1060"
                    value={newAccountForm.code}
                    onChange={(e) => setNewAccountForm({ ...newAccountForm, code: e.target.value })}
                    className="w-full px-3 py-2 border rounded-lg font-mono font-bold bg-white dark:bg-zinc-800 outline-none"
                  />
                </div>

                <div>
                  <label className="font-bold text-slate-600 dark:text-zinc-400 block mb-1">
                    Account Type *
                  </label>
                  <select
                    value={newAccountForm.type}
                    onChange={(e) => {
                      const t = e.target.value as AccountType;
                      let cat: AccountCategory = 'Current Assets';
                      if (t === 'Asset') cat = 'Current Assets';
                      else if (t === 'Liability') cat = 'Current Liabilities';
                      else if (t === 'Equity') cat = 'Equity';
                      else if (t === 'Income') cat = 'Direct Incomes';
                      else if (t === 'Expense') cat = 'Direct Expenses';
                      setNewAccountForm({ ...newAccountForm, type: t, category: cat });
                    }}
                    className="w-full px-3 py-2 border rounded-lg font-bold bg-white dark:bg-zinc-800 outline-none"
                  >
                    <option value="Asset">Asset</option>
                    <option value="Liability">Liability</option>
                    <option value="Equity">Equity</option>
                    <option value="Income">Income</option>
                    <option value="Expense">Expense</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-600 dark:text-zinc-400 block mb-1">
                  Account Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Stanbic Corporate Bank"
                  value={newAccountForm.name}
                  onChange={(e) => setNewAccountForm({ ...newAccountForm, name: e.target.value })}
                  className="w-full px-3 py-2 border rounded-lg font-semibold bg-white dark:bg-zinc-800 outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-600 dark:text-zinc-400 block mb-1">
                    Category Group *
                  </label>
                  <select
                    value={newAccountForm.category}
                    onChange={(e) => setNewAccountForm({ ...newAccountForm, category: e.target.value as AccountCategory })}
                    className="w-full px-3 py-2 border rounded-lg bg-white dark:bg-zinc-800 outline-none"
                  >
                    <option value="Current Assets">Current Assets</option>
                    <option value="Fixed Assets">Fixed Assets</option>
                    <option value="Current Liabilities">Current Liabilities</option>
                    <option value="Long-term Liabilities">Long-term Liabilities</option>
                    <option value="Equity">Equity</option>
                    <option value="Direct Incomes">Direct Incomes</option>
                    <option value="Indirect Incomes">Indirect Incomes</option>
                    <option value="Direct Expenses">Direct Expenses</option>
                    <option value="Indirect Expenses">Indirect Expenses</option>
                  </select>
                </div>

                <div>
                  <label className="font-bold text-slate-600 dark:text-zinc-400 block mb-1">
                    Opening Balance ({activeCurrency})
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={newAccountForm.openingBalance}
                    onChange={(e) => setNewAccountForm({ ...newAccountForm, openingBalance: e.target.value })}
                    className="w-full px-3 py-2 border rounded-lg font-mono font-bold bg-white dark:bg-zinc-800 outline-none"
                  />
                </div>
              </div>

              <div className="pt-3 flex items-center justify-end gap-2 border-t border-slate-100 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setShowAccountModal(false)}
                  className="px-4 py-2 border rounded-lg font-semibold text-slate-700 dark:text-zinc-300 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-bold transition shadow-sm"
                >
                  {editingAccount ? 'Update Account' : 'Create Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: VIEW VOUCHER DETAIL */}
      {selectedVoucherDetail && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-zinc-900 rounded-xl max-w-lg w-full border border-slate-200 dark:border-zinc-800 shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="p-4 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between bg-slate-50/70 dark:bg-zinc-800/40">
              <div>
                <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                  Voucher: {selectedVoucherDetail.voucherNo}
                </h3>
                <span className="text-[11px] text-slate-500">
                  {selectedVoucherDetail.date} · Type: {selectedVoucherDetail.type}
                </span>
              </div>
              <button
                onClick={() => setSelectedVoucherDetail(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 space-y-3 text-xs">
              <div className="p-2.5 bg-slate-50 dark:bg-zinc-800/50 rounded-lg border border-slate-200 dark:border-zinc-700">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Narration</span>
                <p className="font-semibold text-slate-800 dark:text-zinc-200 mt-0.5">
                  {selectedVoucherDetail.narration || 'No narration provided'}
                </p>
              </div>

              <div className="border border-slate-200 dark:border-zinc-800 rounded-lg overflow-hidden">
                <table className="w-full font-mono text-[11px] text-left">
                  <thead className="bg-slate-50 dark:bg-zinc-800 border-b text-[10px] uppercase text-slate-500 font-bold">
                    <tr>
                      <th className="px-3 py-2">Entry</th>
                      <th className="px-3 py-2">Account</th>
                      <th className="px-3 py-2 text-right">Debit</th>
                      <th className="px-3 py-2 text-right">Credit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                    {selectedVoucherDetail.entries.map((entry, i) => (
                      <tr key={i}>
                        <td className="px-3 py-2 font-bold text-indigo-600">{entry.type}</td>
                        <td className="px-3 py-2 font-sans font-medium text-slate-800 dark:text-zinc-200">
                          {entry.accountName}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {entry.type === 'Debit' ? entry.amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {entry.type === 'Credit' ? entry.amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-50 dark:bg-zinc-800 border-t font-bold">
                    <tr>
                      <td colSpan={2} className="px-3 py-2 font-sans uppercase">Total</td>
                      <td className="px-3 py-2 text-right">{selectedVoucherDetail.totalDebit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                      <td className="px-3 py-2 text-right">{selectedVoucherDetail.totalCredit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            <div className="p-3 border-t border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-800/40 flex items-center justify-between">
              {isCompanyAdmin ? (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      const v = selectedVoucherDetail;
                      handleStartEditVoucher(v);
                    }}
                    className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Edit Voucher
                  </button>
                  <button
                    onClick={() => {
                      const v = selectedVoucherDetail;
                      setSelectedVoucherDetail(null);
                      setVoucherToDelete(v);
                    }}
                    className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Voucher
                  </button>
                </div>
              ) : (
                <span className="text-[11px] text-slate-400 flex items-center gap-1">
                  <Lock className="w-3 h-3" /> Read-only mode
                </span>
              )}
              <button
                onClick={() => setSelectedVoucherDetail(null)}
                className="px-4 py-1.5 bg-slate-800 hover:bg-slate-900 text-white rounded-lg text-xs font-semibold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: DELETE ACCOUNT CONFIRMATION */}
      {accountToDelete && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-zinc-900 rounded-xl max-w-md w-full border border-slate-200 dark:border-zinc-800 shadow-2xl p-5">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="flex-1">
                <h3 className="font-bold text-sm text-slate-900 dark:text-white">Delete Ledger Account</h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                  Are you sure you want to delete <span className="font-bold text-slate-700 dark:text-zinc-200">{accountToDelete.code} - {accountToDelete.name}</span>?
                </p>
                {accountDeleteWarning ? (
                  <div className="mt-3 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>{accountDeleteWarning}</span>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-400 dark:text-zinc-500 mt-2">
                    Opening balance: {fmt(accountToDelete.openingBalance)} · Category: {accountToDelete.category}
                  </p>
                )}
              </div>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2 border-t border-slate-100 dark:border-zinc-800 pt-3">
              <button
                type="button"
                onClick={() => { setAccountToDelete(null); setAccountDeleteWarning(null); }}
                className="px-4 py-2 border rounded-lg text-xs font-semibold text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800 cursor-pointer"
              >
                Cancel
              </button>
              {!accountDeleteWarning && (
                <button
                  type="button"
                  onClick={handleConfirmDeleteAccount}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold transition shadow-sm cursor-pointer"
                >
                  Confirm Delete
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL: DELETE VOUCHER CONFIRMATION */}
      {voucherToDelete && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-zinc-900 rounded-xl max-w-md w-full border border-slate-200 dark:border-zinc-800 shadow-2xl p-5">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="flex-1">
                <h3 className="font-bold text-sm text-slate-900 dark:text-white">Delete Journal Voucher</h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                  Are you sure you want to delete Voucher <span className="font-bold text-indigo-600 dark:text-indigo-400">#{voucherToDelete.voucherNo}</span> ({voucherToDelete.type}) dated <span className="font-mono">{voucherToDelete.date}</span>?
                </p>
                <p className="text-[11px] text-slate-400 dark:text-zinc-500 mt-1">
                  Narration: {voucherToDelete.narration || 'No narration'} · Amount: {fmt(voucherToDelete.totalDebit)}
                </p>
                <div className="mt-2 text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                  This action removes the double-entry postings from the company's general ledger.
                </div>
              </div>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2 border-t border-slate-100 dark:border-zinc-800 pt-3">
              <button
                type="button"
                onClick={() => setVoucherToDelete(null)}
                className="px-4 py-2 border rounded-lg text-xs font-semibold text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteVoucher}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold transition shadow-sm cursor-pointer"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
