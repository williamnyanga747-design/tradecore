import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Expense, Store, Branch, PosShift, User, Settings } from '../types';
import { formatMoney, exportToExcel } from '../utils/format';
import { handlePrintWithFallback } from '../utils/printHelper';
import { safeLower } from '../utils/stateHelpers';
import { compressImageFile, formatByteSize } from '../utils/imageCompression';
import {
  Plus, Trash2, Pencil, Search, Receipt, AlertCircle, FileSpreadsheet, Printer,
  Camera, Upload, X, CheckCircle2, FileText, ArrowDownRight, ShieldCheck, XCircle,
  Repeat, Target
} from 'lucide-react';
import { ConfirmActionModal } from './ConfirmActionModal';
import { sameId } from '../utils/idUtils';
import ExpenseReceiptModal from './ExpenseReceiptModal';
import ReceiptCameraModal from './ReceiptCameraModal';
import { toast } from '../utils/toast';
import { canApproveExpenses } from '../utils/rbacHelper';
import { dispatchPushEventToServer } from '../utils/webPushClient';

interface ExpensesProps {
  expenses: Expense[];
  stores: Store[];
  branches?: Branch[];
  currentCompanyId?: string | number | null;
  currentStoreId: string | number | null;
  currency: string;
  exchangeRate: number;
  isAdmin: boolean;
  currentUser?: User | null;
  settings?: Settings;
  onUpdateSettings?: (next: Settings) => void;
  logAction: (action: string, details: string) => void;
  onUpdateExpenses: (newExpenses: Expense[]) => void;
  translate: (t: string) => string;
  posShifts?: PosShift[];
  onUpdateShifts?: (newShifts: PosShift[]) => void;
}

const DEFAULT_CATEGORIES = ['Rent', 'Utilities', 'Salaries', 'Transport', 'Packaging', 'Marketing', 'Maintenance', 'Other'];

export default function Expenses({
  expenses,
  stores,
  branches = [],
  currentCompanyId,
  currentStoreId,
  currency,
  exchangeRate,
  isAdmin,
  currentUser,
  settings,
  onUpdateSettings,
  logAction,
  onUpdateExpenses,
  translate,
  posShifts = [],
  onUpdateShifts
}: ExpensesProps) {
  const canApprove = isAdmin || canApproveExpenses(currentUser);
  const effectiveCoKey = currentCompanyId != null && String(currentCompanyId) !== 'all' ? String(currentCompanyId) : 'global';

  const activeStores = useMemo(() => {
    const active = stores.filter(s => !s.isDeleted);
    if (currentCompanyId == null || String(currentCompanyId) === 'all' || String(currentCompanyId) === '') {
      return active;
    }
    return active.filter(s => {
      const stCo = (s as any).companyId ?? (s as any).company_id;
      if (stCo != null && String(stCo) !== '') return sameId(stCo, currentCompanyId);
      const br = branches.find(b => sameId(b.id, s.branchId));
      return br ? sameId(br.companyId, currentCompanyId) : false;
    });
  }, [stores, branches, currentCompanyId]);

  const [showAddForm, setShowAddForm] = useState(false);
  const [showBudgetModal, setShowBudgetModal] = useState(false);
  const [editingExpenseId, setEditingExpenseId] = useState<number | null>(null);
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

  // Receipt Modal state
  const [selectedExpenseForReceipt, setSelectedExpenseForReceipt] = useState<Expense | null>(null);
  const [receiptModalOpen, setReceiptModalOpen] = useState(false);
  const [formCameraOpen, setFormCameraOpen] = useState(false);
  const formFileInputRef = useRef<HTMLInputElement | null>(null);

  // Form fields
  const [category, setCategory] = useState('Utilities');
  const [customCategory, setCustomCategory] = useState('');
  const [useCustomCat, setUseCustomCat] = useState(false);
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [storeId, setStoreId] = useState<string | number | null>(currentStoreId || (activeStores[0]?.id ?? null));
  const [paymentMethod, setPaymentMethod] = useState<'Cash' | 'Bank' | 'Mobile Money'>('Cash');
  const [paidFromDrawerFloat, setPaidFromDrawerFloat] = useState(true);
  const [isRecurring, setIsRecurring] = useState(false);
  const [recurringFrequency, setRecurringFrequency] = useState<'Monthly' | 'Weekly'>('Monthly');
  const [receiptUrl, setReceiptUrl] = useState<string>('');
  const [receiptName, setReceiptName] = useState<string>('');

  // Budget form state (display currency)
  const [budgetDraftDisplay, setBudgetDraftDisplay] = useState<Record<string, string>>({});

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [filterCategory, setFilterCategory] = useState('');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [filterStoreId, setFilterStoreId] = useState<string>('all');

  const categories = useMemo(() => {
    const set = new Set<string>(DEFAULT_CATEGORIES);
    expenses.forEach(e => {
      if (e.category && e.category.trim()) set.add(e.category.trim());
    });
    return Array.from(set);
  }, [expenses]);

  const companyBudgetsUsd = useMemo(() => {
    return settings?.expenseBudgetsByCompany?.[effectiveCoKey] || {};
  }, [settings, effectiveCoKey]);

  useEffect(() => {
    if (currentStoreId) {
      setStoreId(currentStoreId);
    }
  }, [currentStoreId]);

  const effectiveStoreId = useMemo(() => {
    return (storeId != null && storeId !== '' && storeId !== 'all') ? storeId : currentStoreId;
  }, [storeId, currentStoreId]);

  const activeShiftForStore = useMemo(() => {
    return (posShifts || []).find(s => sameId(s.storeId, effectiveStoreId) && s.status === 'Open');
  }, [posShifts, effectiveStoreId]);

  const resolveExpenseCompanyId = (exp: Expense): string | number | null => {
    if (exp.companyId != null && String(exp.companyId) !== '') return exp.companyId;
    if (exp.storeId != null) {
      const st = stores.find(s => sameId(s.id, exp.storeId));
      if (st) {
        if ((st as any).companyId != null) return (st as any).companyId;
        const br = branches.find(b => sameId(b.id, st.branchId));
        if (br) return br.companyId;
      }
    }
    return null;
  };

  // Strictly scope expenses to currentCompanyId + store
  const filteredExpenses = useMemo(() => {
    return expenses.filter(exp => {
      if (exp.isDeleted) return false;
      if (currentCompanyId != null && String(currentCompanyId) !== 'all' && String(currentCompanyId) !== '') {
        const expCo = resolveExpenseCompanyId(exp);
        if (expCo != null && !sameId(expCo, currentCompanyId)) return false;
        if (expCo == null && exp.storeId != null && !activeStores.some(s => sameId(s.id, exp.storeId))) {
          return false;
        }
      }

      const matchStore = filterStoreId !== 'all'
        ? sameId(exp.storeId, filterStoreId)
        : (currentStoreId
          ? (sameId(exp.storeId, currentStoreId) || (exp.storeId == null && (canApprove || isAdmin)))
          : true);

      const expStatus = exp.status || 'Approved';
      const matchStatus = filterStatus === 'all' ? true : expStatus === filterStatus;
      const matchCat = filterCategory ? exp.category === filterCategory : true;
      const matchSearch = searchQuery
        ? safeLower(exp.description).includes(searchQuery.toLowerCase()) ||
          safeLower(exp.expenseNumber).includes(searchQuery.toLowerCase()) ||
          safeLower(exp.category).includes(searchQuery.toLowerCase())
        : true;
      return matchStore && matchStatus && matchCat && matchSearch;
    });
  }, [expenses, currentCompanyId, activeStores, filterStoreId, currentStoreId, canApprove, isAdmin, filterStatus, filterCategory, searchQuery, stores, branches]);

  // Current month category spend vs budget (only non-rejected company expenses)
  const currentMonth = new Date().toISOString().slice(0, 7);
  const monthlySpendByCat = useMemo(() => {
    const map: Record<string, number> = {};
    filteredExpenses.forEach(exp => {
      if ((exp.status || 'Approved') === 'Rejected') return;
      if (!exp.date?.startsWith(currentMonth)) return;
      map[exp.category] = (map[exp.category] || 0) + (Number(exp.amount) || 0);
    });
    return map;
  }, [filteredExpenses, currentMonth]);

  const handleOpenAdd = () => {
    setEditingExpenseId(null);
    setCategory('Utilities');
    setCustomCategory('');
    setUseCustomCat(false);
    setDescription('');
    setAmount('');
    setDate(new Date().toISOString().split('T')[0]);
    if (currentStoreId) setStoreId(currentStoreId);
    else if (activeStores[0]?.id != null) setStoreId(activeStores[0].id);
    setPaymentMethod('Cash');
    setPaidFromDrawerFloat(true);
    setIsRecurring(false);
    setRecurringFrequency('Monthly');
    setReceiptUrl('');
    setReceiptName('');
    setShowAddForm(true);
  };

  const handleOpenEdit = (exp: Expense) => {
    if (!canApprove) return;
    setEditingExpenseId(exp.id);
    if (DEFAULT_CATEGORIES.includes(exp.category)) {
      setCategory(exp.category);
      setUseCustomCat(false);
      setCustomCategory('');
    } else {
      setCategory('Other');
      setUseCustomCat(true);
      setCustomCategory(exp.category);
    }
    setDescription(exp.description);
    const displayAmt = currency === 'TZS' ? exp.amount * exchangeRate : exp.amount;
    setAmount(displayAmt.toString());
    setDate(exp.date);
    setStoreId(exp.storeId ?? null);
    setPaymentMethod(exp.paymentMethod);
    setPaidFromDrawerFloat(exp.paidFromDrawerFloat ?? false);
    setIsRecurring(Boolean(exp.isRecurring));
    setRecurringFrequency(exp.recurringFrequency || 'Monthly');
    setReceiptUrl(exp.receiptUrl || '');
    setReceiptName(exp.receiptName || '');
    setShowAddForm(true);
  };

  const handleFormReceiptFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      toast.error(translate('File is too large. Maximum size is 15MB.'));
      return;
    }
    try {
      if (file.type.startsWith('image/')) {
        const compressed = await compressImageFile(file, { maxWidth: 1280, maxHeight: 1280, quality: 0.82 });
        setReceiptUrl(compressed.dataUrl);
        setReceiptName(file.name);
        toast.success(`${translate('Receipt compressed')} (${formatByteSize(compressed.originalBytes)} → ${formatByteSize(compressed.compressedBytes)})`);
      } else {
        const reader = new FileReader();
        reader.onload = () => {
          setReceiptUrl(String(reader.result || ''));
          setReceiptName(file.name);
        };
        reader.readAsDataURL(file);
      }
    } catch {
      toast.error(translate('Could not process this receipt file.'));
    }
  };

  const handleSaveReceiptFromModal = async (expenseId: number, newReceiptUrl: string, newReceiptName?: string) => {
    const nowIso = new Date().toISOString();
    const updated = expenses.map(exp => {
      if (exp.id === expenseId) {
        return {
          ...exp,
          receiptUrl: newReceiptUrl,
          receiptName: newReceiptName || 'receipt.jpg',
          receiptUploadedAt: nowIso
        };
      }
      return exp;
    });
    await onUpdateExpenses(updated);
    logAction('Attached Expense Receipt', `Linked receipt to expense #${expenseId}`);
  };

  const handleRemoveReceiptFromModal = async (expenseId: number) => {
    const updated = expenses.map(exp => {
      if (exp.id === expenseId) {
        const copy = { ...exp };
        delete copy.receiptUrl;
        delete copy.receiptName;
        delete copy.receiptUploadedAt;
        return copy;
      }
      return exp;
    });
    await onUpdateExpenses(updated);
    logAction('Removed Expense Receipt', `Detached receipt from expense #${expenseId}`);
  };

  const handleApproveReject = async (exp: Expense, decision: 'Approved' | 'Rejected') => {
    if (!canApprove) return;
    const nowIso = new Date().toISOString();
    const updated = expenses.map(item => {
      if (item.id !== exp.id) return item;
      return {
        ...item,
        status: decision,
        approvedBy: currentUser?.name || currentUser?.username || 'Manager',
        approvedAt: nowIso
      };
    });
    await onUpdateExpenses(updated);

    if (decision === 'Approved' && exp.paidFromDrawerFloat && exp.paymentMethod === 'Cash' && onUpdateShifts) {
      const targetShift = posShifts.find(s => sameId(s.id, exp.posShiftId) || (sameId(s.storeId, exp.storeId) && s.status === 'Open'));
      if (targetShift && !(targetShift.expenseIds || []).includes(exp.id)) {
        const updatedShifts = posShifts.map(s => s.id === targetShift.id ? {
          ...s,
          drawerExpensesTotal: (s.drawerExpensesTotal || 0) + exp.amount,
          expenseIds: Array.from(new Set([...(s.expenseIds || []), exp.id]))
        } : s);
        onUpdateShifts(updatedShifts);
      }
    }

    logAction(`${decision} Expense`, `${decision} expense ${exp.expenseNumber} (${exp.category}: ${exp.amount} USD)`);
    toast.success(`${translate('Expense')} ${exp.expenseNumber} ${translate(decision)}`);
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!description.trim() || !amount) return;

    const finalCategory = useCustomCat ? (customCategory.trim() || 'Other') : category;
    const rawAmt = parseFloat(amount);
    if (!Number.isFinite(rawAmt) || rawAmt <= 0) {
      toast.error(translate('Please enter a valid positive amount.'));
      return;
    }
    const usdAmount = currency === 'TZS' ? rawAmt / exchangeRate : rawAmt;

    const selectedStore = activeStores.find(s => sameId(s.id, storeId));
    const storeBranch = selectedStore && branches ? branches.find(b => sameId(b.id, selectedStore.branchId)) : null;
    const effectiveCompanyId = (currentCompanyId != null && String(currentCompanyId) !== 'all' ? currentCompanyId : null)
      || (selectedStore as any)?.companyId
      || storeBranch?.companyId
      || null;

    const cleanStoreId = storeId != null && storeId !== '' && storeId !== 'all' ? (selectedStore ? selectedStore.id : storeId) : null;
    const isDrawerExpense = paymentMethod === 'Cash' && paidFromDrawerFloat;
    const targetShiftId = isDrawerExpense && activeShiftForStore ? activeShiftForStore.id : undefined;

    // Budget over-limit notice
    const catBudget = companyBudgetsUsd[finalCategory];
    const currentCatSpend = monthlySpendByCat[finalCategory] || 0;
    if (catBudget && catBudget > 0 && editingExpenseId === null && (currentCatSpend + usdAmount) > catBudget) {
      toast.warning(`${translate('Budget Alert')}: ${finalCategory} monthly spend exceeds limit (${formatMoney(catBudget, currency, exchangeRate)}).`);
      void dispatchPushEventToServer({
        type: 'expense_budget_exceeded',
        title: `Budget Exceeded: ${finalCategory}`,
        body: `${finalCategory} monthly spend (${formatMoney(currentCatSpend + usdAmount, currency, exchangeRate)}) exceeded budget cap ${formatMoney(catBudget, currency, exchangeRate)}`,
        companyId: effectiveCompanyId,
        branchId: storeBranch?.id ?? null,
        storeId: cleanStoreId,
        branchName: storeBranch?.name,
        storeName: selectedStore?.name,
        actorUserId: currentUser?.id ?? null,
        relatedId: finalCategory,
        relatedPage: 'expenses',
      });
    }

    if (editingExpenseId !== null) {
      const updated = expenses.map(exp => {
        if (exp.id === editingExpenseId) {
          return {
            ...exp,
            category: finalCategory,
            description,
            amount: usdAmount,
            date,
            storeId: cleanStoreId,
            companyId: exp.companyId || effectiveCompanyId,
            paymentMethod,
            paidFromDrawerFloat: isDrawerExpense,
            posShiftId: targetShiftId !== undefined ? targetShiftId : exp.posShiftId,
            isRecurring,
            recurringFrequency: isRecurring ? recurringFrequency : undefined,
            receiptUrl: receiptUrl || undefined,
            receiptName: receiptName || undefined,
            receiptUploadedAt: receiptUrl ? (exp.receiptUploadedAt || new Date().toISOString()) : undefined
          };
        }
        return exp;
      });
      await onUpdateExpenses(updated);
      logAction('Edited Expense', `Modified expense ${editingExpenseId}: ${description} (${usdAmount} USD)`);
    } else {
      const maxId = expenses.length > 0 ? Math.max(...expenses.map(e => e.id)) : 0;
      const initialStatus: Expense['status'] = canApprove ? 'Approved' : 'Pending';
      const newExp: Expense = {
        id: maxId + 1,
        expenseNumber: `EXP-2026-${String(maxId + 1).padStart(4, '0')}`,
        category: finalCategory,
        description,
        amount: usdAmount,
        date,
        storeId: cleanStoreId,
        companyId: effectiveCompanyId,
        paymentMethod,
        paidFromDrawerFloat: isDrawerExpense,
        posShiftId: targetShiftId || null,
        status: initialStatus,
        submittedBy: currentUser?.name || currentUser?.username || 'Staff',
        approvedBy: initialStatus === 'Approved' ? (currentUser?.name || currentUser?.username || 'Admin') : undefined,
        approvedAt: initialStatus === 'Approved' ? new Date().toISOString() : undefined,
        isRecurring,
        recurringFrequency: isRecurring ? recurringFrequency : undefined,
        receiptUrl: receiptUrl || undefined,
        receiptName: receiptName || undefined,
        receiptUploadedAt: receiptUrl ? new Date().toISOString() : undefined
      };
      await onUpdateExpenses([newExp, ...expenses]);

      if (initialStatus === 'Approved' && isDrawerExpense && activeShiftForStore && onUpdateShifts) {
        const updatedShifts = posShifts.map(s => {
          if (s.id === activeShiftForStore.id) {
            return {
              ...s,
              drawerExpensesTotal: (s.drawerExpensesTotal || 0) + usdAmount,
              expenseIds: Array.from(new Set([...(s.expenseIds || []), newExp.id]))
            };
          }
          return s;
        });
        onUpdateShifts(updatedShifts);
      }

      logAction('Logged Expense', `Added expense: ${newExp.expenseNumber} [${initialStatus}] - ${description} (${usdAmount} USD)`);
      if (initialStatus === 'Pending') {
        toast.info(translate('Expense submitted for Manager approval.'));
      } else if (isDrawerExpense) {
        toast.success(translate('Expense recorded and automatically linked to POS drawer shift!'));
      }
    }

    setShowAddForm(false);
  };

  const handleDelete = (id: number, expNum: string) => {
    if (!canApprove) return;
    setConfirmModal({
      isOpen: true,
      title: translate('Confirm Delete Expense'),
      description: translate('Are you sure you want to completely delete this expense?'),
      onConfirm: () => {
        const filtered = expenses.filter(exp => exp.id !== id);
        onUpdateExpenses(filtered);
        logAction('Deleted Expense', `Removed expense item: ${expNum}`);
      }
    });
  };

  const handleOpenBudgetModal = () => {
    const draft: Record<string, string> = {};
    categories.forEach(c => {
      const usdVal = companyBudgetsUsd[c] || 0;
      draft[c] = usdVal > 0 ? String(Math.round((currency === 'TZS' ? usdVal * exchangeRate : usdVal) * 100) / 100) : '';
    });
    setBudgetDraftDisplay(draft);
    setShowBudgetModal(true);
  };

  const handleSaveBudgets = () => {
    if (!onUpdateSettings || !settings) return;
    const nextCatMap: Record<string, number> = {};
    Object.entries(budgetDraftDisplay).forEach(([cat, val]) => {
      const n = parseFloat(String(val));
      if (Number.isFinite(n) && n > 0) {
        nextCatMap[cat] = currency === 'TZS' ? n / exchangeRate : n;
      }
    });
    const nextSettings: Settings = {
      ...settings,
      expenseBudgetsByCompany: {
        ...(settings.expenseBudgetsByCompany || {}),
        [effectiveCoKey]: nextCatMap
      }
    };
    onUpdateSettings(nextSettings);
    logAction('Updated Expense Budgets', `Updated monthly category expense budgets for company ${effectiveCoKey}`);
    toast.success(translate('Monthly expense budgets saved!'));
    setShowBudgetModal(false);
  };

  const getStoreName = (id: number | string | null | undefined) => {
    if (id == null) return translate('General / HQ');
    return stores.find(s => sameId(s.id, id))?.name || `Store #${id}`;
  };

  const [currentPageNum, setCurrentPageNum] = useState<number>(1);
  const EXPENSES_PAGE_SIZE = 50;

  useEffect(() => {
    setCurrentPageNum(1);
  }, [searchQuery, filterCategory, filterStatus, currentStoreId, filterStoreId]);

  const totalPages = Math.max(1, Math.ceil(filteredExpenses.length / EXPENSES_PAGE_SIZE));
  const activePage = Math.min(currentPageNum, totalPages);
  const paginatedExpenses = filteredExpenses.slice((activePage - 1) * EXPENSES_PAGE_SIZE, activePage * EXPENSES_PAGE_SIZE);

  const totalFilteredAmt = filteredExpenses
    .filter(e => (e.status || 'Approved') !== 'Rejected')
    .reduce((sum, e) => sum + e.amount, 0);
  const pendingApprovalCount = filteredExpenses.filter(e => e.status === 'Pending').length;

  const handleExportExcel = () => {
    let tableHtml = `
      <h3>${translate('Expenses')} Report - ${currentStoreId ? getStoreName(currentStoreId) : 'All Stores'}</h3>
      <p>Generated on: ${new Date().toLocaleString()}</p>
      <table>
        <thead>
          <tr>
            <th style="background-color: #ef4444; color: white;">Expense ID</th>
            <th style="background-color: #ef4444; color: white;">Date</th>
            <th style="background-color: #ef4444; color: white;">Category</th>
            <th style="background-color: #ef4444; color: white;">Description</th>
            <th style="background-color: #ef4444; color: white;">Store Location</th>
            <th style="background-color: #ef4444; color: white;">Status</th>
            <th style="background-color: #ef4444; color: white;">Payment Method</th>
            <th style="background-color: #ef4444; color: white; text-align: right;">Amount</th>
          </tr>
        </thead>
        <tbody>
    `;
    filteredExpenses.forEach(exp => {
      tableHtml += `
        <tr>
          <td style="font-weight: bold; color: #dc2626; font-family: monospace;">${exp.expenseNumber}</td>
          <td>${exp.date}</td>
          <td>${translate(exp.category)}</td>
          <td>${exp.description}</td>
          <td>${getStoreName(exp.storeId)}</td>
          <td>${exp.status || 'Approved'}</td>
          <td>${exp.paymentMethod}</td>
          <td style="text-align: right; font-weight: bold;">${formatMoney(exp.amount, currency, exchangeRate)}</td>
        </tr>
      `;
    });
    tableHtml += `
          <tr style="background-color: #fef2f2; font-weight: bold;">
            <td colspan="7" style="text-align: right; padding: 10px;">Total Period Outflow:</td>
            <td style="text-align: right; color: #dc2626; padding: 10px;">${formatMoney(totalFilteredAmt, currency, exchangeRate)}</td>
          </tr>
        </tbody>
      </table>
    `;
    exportToExcel(tableHtml, `Expenses_Report_${new Date().toISOString().split('T')[0]}`);
  };

  const activeBudgetEntries = Object.entries(companyBudgetsUsd).filter(([, limit]) => Number(limit) > 0);

  return (
    <div className="space-y-5">
      {/* Monthly Category Budget Progress Strip */}
      {activeBudgetEntries.length > 0 && (
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 no-print">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2 text-xs font-black text-gray-800 uppercase tracking-wider">
              <Target className="w-4 h-4 text-brand" />
              {translate('Monthly Category Budgets')} ({currentMonth})
            </div>
            {canApprove && onUpdateSettings && (
              <button
                type="button"
                onClick={handleOpenBudgetModal}
                className="text-[11px] font-bold text-brand hover:underline cursor-pointer"
              >
                {translate('Edit Budgets')}
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {activeBudgetEntries.map(([cat, limitUsd]) => {
              const limitNum = Number(limitUsd) || 0;
              const spent = monthlySpendByCat[cat] || 0;
              const pct = limitNum > 0 ? Math.min(100, Math.round((spent / limitNum) * 100)) : 0;
              const isOver = spent > limitNum;
              return (
                <div key={cat} className={`p-3 rounded-lg border ${isOver ? 'border-red-300 bg-red-50/50' : 'border-gray-200 bg-gray-50/50'}`}>
                  <div className="flex justify-between items-center text-xs font-bold mb-1">
                    <span className="text-gray-800">{cat}</span>
                    <span className={isOver ? 'text-red-600 font-black' : 'text-gray-600'}>{pct}%</span>
                  </div>
                  <div className="h-2 bg-gray-200 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all ${isOver ? 'bg-red-600' : pct >= 80 ? 'bg-amber-500' : 'bg-emerald-500'}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="text-[10px] text-gray-500 mt-1 flex justify-between font-mono">
                    <span>{formatMoney(spent, currency, exchangeRate)}</span>
                    <span>/ {formatMoney(limitNum, currency, exchangeRate)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Filter & Actions Bar */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 flex flex-col lg:flex-row gap-3 lg:items-center lg:justify-between no-print">
        <div className="flex flex-col sm:flex-row flex-wrap gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              placeholder={translate('Search expenses...')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-brand/20 outline-none"
            />
          </div>
          <select
            value={filterCategory}
            onChange={(e) => setFilterCategory(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm outline-none bg-white font-medium text-gray-700"
          >
            <option key="__all_categories__" value="">{translate('All Categories')}</option>
            {categories.map((c, cIdx) => (
              <option key={`exp-cat-${c}-${cIdx}`} value={c}>{c}</option>
            ))}
          </select>
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm outline-none bg-white font-medium text-gray-700"
          >
            <option value="all">{translate('All Statuses')}</option>
            <option value="Pending">{translate('Pending Approval')} {pendingApprovalCount > 0 ? `(${pendingApprovalCount})` : ''}</option>
            <option value="Approved">{translate('Approved')}</option>
            <option value="Rejected">{translate('Rejected')}</option>
          </select>
          <select
            value={filterStoreId}
            onChange={(e) => setFilterStoreId(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm outline-none bg-white font-medium text-gray-700"
          >
            <option key="__all_stores__" value="all">{translate('All Stores & HQ')}</option>
            {activeStores.map((s, sIdx) => (
              <option key={s.id != null ? `exp-store-${s.id}-${sIdx}` : `exp-store-${sIdx}`} value={s.id}>{s.name}</option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canApprove && onUpdateSettings && (
            <button
              type="button"
              onClick={handleOpenBudgetModal}
              className="px-3 py-2 border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 rounded-lg text-xs font-bold flex items-center gap-1.5 transition whitespace-nowrap shadow-sm cursor-pointer"
            >
              <Target className="w-3.5 h-3.5 text-amber-600" /> {translate('Budgets')}
            </button>
          )}
          <button
            onClick={handleExportExcel}
            className="px-3 py-2 border border-gray-300 hover:bg-gray-50 text-gray-700 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap shadow-sm cursor-pointer"
            title="Export directly to Excel"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-green-600" /> {translate('Export Excel')}
          </button>

          <button
            onClick={() => {
              handlePrintWithFallback((title, desc) => {
                setConfirmModal({
                  isOpen: true,
                  title: translate(title),
                  description: translate(desc),
                  onConfirm: () => {}
                });
              });
            }}
            className="px-3 py-2 border border-gray-300 hover:bg-gray-50 text-gray-700 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap shadow-sm cursor-pointer"
            title="Print PDF of current view"
          >
            <Printer className="w-3.5 h-3.5 text-blue-600" /> {translate('Print PDF')}
          </button>

          <div className="bg-gray-50 border border-gray-200 rounded-lg px-3.5 py-1.5 text-right">
            <span className="text-[9px] font-bold text-gray-400 block tracking-wider uppercase">{translate('Outflow')}</span>
            <span className="text-xs font-black text-red-600">{formatMoney(totalFilteredAmt, currency, exchangeRate)}</span>
          </div>

          <button
            onClick={handleOpenAdd}
            className="bg-brand hover:bg-brand-hover text-white px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap shadow-sm cursor-pointer"
          >
            <Plus className="w-4 h-4" /> {translate('Log Expense')}
          </button>
        </div>
      </div>

      {/* Add / Edit Form */}
      {showAddForm && (
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-5 max-w-2xl mx-auto">
          <h3 className="font-bold text-gray-900 text-sm mb-4 border-b pb-2 flex items-center justify-between">
            <span>{editingExpenseId ? translate('Modify Expense details') : translate('Log New Expense')}</span>
            {!canApprove && !editingExpenseId && (
              <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-800">
                {translate('Requires Manager Approval')}
              </span>
            )}
          </h3>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-gray-700">{translate('Expense Category')}</label>
                  <button
                    type="button"
                    onClick={() => setUseCustomCat(prev => !prev)}
                    className="text-[11px] font-bold text-brand hover:underline cursor-pointer"
                  >
                    {useCustomCat ? translate('Use Standard List') : `+ ${translate('Custom Category')}`}
                  </button>
                </div>
                {useCustomCat ? (
                  <input
                    type="text"
                    required
                    value={customCategory}
                    onChange={(e) => setCustomCategory(e.target.value)}
                    placeholder={translate('e.g. Fuel, Generator, Security')}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm outline-none bg-white font-medium"
                  />
                ) : (
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm outline-none bg-white font-medium"
                  >
                    {categories.map((c, cIdx) => (
                      <option key={`exp-form-cat-${c}-${cIdx}`} value={c}>{c}</option>
                    ))}
                  </select>
                )}
              </div>

              <div>
                <label className="text-xs font-semibold text-gray-700 mb-1 block">
                  {translate('Amount')} ({currency === 'TZS' ? 'TSh' : 'USD'})
                </label>
                <input
                  type="number"
                  step="any"
                  required
                  placeholder={translate('Enter amount')}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm outline-none bg-white font-mono font-medium"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-gray-700 mb-1 block">{translate('Date')}</label>
                <input
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm outline-none bg-white font-medium"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-gray-700 mb-1 block">{translate('Assigned Store')}</label>
                <select
                  value={storeId ?? ''}
                  disabled={Boolean(currentStoreId) && !canApprove}
                  onChange={(e) => setStoreId(e.target.value === '' ? null : e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm outline-none bg-white font-medium disabled:opacity-75"
                >
                  {canApprove && <option value="">{translate('General / HQ (All Company Stores)')}</option>}
                  {activeStores.map(s => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-2">
                <label className="text-xs font-semibold text-gray-700 mb-1 block">{translate('Payment Method')}</label>
                <div className="grid grid-cols-3 gap-2">
                  {(['Cash', 'Bank', 'Mobile Money'] as const).map(method => (
                    <button
                      key={method}
                      type="button"
                      onClick={() => setPaymentMethod(method)}
                      className={`py-2 border rounded-lg text-xs font-semibold transition cursor-pointer ${
                        paymentMethod === method
                          ? 'border-brand bg-brand-light text-brand'
                          : 'border-gray-200 hover:bg-gray-50 text-gray-700'
                      }`}
                    >
                      {method}
                    </button>
                  ))}
                </div>

                {paymentMethod === 'Cash' && (
                  <div className="mt-3 p-3 rounded-xl border border-amber-200 bg-amber-50/80 flex items-start gap-3">
                    <input
                      type="checkbox"
                      id="paidFromDrawerFloat"
                      checked={paidFromDrawerFloat}
                      onChange={(e) => setPaidFromDrawerFloat(e.target.checked)}
                      className="mt-0.5 accent-amber-600 w-4 h-4 cursor-pointer rounded"
                    />
                    <label htmlFor="paidFromDrawerFloat" className="cursor-pointer text-xs text-amber-950 font-medium select-none">
                      <div className="font-bold flex items-center gap-1.5 text-amber-900">
                        <ArrowDownRight className="w-4 h-4 text-amber-600" />
                        {translate('Deduct directly from POS Register Cash Float')}
                      </div>
                      <div className="text-[11px] text-amber-800 mt-0.5 leading-relaxed">
                        {activeShiftForStore
                          ? `${translate('Connected to Active POS Shift')} #${activeShiftForStore.id} (${activeShiftForStore.username}).`
                          : translate('When an active shift is open for this store, cash is automatically deducted from the register drawer float.')}
                      </div>
                    </label>
                  </div>
                )}
              </div>

              {/* Recurring Toggle */}
              <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl border border-gray-200 bg-gray-50/70">
                <label className="flex items-center gap-2 text-xs font-bold text-gray-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isRecurring}
                    onChange={(e) => setIsRecurring(e.target.checked)}
                    className="w-4 h-4 accent-brand rounded"
                  />
                  <Repeat className="w-3.5 h-3.5 text-brand" />
                  {translate('Recurring Expense')}
                </label>
                {isRecurring && (
                  <select
                    value={recurringFrequency}
                    onChange={(e) => setRecurringFrequency(e.target.value as 'Monthly' | 'Weekly')}
                    className="px-2.5 py-1 border border-gray-300 rounded-lg text-xs font-bold bg-white outline-none"
                  >
                    <option value="Monthly">{translate('Monthly')}</option>
                    <option value="Weekly">{translate('Weekly')}</option>
                  </select>
                )}
              </div>

              <div className="md:col-span-2">
                <label className="text-xs font-semibold text-gray-700 mb-1 block">{translate('Description')}</label>
                <textarea
                  required
                  rows={2}
                  placeholder={translate('Rent payment, electricity grid token, transport cost...')}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm outline-none bg-white"
                />
              </div>

              {/* Receipt Attachment */}
              <div className="md:col-span-2 p-3.5 rounded-xl border border-gray-200 bg-gray-50/70 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Receipt className="w-4 h-4 text-brand" />
                    <label className="text-xs font-bold text-gray-800">
                      {translate('Receipt Attachment (Optional)')}
                    </label>
                  </div>
                  {receiptUrl && (
                    <button
                      type="button"
                      onClick={() => { setReceiptUrl(''); setReceiptName(''); }}
                      className="text-[11px] font-bold text-red-600 hover:underline inline-flex items-center gap-1"
                    >
                      <X className="w-3.5 h-3.5" /> {translate('Remove')}
                    </button>
                  )}
                </div>

                {receiptUrl ? (
                  <div className="flex items-center gap-3 bg-white p-2.5 rounded-lg border border-emerald-200">
                    {receiptUrl.startsWith('data:image/') || receiptUrl.startsWith('http') ? (
                      <img src={receiptUrl} alt="Receipt preview" className="w-14 h-14 object-cover rounded-md border border-gray-200" />
                    ) : (
                      <div className="w-14 h-14 rounded-md bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold">
                        <FileText className="w-6 h-6" />
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800 truncate">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span className="truncate">{receiptName || 'receipt_attached.jpg'}</span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="file"
                      ref={formFileInputRef}
                      onChange={handleFormReceiptFile}
                      accept="image/*,application/pdf"
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => formFileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-gray-700 bg-white border border-gray-300 hover:bg-gray-50 rounded-lg transition cursor-pointer shadow-2xs"
                    >
                      <Upload className="w-3.5 h-3.5 text-gray-500" />
                      {translate('Upload Receipt File')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormCameraOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-gray-700 bg-white border border-gray-300 hover:bg-gray-50 rounded-lg transition cursor-pointer shadow-2xs"
                    >
                      <Camera className="w-3.5 h-3.5 text-brand" />
                      {translate('Capture with Camera')}
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-4 border-t">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-700 hover:bg-gray-50 cursor-pointer"
              >
                {translate('Cancel')}
              </button>
              <button
                type="button"
                onClick={(e) => { (e as any).preventDefault?.(); void handleSubmit(e as any); }}
                className="px-5 py-2 bg-brand text-white rounded-lg text-sm font-semibold hover:bg-brand-hover cursor-pointer"
              >
                {translate('Save Log')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Expenses Table */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] text-left">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr className="text-[11px] font-bold text-gray-600 uppercase tracking-wider">
                <th className="px-5 py-3">{translate('Expense ID')}</th>
                <th className="px-5 py-3">{translate('Date')}</th>
                <th className="px-5 py-3">{translate('Category')}</th>
                <th className="px-5 py-3">{translate('Description')}</th>
                <th className="px-5 py-3">{translate('Store Location')}</th>
                <th className="px-5 py-3">{translate('Status')}</th>
                <th className="px-5 py-3">{translate('Payment Method')}</th>
                <th className="px-5 py-3 text-right">{translate('Amount')}</th>
                <th className="px-5 py-3 text-center">{translate('Receipt')}</th>
                <th className="px-5 py-3 w-32"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {paginatedExpenses.map((exp, expIdx) => {
                const expStatus = exp.status || 'Approved';
                return (
                  <tr key={exp.id != null ? `exp-row-${exp.id}-${expIdx}` : `exp-row-${expIdx}`} className="hover:bg-gray-50 transition-colors">
                    <td className="px-5 py-3 font-bold text-brand font-mono">
                      <div>{exp.expenseNumber}</div>
                      {exp.isRecurring && (
                        <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded mt-0.5">
                          <Repeat className="w-2.5 h-2.5" /> {exp.recurringFrequency || 'Monthly'}
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-gray-500 whitespace-nowrap">{exp.date}</td>
                    <td className="px-5 py-3">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800">
                        {translate(exp.category)}
                      </span>
                    </td>
                    <td className="px-5 py-3 font-medium text-gray-900">
                      <div>{exp.description}</div>
                      {exp.submittedBy && (
                        <div className="text-[10px] text-gray-400">{translate('By')}: {exp.submittedBy}</div>
                      )}
                    </td>
                    <td className="px-5 py-3 text-gray-600">{getStoreName(exp.storeId)}</td>
                    <td className="px-5 py-3">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        expStatus === 'Approved'
                          ? 'bg-emerald-100 text-emerald-700'
                          : expStatus === 'Pending'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-red-100 text-red-700'
                      }`}>
                        {translate(expStatus)}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-gray-600 font-medium">
                      <div className="flex flex-col">
                        <span>{exp.paymentMethod}</span>
                        {exp.paidFromDrawerFloat && (
                          <span className="text-[10px] text-amber-700 font-mono font-bold flex items-center gap-0.5 mt-0.5">
                            <ArrowDownRight className="w-3 h-3 text-amber-600" />
                            {exp.posShiftId ? `Drawer Float (#${exp.posShiftId})` : 'Drawer Float'}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-5 py-3 text-right font-bold text-gray-900">
                      {formatMoney(exp.amount, currency, exchangeRate)}
                    </td>
                    <td className="px-5 py-3 text-center whitespace-nowrap">
                      {exp.receiptUrl ? (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedExpenseForReceipt(exp);
                            setReceiptModalOpen(true);
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 transition cursor-pointer shadow-2xs"
                          title={translate('View linked receipt')}
                        >
                          <Receipt className="w-3.5 h-3.5 text-emerald-600" />
                          <span>{translate('Receipt')}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedExpenseForReceipt(exp);
                            setReceiptModalOpen(true);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-gray-500 hover:text-brand hover:border-brand/40 hover:bg-gray-50 transition border border-dashed border-gray-200 cursor-pointer"
                          title={translate('Upload/capture expense receipt')}
                        >
                          <Upload className="w-3 h-3 text-gray-400" />
                          <span>{translate('Import')}</span>
                        </button>
                      )}
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-1 justify-end">
                        {canApprove && expStatus === 'Pending' && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleApproveReject(exp, 'Approved')}
                              className="p-1 hover:bg-emerald-50 rounded text-emerald-600 cursor-pointer"
                              title={translate('Approve Expense')}
                            >
                              <ShieldCheck className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleApproveReject(exp, 'Rejected')}
                              className="p-1 hover:bg-red-50 rounded text-red-600 cursor-pointer"
                              title={translate('Reject Expense')}
                            >
                              <XCircle className="w-4 h-4" />
                            </button>
                          </>
                        )}
                        {canApprove && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleOpenEdit(exp)}
                              className="p-1 hover:bg-gray-100 rounded text-blue-600 cursor-pointer"
                              title={translate('Modify')}
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(exp.id, exp.expenseNumber)}
                              className="p-1 hover:bg-red-50 rounded text-red-600 cursor-pointer"
                              title={translate('Delete')}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredExpenses.length === 0 && (
                <tr>
                  <td colSpan={10} className="px-5 py-8 text-center text-gray-400">
                    <AlertCircle className="w-8 h-8 mx-auto mb-2 text-gray-300" />
                    {translate('No expenses logged for current store context.')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {filteredExpenses.length > 0 && (
          <div className="p-3 border-t border-gray-100 flex flex-col sm:flex-row items-center justify-between gap-3 bg-gray-50/50">
            <span className="text-xs text-gray-500 font-medium">
              Showing <span className="font-bold text-gray-800">{(activePage - 1) * EXPENSES_PAGE_SIZE + 1}</span> to <span className="font-bold text-gray-800">{Math.min(activePage * EXPENSES_PAGE_SIZE, filteredExpenses.length)}</span> of <span className="font-bold text-gray-800">{filteredExpenses.length}</span> expenses
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={activePage <= 1}
                onClick={() => setCurrentPageNum(prev => Math.max(1, prev - 1))}
                className="px-2.5 py-1 text-xs font-semibold rounded border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition"
              >
                {translate('Previous')}
              </button>
              <span className="text-xs font-bold text-gray-700 px-2">
                {activePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={activePage >= totalPages}
                onClick={() => setCurrentPageNum(prev => Math.min(totalPages, prev + 1))}
                className="px-2.5 py-1 text-xs font-semibold rounded border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition"
              >
                {translate('Next')}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Category Budgets Modal */}
      {showBudgetModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b bg-gray-50 flex items-center justify-between">
              <h3 className="font-bold text-gray-900 text-sm flex items-center gap-2">
                <Target className="w-4 h-4 text-brand" />
                {translate('Monthly Expense Budgets')} ({currency})
              </h3>
              <button type="button" onClick={() => setShowBudgetModal(false)} className="p-1 rounded hover:bg-gray-200 text-gray-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 max-h-[65vh] overflow-y-auto">
              <p className="text-xs text-gray-500">
                {translate('Set monthly spending ceilings per category. Leave blank for no limit.')}
              </p>
              {categories.map(cat => (
                <div key={cat} className="flex items-center justify-between gap-3">
                  <label className="text-xs font-bold text-gray-700">{cat}</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    placeholder="0"
                    value={budgetDraftDisplay[cat] || ''}
                    onChange={(e) => setBudgetDraftDisplay(prev => ({ ...prev, [cat]: e.target.value }))}
                    className="w-36 px-3 py-1.5 border border-gray-300 rounded-lg text-xs font-mono text-right outline-none focus:border-brand"
                  />
                </div>
              ))}
            </div>
            <div className="px-5 py-3 border-t bg-gray-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowBudgetModal(false)}
                className="px-4 py-2 border border-gray-300 rounded-lg text-xs font-bold text-gray-700 hover:bg-gray-100"
              >
                {translate('Cancel')}
              </button>
              <button
                type="button"
                onClick={handleSaveBudgets}
                className="px-4 py-2 bg-brand hover:bg-brand-hover text-white rounded-lg text-xs font-bold"
              >
                {translate('Save Budgets')}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmActionModal
        isOpen={confirmModal.isOpen}
        onClose={() => setConfirmModal(prev => ({ ...prev, isOpen: false }))}
        onConfirm={confirmModal.onConfirm}
        title={confirmModal.title}
        description={confirmModal.description}
      />

      {receiptModalOpen && selectedExpenseForReceipt && (
        <ExpenseReceiptModal
          expense={selectedExpenseForReceipt}
          isOpen={receiptModalOpen}
          onClose={() => {
            setReceiptModalOpen(false);
            setSelectedExpenseForReceipt(null);
          }}
          onSaveReceipt={handleSaveReceiptFromModal}
          onRemoveReceipt={handleRemoveReceiptFromModal}
          currency={currency}
          exchangeRate={exchangeRate}
          translate={translate}
        />
      )}

      {formCameraOpen && (
        <ReceiptCameraModal
          open={formCameraOpen}
          onClose={() => setFormCameraOpen(false)}
          onCapture={(dataUrl) => {
            setReceiptUrl(dataUrl);
            setReceiptName(`expense_camera_${Date.now()}.jpg`);
            toast.success(translate('Receipt photo captured from camera.'));
          }}
          translate={translate}
        />
      )}
    </div>
  );
}

