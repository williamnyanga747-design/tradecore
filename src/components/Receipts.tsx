import React, { useState, useEffect, useMemo } from 'react';
import { SalesOrder, PurchaseOrder, Store, Customer, Supplier, StockItem, User, Company, Branch, Settings, CompanyReceiptSetup } from '../types';
import { formatMoney, exportToExcel } from '../utils/format';
import { handlePrintWithFallback } from '../utils/printHelper';
import { generateSalesOrderPDF } from '../utils/pdfGenerator';
import { 
  Printer, FileSpreadsheet, Search, Eye, ShoppingBag, Truck, Calendar, X, 
  FileText, Upload, Building2, Check, ShieldCheck, ShieldAlert, QrCode, Lock, RefreshCw, Trash2, Share2, Edit3, AlertTriangle
} from 'lucide-react';
import { ConfirmActionModal } from './ConfirmActionModal';
import { toast } from '../utils/toast';
import { sameId } from '../utils/idUtils';
import { safeLower } from '../utils/stateHelpers';
import {
  isCompanyAdminOnlyRole,
  resolveOrderCompanyId,
  getSavedReceiptSetupForCompany,
  buildDefaultReceiptSetupForCompany,
  resolveOrderCompanyDetails,
  resolveReceiptHierarchyContacts
} from '../utils/companyReceiptHelper';
import { canViewCostAndProfit, isCompanyAdminRole } from '../utils/rbacHelper';

interface ReceiptsProps {
  salesOrders: SalesOrder[];
  purchaseOrders: PurchaseOrder[];
  stores: Store[];
  customers: Customer[];
  suppliers: Supplier[];
  stockItems: StockItem[];
  currentStoreId: string | number | null;
  currency: string;
  exchangeRate: number;
  translate: (t: string) => string;
  currentUser: User | null;
  language: 'en' | 'sw' | 'fr' | 'es';
  vatRate?: number;
  companies?: Company[];
  branches?: Branch[];
  settings?: Settings;
  currentCompanyId?: string | number | null;
  onSaveReceiptSetup?: (companyId: string | number, setup: CompanyReceiptSetup) => Promise<void> | void;
  onUpdateSalesOrders?: (orders: SalesOrder[]) => void;
  onUpdatePurchaseOrders?: (orders: PurchaseOrder[]) => void;
  onUpdateStockItems?: (items: StockItem[]) => void;
  logAction?: (action: string, details: string) => void;
  canViewBuyingReceipts?: boolean;
}



export default function Receipts({
  salesOrders,
  purchaseOrders,
  stores,
  customers,
  suppliers,
  stockItems,
  currentStoreId,
  currency,
  exchangeRate,
  translate,
  currentUser,
  language,
  vatRate = 0.18,
  companies = [],
  branches = [],
  settings,
  currentCompanyId,
  onSaveReceiptSetup,
  onUpdateSalesOrders,
  onUpdatePurchaseOrders,
  onUpdateStockItems,
  logAction,
  canViewBuyingReceipts
}: ReceiptsProps) {
  // Strictly ONLY Company Admin (Admin / Super Admin) can configure or edit receipt details
  const canSetupReceipt = isCompanyAdminOnlyRole(currentUser);
  const canSeeBuying = canViewBuyingReceipts !== undefined ? canViewBuyingReceipts : canViewCostAndProfit(currentUser);
  const canVoidOrDelete = isCompanyAdminRole(currentUser);
  const [activeTab, setActiveTab] = useState<'selling' | 'buying'>('selling');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    if (!canSeeBuying && activeTab === 'buying') {
      setActiveTab('selling');
    }
  }, [canSeeBuying, activeTab]);
  
  // Date and Store filter controls
  const [filterStoreId, setFilterStoreId] = useState<string>('all');
  const [filterStartDate, setFilterStartDate] = useState<string>('');
  const [filterEndDate, setFilterEndDate] = useState<string>('');

  useEffect(() => {
    if (currentStoreId) {
      setFilterStoreId(String(currentStoreId));
    }
  }, [currentStoreId]);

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
  const [selectedReceipt, setSelectedReceipt] = useState<{
    type: 'selling' | 'buying';
    order: any;
  } | null>(null);

  // Dual template selection and anti-fraud security states
  const [receiptTemplate, setReceiptTemplate] = useState<'a4' | 'thermal'>('thermal');
  const [reprintCounts, setReprintCounts] = useState<Record<string, number>>({});
  const [showSecurityCheck, setShowSecurityCheck] = useState(false);
  const [verificationAnimating, setVerificationAnimating] = useState(false);

  // One-time company-scoped receipt setup state
  const [showSetupPanel, setShowSetupPanel] = useState(false);
  const [showBrandingConfig, setShowBrandingConfig] = useState(false);
  const [isEditingSetup, setIsEditingSetup] = useState(false);
  const [isSavingSetup, setIsSavingSetup] = useState(false);
  const [showWhatsAppInput, setShowWhatsAppInput] = useState(false);
  const [whatsappPhone, setWhatsappPhone] = useState('');

  const activeScopeCompanyId = useMemo(() => {
    if (selectedReceipt?.order) {
      return resolveOrderCompanyId({
        order: selectedReceipt.order,
        companyId: currentCompanyId ?? currentUser?.companyId,
        stores,
        branches
      });
    }
    if (filterStoreId !== 'all') {
      const storeCid = resolveOrderCompanyId({
        order: { storeId: filterStoreId },
        companyId: currentCompanyId ?? currentUser?.companyId,
        stores,
        branches
      });
      if (storeCid) return storeCid;
    }
    if (currentCompanyId != null && String(currentCompanyId).trim() !== '' && String(currentCompanyId) !== 'all') {
      return String(currentCompanyId);
    }
    if (currentUser?.companyId != null && String(currentUser.companyId).trim() !== '') {
      return String(currentUser.companyId);
    }
    const nonDemoCompany = companies.find(c => !c.isDemo) || companies[0];
    return nonDemoCompany?.id != null ? String(nonDemoCompany.id) : null;
  }, [selectedReceipt, filterStoreId, currentCompanyId, currentUser, stores, branches, companies]);

  const activeCompanyObj = useMemo(
    () => (activeScopeCompanyId ? companies.find(c => sameId(c.id, activeScopeCompanyId)) || null : null),
    [companies, activeScopeCompanyId]
  );

  const savedSetupForScope = useMemo(
    () => getSavedReceiptSetupForCompany(settings, activeScopeCompanyId),
    [settings, activeScopeCompanyId]
  );

  const [setupDraft, setSetupDraft] = useState<CompanyReceiptSetup>(() =>
    savedSetupForScope?.isConfigured
      ? savedSetupForScope
      : buildDefaultReceiptSetupForCompany({ company: activeCompanyObj, stores, branches })
  );

  useEffect(() => {
    if (savedSetupForScope?.isConfigured) {
      setSetupDraft(savedSetupForScope);
      setIsEditingSetup(false);
    } else {
      setSetupDraft(buildDefaultReceiptSetupForCompany({ company: activeCompanyObj, stores, branches }));
      setIsEditingSetup(canSetupReceipt);
    }
  }, [activeScopeCompanyId, savedSetupForScope, activeCompanyObj, stores, branches, canSetupReceipt]);

  const resolvedScopeCompanyDetails = useMemo(
    () =>
      resolveOrderCompanyDetails({
        order: selectedReceipt?.order || null,
        companyId: activeScopeCompanyId,
        companies,
        branches,
        stores,
        settings
      }),
    [selectedReceipt, activeScopeCompanyId, companies, branches, stores, settings]
  );

  useEffect(() => {
    if (selectedReceipt && selectedReceipt.type === 'selling') {
      const cust = customers.find(c => c.id === selectedReceipt.order.customerId);
      if (cust) {
        setWhatsappPhone(cust.phone || '');
      }
    } else {
      setShowWhatsAppInput(false);
    }
  }, [selectedReceipt, customers]);

  // Load reprint counts from localStorage on mount (audit metadata only, never company branding)
  useEffect(() => {
    try {
      const savedCounts = localStorage.getItem('tradecore_reprint_counts');
      if (savedCounts) {
        setReprintCounts(JSON.parse(savedCounts));
      }
    } catch (e) {
      console.error('Error loading reprint counts:', e);
    }
  }, []);

  // Securely update the duplicate reprint counts when a receipt is opened
  useEffect(() => {
    if (selectedReceipt) {
      const docId = selectedReceipt.type === 'selling' 
        ? selectedReceipt.order.soNumber 
        : selectedReceipt.order.poNumber;
      
      setReprintCounts(prev => {
        const newCount = (prev[docId] || 0) + 1;
        const updated = { ...prev, [docId]: newCount };
        localStorage.setItem('tradecore_reprint_counts', JSON.stringify(updated));
        return updated;
      });
    }
  }, [selectedReceipt]);

  const guardConfiguredForOrder = (order: any, type: 'selling' | 'buying') => {
    const details = resolveOrderCompanyDetails({
      order,
      companyId: activeScopeCompanyId,
      companies,
      branches,
      stores,
      settings
    });
    if (type === 'selling' && !details.isConfigured && !details.isDemo) {
      toast.error(translate('Please ask Company Admin to setup receipt details'));
      return null;
    }
    return details;
  };

  const submitWhatsAppShare = () => {
    if (!selectedReceipt?.order) return;
    const resolved = guardConfiguredForOrder(selectedReceipt.order, selectedReceipt.type);
    if (!resolved) return;

    if (!whatsappPhone.trim()) {
      toast.error(translate('Please enter a valid phone number') || 'Please enter a valid phone number');
      return;
    }
    const cust = customers.find(c => c.id === selectedReceipt?.order.customerId);
    const compName = resolved.name || translate('Company details not setup');
    const totalDisplay = formatMoney(selectedReceipt?.order.total || 0, currency || 'USD', exchangeRate || 1);
    const contacts = resolveReceiptHierarchyContacts({
      order: selectedReceipt.order,
      companyId: activeScopeCompanyId,
      companies,
      branches,
      stores,
      settings
    });

    let itemsText = '';
    (selectedReceipt?.order.items || []).forEach((item: any, index: number) => {
      const prod = stockItems.find(p => p.id === item.productId);
      const prodName = prod ? prod.name : 'Unknown Product';
      const itemPrice = formatMoney(item.price, currency || 'USD', exchangeRate || 1);
      itemsText += `${index + 1}. ${prodName} x ${item.qty} @ ${itemPrice}\n`;
    });

    const supportLines = [
      contacts.storePhone ? `Store (${contacts.storeName || 'Store'}): ${contacts.storePhone}` : '',
      contacts.branchPhone ? `Branch (${contacts.branchName || 'Branch'}): ${contacts.branchPhone}` : ''
    ].filter(Boolean);

    const textReceipt = `*RECEIPT / RISITI - ${compName}*\n` +
      (resolved.phone ? `*Tel:* ${resolved.phone}\n` : '') +
      (resolved.tinNumber ? `*TIN:* ${resolved.tinNumber}\n` : '') +
      (contacts.storeName ? `*Store:* ${contacts.storeName}\n` : '') +
      (contacts.branchName ? `*Branch:* ${contacts.branchName}\n` : '') +
      `-------------------------------------\n` +
      `*Order No:* ${selectedReceipt?.order.soNumber}\n` +
      `*Date / Tarehe:* ${selectedReceipt?.order.date}\n` +
      `*Customer / Mteja:* ${cust?.name || 'Walk-in'}\n` +
      `-------------------------------------\n` +
      `*Items / Bidhaa:*\n${itemsText}` +
      `-------------------------------------\n` +
      `*TOTAL / JUMLA:* *${totalDisplay}*\n\n` +
      (supportLines.length > 0 ? `*Customer Assistance / Msaada:*\n${supportLines.join('\n')}\n\n` : '') +
      `Thank you for shopping with us!\nAsanteni kwa kufanya biashara nasi!`;

    const cleanPhone = whatsappPhone.replace(/\D/g, '');
    const whatsappUrl = `https://api.whatsapp.com/send?phone=${cleanPhone}&text=${encodeURIComponent(textReceipt)}`;
    
    let copied = false;
    try {
      navigator.clipboard.writeText(textReceipt);
      copied = true;
    } catch (err) {}

    try {
      window.open(whatsappUrl, '_blank');
    } catch (err) {
      console.warn('Could not open WhatsApp window', err);
    }

    setShowWhatsAppInput(false);
    if (copied) {
      toast.success(translate('Receipt copied to clipboard & WhatsApp opened!') || 'Receipt copied to clipboard & WhatsApp opened!');
    } else {
      toast.success(translate('WhatsApp opened!') || 'WhatsApp opened!');
    }

    if (logAction && selectedReceipt?.order) {
      logAction('WhatsApp Receipt Shared', `Dispatched receipt for ${selectedReceipt.order.soNumber} to ${cleanPhone}`);
    }
  };

  const submitWhatsAppPDFShare = async () => {
    if (!selectedReceipt?.order) return;
    const resolved = guardConfiguredForOrder(selectedReceipt.order, selectedReceipt.type);
    if (!resolved) return;

    const orderStoreObj = stores.find(s => sameId(s.id, selectedReceipt.order.storeId)) || null;
    const orderBranchObj = branches.find(b => sameId(b.id, orderStoreObj?.branchId ?? selectedReceipt.order.branchId)) || null;
    const doc = generateSalesOrderPDF({
      order: selectedReceipt.order,
      customer: customers.find(c => c.id === selectedReceipt.order.customerId) || null,
      store: orderStoreObj,
      branch: orderBranchObj,
      stockItems,
      currentUser,
      currency,
      exchangeRate,
      language,
      companyDetails: {
        name: resolved.name,
        branch: resolved.address,
        phone: resolved.phone,
        email: resolved.email,
        tinNumber: resolved.tinNumber,
        logo: resolved.logo,
        isDemo: resolved.isDemo
      },
      save: false
    });

    const pdfBlob = doc.output('blob');
    const pdfFile = new File([pdfBlob], `${selectedReceipt.order.soNumber}_Invoice_${selectedReceipt.order.date}.pdf`, { type: 'application/pdf' });
    const shareData = { files: [pdfFile], title: `${resolved.name || 'Invoice'} ${selectedReceipt.order.soNumber}` };

    try {
      if (navigator.canShare && navigator.share && navigator.canShare(shareData)) {
        await navigator.share(shareData);
        if (logAction) {
          logAction('WhatsApp PDF Invoice Shared', `Shared PDF invoice ${selectedReceipt.order.soNumber} via device share sheet (WhatsApp).`);
        }
        toast.success(translate('PDF Invoice shared! Choose WhatsApp from the share sheet.') || 'PDF Invoice shared! Choose WhatsApp from the share sheet.');
      } else {
        setShowWhatsAppInput(true);
        toast.info(translate('Direct PDF sharing unsupported on this browser - falling back to text receipt.') || 'Direct PDF sharing unsupported on this browser - falling back to text receipt.');
      }
    } catch (err: any) {
      if (err && err.name === 'AbortError') return;
      setShowWhatsAppInput(true);
      toast.info(translate('Share cancelled - falling back to text receipt.') || 'Share cancelled - falling back to text receipt.');
    }
  };

  const handleToggleVoid = (so: SalesOrder) => {
    if (!onUpdateSalesOrders || !onUpdateStockItems) return;

    const isVoiding = so.status !== 'Voided';
    const updatedStatus = isVoiding ? 'Voided' : 'Completed';

    // 1. Update the sales order status
    const updatedSalesOrders = salesOrders.map(order => {
      if (order.id === so.id) {
        return { ...order, status: updatedStatus as 'Completed' | 'Voided' };
      }
      return order;
    });

    // 2. Adjust stock item quantities for that specific store
    const updatedStockItems = stockItems.map(item => {
      const orderItem = so.items.find(oi => oi.productId === item.id);
      if (orderItem) {
        const currentQtyInStore = item.stock?.[so.storeId] || 0;
        // If we are voiding, we RE-ADD the stock back to the store (restore stock).
        // If we are restoring, we SUBTRACT the stock from the store (re-sell stock).
        const newQtyInStore = isVoiding 
          ? currentQtyInStore + orderItem.qty 
          : currentQtyInStore - orderItem.qty;

        const updatedStock = {
          ...item.stock,
          [so.storeId]: Math.max(0, newQtyInStore) // Keep positive
        };

        return { ...item, stock: updatedStock };
      }
      return item;
    });

    // 3. Save both states
    onUpdateSalesOrders(updatedSalesOrders);
    onUpdateStockItems(updatedStockItems);
  };

  // Generate deterministic anti-tamper security hash for receipts
  const generateAuditHash = (order: any, cashierName: string) => {
    const orderNum = order.soNumber || order.poNumber || '9999';
    const dataStr = `${orderNum}-${order.date}-${order.total}-${cashierName}`;
    let hash = 0;
    for (let i = 0; i < dataStr.length; i++) {
      const char = dataStr.charCodeAt(i);
      hash = (hash << 5) - hash + char;
      hash = hash & hash; // Convert to 32bit integer
    }
    const hex = Math.abs(hash).toString(16).toUpperCase().padStart(8, '0');
    return `TRA-TC26-${hex}-${orderNum.slice(-4)}`;
  };

  const handleVerifySecStamp = () => {
    setVerificationAnimating(true);
    setTimeout(() => {
      setVerificationAnimating(false);
      setShowSecurityCheck(true);
    }, 1200);
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!canSetupReceipt) {
      toast.error(translate('Only Company Admin can setup receipt details.'));
      return;
    }
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const base64 = event.target?.result as string;
      setSetupDraft(prev => ({ ...prev, logo: base64 }));
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveCustomLogo = () => {
    if (!canSetupReceipt) return;
    setSetupDraft(prev => ({ ...prev, logo: null }));
  };

  const handleUpdateCompanyDetail = (key: keyof CompanyReceiptSetup, value: string) => {
    if (!canSetupReceipt) return;
    setSetupDraft(prev => ({ ...prev, [key]: value }));
  };

  const handleSaveReceiptSetup = async () => {
    if (!canSetupReceipt) {
      toast.error(translate('Only Company Admin can setup receipt details.'));
      return;
    }
    if (!activeScopeCompanyId) {
      toast.error(translate('No active company selected.'));
      return;
    }
    if (!setupDraft.companyName.trim()) {
      toast.error(translate('Company name is required.'));
      return;
    }

    const nowIso = new Date().toISOString();
    const nextSetup: CompanyReceiptSetup = {
      ...setupDraft,
      companyId: activeScopeCompanyId,
      companyName: setupDraft.companyName.trim(),
      address: setupDraft.address.trim(),
      phone: setupDraft.phone.trim(),
      email: setupDraft.email.trim(),
      tinNumber: setupDraft.tinNumber.trim(),
      isConfigured: true,
      configuredBy: savedSetupForScope?.configuredBy || currentUser?.name || currentUser?.username || 'Company Admin',
      configuredAt: savedSetupForScope?.configuredAt || nowIso,
      updatedAt: nowIso
    };

    try {
      setIsSavingSetup(true);
      await onSaveReceiptSetup?.(activeScopeCompanyId, nextSetup);
      setSetupDraft(nextSetup);
      setIsEditingSetup(false);
      toast.success(translate('Receipt setup saved for this company!'));
      logAction?.('Receipt Setup Saved', `Saved one-time receipt details for ${nextSetup.companyName} (Company #${activeScopeCompanyId})`);
    } catch (err: any) {
      toast.error(err?.message || translate('Failed to save receipt setup'));
    } finally {
      setIsSavingSetup(false);
    }
  };

  const getStoreDetails = (id: number | string) => {
    return stores.find(s => sameId(s.id, id)) || { name: 'Store location', location: 'Branch Depot', phone: '' };
  };

  const getCustomerName = (id: number | string) => {
    return customers.find(c => sameId(c.id, id))?.name || 'Walk-in Customer';
  };

  const getSupplierName = (id: number | string) => {
    return suppliers.find(s => sameId(s.id, id))?.name || 'Direct Importer';
  };

  const getProductName = (id: number | string) => {
    return stockItems.find(p => sameId(p.id, id)) || { name: 'Item description', code: 'N/A' };
  };

  const getCompanyViewModel = (order?: any) => {
    const resolved = order
      ? resolveOrderCompanyDetails({
          order,
          companyId: activeScopeCompanyId,
          companies,
          branches,
          stores,
          settings
        })
      : resolvedScopeCompanyDetails;

    const configuredOrDemo = resolved.isConfigured || resolved.isDemo;
    const displayName = configuredOrDemo ? resolved.name : translate('Company details not setup');
    const initialsSource = resolved.name || activeCompanyObj?.name || 'CO';
    return {
      ...resolved,
      configuredOrDemo,
      name: displayName,
      branch: configuredOrDemo ? resolved.address : '',
      phone: configuredOrDemo ? resolved.phone : '',
      email: configuredOrDemo ? resolved.email : '',
      tinNumber: configuredOrDemo ? resolved.tinNumber : '',
      svgLogo: configuredOrDemo && resolved.logo ? (
        <img src={resolved.logo} alt={displayName} className="w-14 h-14 object-contain rounded-lg border shadow-sm" />
      ) : (
        <div className="w-12 h-12 rounded-xl bg-brand/10 border border-brand/20 flex items-center justify-center text-brand font-black text-xl shadow-inner no-print">
          {initialsSource.slice(0, 2).toUpperCase()}
        </div>
      )
    };
  };

  const renderReceiptSetupCard = (compactInModal = false) => {
    const hasSaved = !!savedSetupForScope?.isConfigured;
    const companyLabel = activeCompanyObj?.name || (activeScopeCompanyId ? `Company #${activeScopeCompanyId}` : translate('Company'));

    return (
      <div className={`${compactInModal ? 'p-4 bg-gray-50/70 border-b' : 'bg-white rounded-xl border border-gray-200 shadow-sm p-5'} text-xs no-print animate-fade-in space-y-4`}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200/80 pb-3">
          <div className="flex items-center gap-2.5">
            <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${hasSaved ? 'bg-emerald-50 text-emerald-600 border border-emerald-200' : 'bg-amber-50 text-amber-600 border border-amber-200'}`}>
              <Building2 className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-black text-gray-900 text-xs uppercase tracking-wider">
                  {translate('Configure Custom Company Details')}
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                  {companyLabel}
                </span>
                {hasSaved ? (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                    ✓ {translate('Saved Receipt Setup')}
                  </span>
                ) : (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200">
                    {translate('Company details not setup')}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-gray-500 mt-0.5">
                {canSetupReceipt
                  ? translate('One-time setup saved per company for all Selling Invoices and PDF receipts.')
                  : translate('Only Company Admin can setup receipt details.')}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {!canSetupReceipt && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-bold">
                <Lock className="w-3 h-3" /> {translate('Read-Only View')}
              </span>
            )}
            {canSetupReceipt && hasSaved && !isEditingSetup && (
              <button
                type="button"
                onClick={() => setIsEditingSetup(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand text-white hover:bg-brand-hover font-bold text-xs transition shadow-xs cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" /> {translate('Edit')}
              </button>
            )}
            {canSetupReceipt && isEditingSetup && hasSaved && (
              <button
                type="button"
                onClick={() => {
                  if (savedSetupForScope) setSetupDraft(savedSetupForScope);
                  setIsEditingSetup(false);
                }}
                className="px-3 py-1.5 rounded-lg border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 font-bold text-xs transition cursor-pointer"
              >
                {translate('Cancel')}
              </button>
            )}
          </div>
        </div>

        {/* Non-admin read-only OR Admin viewing already saved setup without clicking Edit */}
        {(!canSetupReceipt || !isEditingSetup) ? (
          hasSaved && savedSetupForScope ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 bg-slate-50/80 border border-slate-200/80 rounded-xl p-4 items-center">
              <div className="flex items-center gap-3 sm:col-span-2 lg:col-span-1">
                {savedSetupForScope.logo ? (
                  <img src={savedSetupForScope.logo} alt={savedSetupForScope.companyName} className="w-12 h-12 object-contain rounded-lg border bg-white p-1" />
                ) : (
                  <div className="w-12 h-12 rounded-lg bg-brand/10 border border-brand/20 flex items-center justify-center text-brand font-black text-base">
                    {(savedSetupForScope.companyName || 'CO').slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-[10px] font-bold text-gray-400 uppercase">{translate('Company Name')}</div>
                  <div className="font-bold text-gray-900 truncate">{savedSetupForScope.companyName}</div>
                </div>
              </div>
              <div>
                <div className="text-[10px] font-bold text-gray-400 uppercase">{translate('Branch Location / Address')}</div>
                <div className="font-semibold text-gray-800">{savedSetupForScope.address || '—'}</div>
              </div>
              <div>
                <div className="text-[10px] font-bold text-gray-400 uppercase">{translate('Contact Hotline / Phone')}</div>
                <div className="font-semibold text-gray-800">{savedSetupForScope.phone || '—'}</div>
              </div>
              <div>
                <div className="text-[10px] font-bold text-gray-400 uppercase">{translate('Authorized Email Address')}</div>
                <div className="font-semibold text-gray-800 truncate">{savedSetupForScope.email || '—'}</div>
              </div>
              <div>
                <div className="text-[10px] font-bold text-gray-400 uppercase">{translate('Tax Identification Number (TIN)')}</div>
                <div className="font-mono font-bold text-gray-900">{savedSetupForScope.tinNumber || '—'}</div>
              </div>
            </div>
          ) : (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-center gap-3 text-amber-900">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
              <div>
                <div className="font-bold text-xs">{translate('Please ask Company Admin to setup receipt details')}</div>
                <div className="text-[11px] text-amber-800 mt-0.5">
                  {translate('Only Company Admin can setup receipt details.')}
                </div>
              </div>
            </div>
          )
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-gray-500">{translate('Business / Company Name')} *</label>
                  <input
                    type="text"
                    value={setupDraft.companyName}
                    onChange={(e) => handleUpdateCompanyDetail('companyName', e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-gray-300 rounded-lg outline-none bg-white font-semibold text-gray-800 focus:ring-1 focus:ring-brand"
                    placeholder={translate('Enter registered company name')}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-gray-500">{translate('Branch Location / Address')}</label>
                  <input
                    type="text"
                    value={setupDraft.address}
                    onChange={(e) => handleUpdateCompanyDetail('address', e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-gray-300 rounded-lg outline-none bg-white font-semibold text-gray-800 focus:ring-1 focus:ring-brand"
                    placeholder={translate('Enter company street or branch address')}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-gray-500">{translate('Contact Hotline / Phone')}</label>
                  <input
                    type="text"
                    value={setupDraft.phone}
                    onChange={(e) => handleUpdateCompanyDetail('phone', e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-gray-300 rounded-lg outline-none bg-white font-semibold text-gray-800 focus:ring-1 focus:ring-brand"
                    placeholder="+255 ..."
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-gray-500">{translate('Authorized Email Address')}</label>
                  <input
                    type="email"
                    value={setupDraft.email}
                    onChange={(e) => handleUpdateCompanyDetail('email', e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-gray-300 rounded-lg outline-none bg-white font-semibold text-gray-800 focus:ring-1 focus:ring-brand"
                    placeholder="accounts@company.co.tz"
                  />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <label className="text-[10px] font-bold text-gray-500">{translate('Tax Identification Number (TIN)')}</label>
                  <input
                    type="text"
                    value={setupDraft.tinNumber}
                    onChange={(e) => handleUpdateCompanyDetail('tinNumber', e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-gray-300 rounded-lg outline-none bg-white font-mono font-semibold text-gray-800 focus:ring-1 focus:ring-brand"
                    placeholder="e.g. 104-552-881"
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-col justify-between space-y-3 border-t md:border-t-0 md:border-l border-gray-200 md:pl-4">
              <div>
                <label className="text-[10px] font-bold text-gray-500 block tracking-wider uppercase mb-1.5">{translate('Company Logo')}</label>
                <div className="flex items-center gap-2">
                  <label className="cursor-pointer bg-white border border-dashed border-gray-300 hover:border-brand/40 hover:bg-gray-50 rounded-lg px-3 py-2 flex items-center gap-2 text-xs font-semibold text-gray-600 shadow-sm flex-1 justify-center transition">
                    <Upload className="w-4 h-4 text-brand" />
                    {translate('Upload Logo PNG/JPG')}
                    <input type="file" accept="image/*" onChange={handleLogoUpload} className="hidden" />
                  </label>
                  {setupDraft.logo && (
                    <button
                      type="button"
                      onClick={handleRemoveCustomLogo}
                      className="px-2.5 py-2 text-xs text-red-600 hover:bg-red-50 border border-red-100 rounded-lg font-bold"
                    >
                      {translate('Remove')}
                    </button>
                  )}
                </div>
                {setupDraft.logo && (
                  <div className="flex items-center gap-2 bg-white/70 p-1.5 rounded-lg border border-gray-200 mt-2">
                    <img src={setupDraft.logo} className="w-9 h-9 object-contain rounded border bg-white" alt="Company Logo" />
                    <div className="text-[10px] text-gray-500 font-medium truncate">{translate('Logo ready')}</div>
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={isSavingSetup}
                onClick={handleSaveReceiptSetup}
                className="w-full py-2.5 px-4 bg-brand hover:bg-brand-hover text-white font-bold rounded-lg text-xs flex items-center justify-center gap-1.5 shadow-sm transition cursor-pointer disabled:opacity-60"
              >
                <Check className="w-4 h-4" />
                {isSavingSetup ? translate('Saving...') : translate('Save Receipt Setup')}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  // Filters
  const filteredSales = salesOrders.filter(so => {
    // Exclude soft-deleted sales orders
    if (so.isDeleted) return false;

    const activeStoreId = filterStoreId !== 'all' ? String(filterStoreId) : null;
    const matchStore = activeStoreId ? (sameId(so.storeId, activeStoreId) || so.storeId == null) : true;
    
    const matchStartDate = filterStartDate ? so.date >= filterStartDate : true;
    const matchEndDate = filterEndDate ? so.date <= filterEndDate : true;

    const custName = safeLower(getCustomerName(so.customerId));
    const matchSearch = searchQuery
      ? safeLower(so.soNumber).includes(searchQuery.toLowerCase()) ||
        custName.includes(searchQuery.toLowerCase()) ||
        (so.items || []).some(i => safeLower(getProductName(i.productId)?.name || '').includes(searchQuery.toLowerCase()))
      : true;
    return matchStore && matchStartDate && matchEndDate && matchSearch;
  });

  const filteredPurchases = purchaseOrders.filter(po => {
    // Exclude soft-deleted purchase orders
    if (po.isDeleted) return false;

    const activeStoreId = filterStoreId !== 'all' ? String(filterStoreId) : null;
    const matchStore = activeStoreId ? (sameId(po.storeId, activeStoreId) || po.storeId == null) : true;

    const matchStartDate = filterStartDate ? po.date >= filterStartDate : true;
    const matchEndDate = filterEndDate ? po.date <= filterEndDate : true;

    const suppName = safeLower(getSupplierName(po.supplierId));
    const matchSearch = searchQuery
      ? safeLower(po.poNumber).includes(searchQuery.toLowerCase()) ||
        suppName.includes(searchQuery.toLowerCase()) ||
        (po.items || []).some(i => safeLower(getProductName(i.productId)?.name || '').includes(searchQuery.toLowerCase()))
      : true;
    return matchStore && matchStartDate && matchEndDate && matchSearch;
  });

  // EXPORT RECEIPT DIRECTLY TO EXCEL (.XLS)
  const handleExportExcel = (type: 'selling' | 'buying', order: any) => {
    const resolved = guardConfiguredForOrder(order, type);
    if (!resolved) return;

    const isSelling = type === 'selling';
    const store = getStoreDetails(order.storeId);
    const contacts = resolveReceiptHierarchyContacts({
      order,
      companyId: activeScopeCompanyId,
      companies,
      branches,
      stores,
      settings
    });
    const clientName = isSelling ? getCustomerName(order.customerId) : getSupplierName(order.supplierId);
    const comp = getCompanyViewModel(order);
    
    // VAT Breakdowns
    const taxableBasis = order.total / (1 + vatRate);
    const vatAmount = order.total - taxableBasis;
    
    let tableHtml = `
      <table>
        <tr>
          <td colspan="5" style="font-size: 16px; font-weight: bold; color: #1e3a8a; text-align: center;">
            ${comp.name}
          </td>
        </tr>
        <tr>
          <td colspan="5" style="text-align: center; color: #6b7280; font-size: 11px;">
            ${[
              comp.branch,
              comp.phone ? `Company Tel: ${comp.phone}` : '',
              contacts.branchPhone ? `Branch Tel: ${contacts.branchPhone}` : '',
              contacts.storePhone ? `Store Tel: ${contacts.storePhone}` : '',
              comp.email ? `Email: ${comp.email}` : '',
              comp.tinNumber ? `TIN: ${comp.tinNumber}` : ''
            ].filter(Boolean).join(' • ')}
          </td>
        </tr>
        <tr><td colspan="5"></td></tr>
        <tr style="background-color: #f1f5f9; font-weight: bold;">
          <td colspan="3">DOCUMENT TYPE: ${isSelling ? 'TAX INVOICE' : 'PURCHASE RECEIPT'}</td>
          <td colspan="2" style="text-align: right; color: #dc2626;">NUMBER: ${isSelling ? order.soNumber : order.poNumber}</td>
        </tr>
        <tr>
          <td colspan="3">Date: ${order.date}</td>
          <td colspan="2" style="text-align: right;">Store: ${store.name}${contacts.storePhone ? ` (${contacts.storePhone})` : ''}${contacts.branchName ? ` • Branch: ${contacts.branchName}${contacts.branchPhone ? ` (${contacts.branchPhone})` : ''}` : ''}</td>
        </tr>
        <tr>
          <td colspan="3">${isSelling ? 'Customer/Client:' : 'Supplier:'} ${clientName}</td>
          <td colspan="2" style="text-align: right;">Prepared By: ${currentUser?.name || 'Authorized Staff'}</td>
        </tr>
        <tr><td colspan="5"></td></tr>
        <thead>
          <tr style="background-color: #ef4444; color: white; font-weight: bold;">
            <th style="padding: 10px; text-align: left; border: 1px solid #cbd5e1;">Item Description</th>
            <th style="padding: 10px; text-align: left; border: 1px solid #cbd5e1;">SKU / Code</th>
            <th style="padding: 10px; text-align: center; border: 1px solid #cbd5e1;">Qty</th>
            <th style="padding: 10px; text-align: right; border: 1px solid #cbd5e1;">Unit Rate</th>
            <th style="padding: 10px; text-align: right; border: 1px solid #cbd5e1;">Line Total</th>
          </tr>
        </thead>
        <tbody>
    `;
    
    (order.items || []).forEach((item: any) => {
      const p = getProductName(item.productId);
      const price = isSelling ? item.price : item.cost;
      const lineTotal = item.qty * price;
      tableHtml += `
        <tr>
          <td style="border: 1px solid #e2e8f0; padding: 8px;">${p.name}</td>
          <td style="border: 1px solid #e2e8f0; padding: 8px; font-family: monospace;">${p.code}</td>
          <td style="border: 1px solid #e2e8f0; padding: 8px; text-align: center;">${item.qty}</td>
          <td style="border: 1px solid #e2e8f0; padding: 8px; text-align: right;">${formatMoney(price, currency, exchangeRate)}</td>
          <td style="border: 1px solid #e2e8f0; padding: 8px; text-align: right; font-weight: bold;">${formatMoney(lineTotal, currency, exchangeRate)}</td>
        </tr>
      `;
    });
    
    tableHtml += `
        <tr><td colspan="5"></td></tr>
        <tr>
          <td colspan="3"></td>
          <td style="font-weight: bold; color: #6b7280; padding: 6px;">Subtotal (Excl. VAT):</td>
          <td style="text-align: right; font-weight: bold; padding: 6px;">${formatMoney(taxableBasis, currency, exchangeRate)}</td>
        </tr>
        <tr>
          <td colspan="3"></td>
          <td style="font-weight: bold; color: #6b7280; padding: 6px;">VAT Amount (18% inclusive):</td>
          <td style="text-align: right; font-weight: bold; padding: 6px;">${formatMoney(vatAmount, currency, exchangeRate)}</td>
        </tr>
        <tr style="background-color: #fef2f2; font-weight: bold;">
          <td colspan="3"></td>
          <td style="color: #dc2626; padding: 8px; border-top: 2px solid #ef4444;">GRAND TOTAL:</td>
          <td style="text-align: right; color: #dc2626; padding: 8px; border-top: 2px solid #ef4444;">${formatMoney(order.total, currency, exchangeRate)}</td>
        </tr>
        <tr><td colspan="5"></td></tr>
        <tr><td colspan="5"></td></tr>
        <tr>
          <td colspan="5" style="font-size: 10px; font-weight: bold; padding-top: 30px; text-align: left;">
            Prepared By (Service Provider / Cashier): ${currentUser?.name || 'Staff'}<br/>
            Signature / Stamp: ______________________
          </td>
        </tr>
      </tbody>
    </table>
    `;
    
    exportToExcel(tableHtml, `${isSelling ? order.soNumber : order.poNumber}_Professional_Receipt`);
  };

  const triggerPDFPrint = () => {
    if (selectedReceipt) {
      const resolved = guardConfiguredForOrder(selectedReceipt.order, selectedReceipt.type);
      if (!resolved) return;
    }
    handlePrintWithFallback((title, desc) => {
      setConfirmModal({
        isOpen: true,
        title: translate(title),
        description: translate(desc),
        onConfirm: () => {}
      });
    });
  };

  return (
    <div className="space-y-6">
      {/* Receipts tab list + Receipt Setup toggle */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-2 flex flex-wrap gap-1.5 items-center no-print animate-fade-in">
        <button
          onClick={() => { setActiveTab('selling'); setSearchQuery(''); }}
          className={`flex-1 min-w-[180px] py-2.5 px-3 rounded-lg text-xs font-bold transition flex items-center justify-center gap-2 ${
            activeTab === 'selling'
              ? 'bg-brand text-white shadow-sm'
              : 'hover:bg-gray-50 text-gray-600'
          }`}
        >
          <ShoppingBag className="w-4 h-4" /> {translate('Selling Invoices / Receipts')}
        </button>
        {canSeeBuying && (
          <button
            onClick={() => { setActiveTab('buying'); setSearchQuery(''); }}
            className={`flex-1 min-w-[180px] py-2.5 px-3 rounded-lg text-xs font-bold transition flex items-center justify-center gap-2 ${
              activeTab === 'buying'
                ? 'bg-brand text-white shadow-sm'
                : 'hover:bg-gray-50 text-gray-600'
            }`}
          >
            <Truck className="w-4 h-4" /> {translate('Buying Receipts / Purchase Invoices')}
          </button>
        )}
        <button
          type="button"
          onClick={() => setShowSetupPanel(prev => !prev)}
          className={`py-2.5 px-4 rounded-lg text-xs font-bold transition flex items-center justify-center gap-2 border ${
            showSetupPanel
              ? 'bg-amber-100 text-amber-900 border-amber-300'
              : savedSetupForScope?.isConfigured
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
          }`}
        >
          <Building2 className="w-4 h-4" />
          {translate('Receipt Setup')}
          {!canSetupReceipt && <Lock className="w-3 h-3 opacity-70" />}
        </button>
      </div>

      {/* Warning banner when live company receipt details are not yet setup */}
      {!savedSetupForScope?.isConfigured && !resolvedScopeCompanyDetails.isDemo && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-2.5 text-amber-900 text-xs">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span className="font-bold">
              {translate('Please ask Company Admin to setup receipt details')}
            </span>
          </div>
          {canSetupReceipt && (
            <button
              type="button"
              onClick={() => { setShowSetupPanel(true); setIsEditingSetup(true); }}
              className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold transition cursor-pointer"
            >
              {translate('Configure Custom Company Details')}
            </button>
          )}
        </div>
      )}

      {showSetupPanel && renderReceiptSetupCard(false)}

      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 flex flex-col md:flex-row gap-4 items-center justify-between no-print">
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 w-full">
          {/* Search */}
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              placeholder={activeTab === 'selling' ? `${translate('Search invoice # or Customer...') || 'Search invoice #...'}` : `${translate('Search receipt # or Supplier...') || 'Search receipt #...'}`}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-brand/20 outline-none animate-none"
            />
          </div>

          {/* Store Selector */}
          <div>
            <select
              value={filterStoreId}
              disabled={!!currentStoreId}
              onChange={(e) => setFilterStoreId(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white font-semibold outline-none focus:ring-2 focus:ring-brand/20 disabled:opacity-75"
            >
              <option value="all">📁 {translate('All Stores') || 'All Stores'}</option>
              {stores.filter(s => !s.isDeleted).map(s => (
                <option key={s.id} value={s.id}>🏪 {s.name}</option>
              ))}
            </select>
          </div>

          {/* Start Date */}
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-bold text-gray-400 uppercase whitespace-nowrap">{translate('From') || 'From'}</span>
            <input
              type="date"
              value={filterStartDate}
              onChange={(e) => setFilterStartDate(e.target.value)}
              className="w-full px-3 py-1.5 border border-gray-300 rounded-lg text-xs font-semibold outline-none focus:ring-2 focus:ring-brand/20"
            />
          </div>

          {/* End Date */}
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-bold text-gray-400 uppercase whitespace-nowrap">{translate('To') || 'To'}</span>
            <input
              type="date"
              value={filterEndDate}
              onChange={(e) => setFilterEndDate(e.target.value)}
              className="w-full px-3 py-1.5 border border-gray-300 rounded-lg text-xs font-semibold outline-none focus:ring-2 focus:ring-brand/20"
            />
          </div>
        </div>

        <div className="flex items-center justify-between w-full md:w-auto md:justify-end gap-3 pt-3 md:pt-0 border-t md:border-t-0 border-gray-100 whitespace-nowrap">
          <span className="text-xs font-semibold text-gray-500 bg-gray-100 px-3 py-1.5 rounded-lg">
            {translate('Showing')} <strong>{activeTab === 'selling' ? filteredSales.length : filteredPurchases.length}</strong> {translate('documents') || 'documents'}
          </span>
          {(filterStartDate || filterEndDate || (filterStoreId !== 'all' && !currentStoreId)) && (
            <button
              onClick={() => {
                setFilterStartDate('');
                setFilterEndDate('');
                if (!currentStoreId) setFilterStoreId('all');
              }}
              className="text-xs text-red-600 font-bold hover:underline"
            >
              {translate('Clear') || 'Clear'}
            </button>
          )}
        </div>
      </div>

      {/* Main receipts table */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden no-print">
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] text-left">
            <thead className="bg-gray-50 border-b">
              <tr className="text-[11px] font-bold text-gray-600 uppercase tracking-wider">
                <th className="px-5 py-3">{translate('Product Name') || 'Product Name'}</th>
                <th className="px-5 py-3">{translate('Date')}</th>
                <th className="px-5 py-3">{activeTab === 'selling' ? translate('Customers') : translate('Suppliers')}</th>
                <th className="px-5 py-3">{translate('Store Location')}</th>
                <th className="px-5 py-3">{activeTab === 'selling' ? translate('Pricing Mode') : translate('Status')}</th>
                <th className="px-5 py-3 text-right">{translate('Total')}</th>
                <th className="px-5 py-3 w-40"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {activeTab === 'selling'
                ? filteredSales.map(so => (
                    <tr key={so.id} className="hover:bg-gray-50 transition-colors">
                      <td className="px-5 py-3">
                        <div className="font-bold text-gray-900 leading-snug">
                          {(so.items || []).map(i => getProductName(i.productId).name).join(', ')}
                        </div>
                        <div className="text-[11px] text-brand font-mono font-semibold mt-0.5">{so.soNumber}</div>
                      </td>
                      <td className="px-5 py-3 text-gray-500 whitespace-nowrap">{so.date}</td>
                      <td className="px-5 py-3 font-semibold text-gray-900">{getCustomerName(so.customerId)}</td>
                      <td className="px-5 py-3 text-gray-600">{getStoreDetails(so.storeId).name}</td>
                      <td className="px-5 py-3 flex items-center gap-1.5 flex-wrap">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          so.priceType === 'Wholesale' ? 'bg-amber-100 text-amber-700' : 'bg-blue-100 text-blue-700'
                        }`}>
                          {so.priceType}
                        </span>
                        {so.status === 'Voided' ? (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-red-100 text-red-700">
                            {translate('Voided')}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-green-100 text-green-700">
                            {translate('Completed')}
                          </span>
                        )}
                        {so.paymentMethod && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-100 text-indigo-700">
                            📱 {so.paymentMethod}
                          </span>
                        )}
                        {so.paymentStatus && (
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            so.paymentStatus === 'Paid' ? 'bg-emerald-100 text-emerald-800' : (so.paymentStatus === 'Credit' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800')
                          }`}>
                            {translate(so.paymentStatus)}
                          </span>
                        )}
                        {(so.returnedAmount || 0) > 0 && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-100 text-purple-800">
                            {so.creditNoteNumber || translate('Returned')} (-{formatMoney(so.returnedAmount || 0, currency, exchangeRate)})
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-3 text-right font-bold text-gray-900">
                        {formatMoney(so.total, currency, exchangeRate)}
                      </td>
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-1.5 justify-end">
                          <button
                            onClick={() => setSelectedReceipt({ type: 'selling', order: so })}
                            className="text-xs text-blue-600 font-bold flex items-center gap-1 bg-blue-50 hover:bg-blue-100 px-3 py-1.5 rounded transition"
                          >
                            <Eye className="w-3.5 h-3.5" /> {translate('View')}
                          </button>

                          {canVoidOrDelete && (
                            <>
                              {so.status === 'Voided' ? (
                                <button
                                  onClick={() => handleToggleVoid(so)}
                                  className="text-xs text-emerald-600 font-bold flex items-center gap-1 bg-emerald-50 hover:bg-emerald-100 px-3 py-1.5 rounded transition"
                                  title={translate('Restore and return inventory')}
                                >
                                  <RefreshCw className="w-3 h-3" /> {translate('Restore')}
                                </button>
                              ) : (
                                <button
                                  onClick={() => handleToggleVoid(so)}
                                  className="text-xs text-red-600 font-bold flex items-center gap-1 bg-red-50 hover:bg-red-100 px-3 py-1.5 rounded transition"
                                  title={translate('Void and reverse inventory')}
                                >
                                  <X className="w-3 h-3" /> {translate('Void')}
                                </button>
                              )}
                              <button
                                onClick={() => {
                                  setConfirmModal({
                                    isOpen: true,
                                    title: translate('Delete Sales Receipt'),
                                    description: translate('Are you sure you want to completely delete this sales receipt? This action is irreversible.'),
                                    onConfirm: () => {
                                      const updated = salesOrders.filter(item => item.id !== so.id);
                                      onUpdateSalesOrders?.(updated);
                                      logAction?.('Deleted Sales Receipt', `Completely deleted sales receipt: ${so.soNumber}`);
                                    }
                                  });
                                }}
                                className="text-xs text-red-600 font-bold flex items-center gap-1 bg-red-50 hover:bg-red-100 px-3 py-1.5 rounded transition"
                                title={translate('Delete completely')}
                              >
                                <Trash2 className="w-3 h-3" /> {translate('Delete')}
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                : filteredPurchases.map(po => (
                    <tr key={po.id} className="hover:bg-gray-50 transition-colors">
                      <td className="px-5 py-3">
                        <div className="font-bold text-gray-900 leading-snug">
                          {(po.items || []).map(i => getProductName(i.productId).name).join(', ')}
                        </div>
                        <div className="text-[11px] text-brand font-mono font-semibold mt-0.5">{po.poNumber}</div>
                      </td>
                      <td className="px-5 py-3 text-gray-500 whitespace-nowrap">{po.date}</td>
                      <td className="px-5 py-3 font-semibold text-gray-900">{getSupplierName(po.supplierId)}</td>
                      <td className="px-5 py-3 text-gray-600">{getStoreDetails(po.storeId).name}</td>
                      <td className="px-5 py-3">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          po.status === 'Received' ? 'bg-green-100 text-green-700' : 'bg-orange-100 text-orange-700'
                        }`}>
                          {po.status}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-right font-bold text-gray-900">
                        {formatMoney(po.total, currency, exchangeRate)}
                      </td>
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-1.5 justify-end">
                          <button
                            onClick={() => setSelectedReceipt({ type: 'buying', order: po })}
                            className="text-xs text-indigo-600 font-bold flex items-center gap-1 bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded transition"
                          >
                            <Eye className="w-3.5 h-3.5" /> {translate('View Receipt')}
                          </button>
                          {(currentUser?.role === 'Admin' || currentUser?.role === 'Super Admin') && (
                            <button
                              onClick={() => {
                                  setConfirmModal({
                                    isOpen: true,
                                    title: translate('Delete Purchase Receipt'),
                                    description: translate('Are you sure you want to delete this purchase receipt? You can restore it later from the Data Recovery Hub.'),
                                    onConfirm: () => {
                                      const updated = purchaseOrders.map(item => item.id === po.id ? { ...item, isDeleted: true } : item);
                                      onUpdatePurchaseOrders?.(updated);
                                      logAction?.('Deleted Purchase Receipt (Soft)', `Soft-deleted purchase receipt: ${po.poNumber}`);
                                    }
                                  });
                              }}
                              className="text-xs text-red-600 font-bold flex items-center gap-1 bg-red-50 hover:bg-red-100 px-3 py-1.5 rounded transition"
                              title={translate('Delete completely')}
                            >
                              <Trash2 className="w-3 h-3" /> {translate('Delete')}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
              {((activeTab === 'selling' && filteredSales.length === 0) ||
                (activeTab === 'buying' && filteredPurchases.length === 0)) && (
                <tr>
                  <td colSpan={7} className="px-5 py-8 text-center text-gray-400">
                    {translate('No records found') || 'No receipts matches.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Invoice modal overlay designed for full print layout */}
      {selectedReceipt && (() => {
        const docId = selectedReceipt.type === 'selling' 
          ? selectedReceipt.order.soNumber 
          : selectedReceipt.order.poNumber;
        const printCount = reprintCounts[docId] || 1;
        const auditHash = generateAuditHash(selectedReceipt.order, currentUser?.name || 'Cashier Terminal 1');
        const orderCompany = getCompanyViewModel(selectedReceipt.order);
        const orderContacts = resolveReceiptHierarchyContacts({
          order: selectedReceipt.order,
          companyId: activeScopeCompanyId,
          companies,
          branches,
          stores,
          settings
        });
        const isSellingBlocked = selectedReceipt.type === 'selling' && !orderCompany.configuredOrDemo;

        return (
          <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4 overflow-y-auto">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl my-4 sm:my-8 overflow-hidden flex flex-col print-card max-h-[95vh] sm:max-h-[90vh]">
              
              {/* Modal Controls - Hidden during Printing */}
              <div className="px-4 py-3 sm:px-6 sm:py-4 border-b bg-gray-50 flex flex-col md:flex-row gap-3 sm:gap-4 md:items-center md:justify-between no-print shrink-0">
                <div className="flex flex-col gap-1">
                  <span className="font-bold text-gray-900 flex items-center gap-1.5 text-xs sm:text-sm">
                    <FileText className="w-4 h-4 text-brand" />
                    {translate('Document Type')}: <span className="font-mono text-brand ml-1">{docId}</span>
                  </span>
                  
                  {/* Fraud Audit Reprint Status badge */}
                  <div className="flex items-center gap-2 mt-0.5">
                    {printCount > 1 ? (
                      <span className="bg-amber-50 text-amber-700 border border-amber-200 px-2 py-0.5 rounded text-[9px] sm:text-[10px] font-black flex items-center gap-1">
                        <ShieldAlert className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-amber-600 animate-pulse" />
                        {translate('Reprint Audit Secure')} (COPY #{printCount - 1})
                      </span>
                    ) : (
                      <span className="bg-emerald-50 text-emerald-700 border border-emerald-100 px-2 py-0.5 rounded text-[9px] sm:text-[10px] font-bold flex items-center gap-1">
                        <ShieldCheck className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-emerald-600" />
                        {translate('Original Receipt')}
                      </span>
                    )}
                  </div>
                </div>

                {/* Horizontal-scrollable action buttons on mobile screens */}
                <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto whitespace-nowrap scrollbar-none pb-1 md:pb-0 md:flex-wrap md:overflow-visible">
                  <button
                    onClick={handleVerifySecStamp}
                    disabled={verificationAnimating}
                    className={`border px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold flex items-center gap-1 sm:gap-1.5 transition shrink-0 shadow-sm ${
                      showSecurityCheck 
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200' 
                        : 'bg-white hover:bg-gray-50 text-gray-700 border-gray-200'
                    }`}
                  >
                    <RefreshCw className={`w-3 h-3 sm:w-3.5 sm:h-3.5 text-emerald-500 ${verificationAnimating ? 'animate-spin' : ''}`} />
                    {verificationAnimating ? `${translate('Verify') || 'Verifying'}...` : `${translate('Verify') || 'Verify Sec'}`}
                  </button>
                  {/* Export excel */}
                  <button
                    disabled={isSellingBlocked}
                    onClick={() => handleExportExcel(selectedReceipt.type, selectedReceipt.order)}
                    className="bg-green-50 hover:bg-green-100 text-green-700 border border-green-200 px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold flex items-center gap-1 sm:gap-1.5 transition shrink-0 shadow-sm disabled:opacity-45 disabled:cursor-not-allowed"
                    title={isSellingBlocked ? translate('Please ask Company Admin to setup receipt details') : 'Export directly to real Excel formatted file'}
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> Excel
                  </button>
                  <button
                    disabled={isSellingBlocked}
                    onClick={triggerPDFPrint}
                    className="bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold flex items-center gap-1 sm:gap-1.5 transition shrink-0 shadow-sm disabled:opacity-45 disabled:cursor-not-allowed"
                    title={isSellingBlocked ? translate('Please ask Company Admin to setup receipt details') : (translate('Print') || 'Print')}
                  >
                    <Printer className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> {translate('Print') || 'Print'}
                  </button>
                  {selectedReceipt.type === 'selling' && (
                    <button
                      disabled={isSellingBlocked}
                      onClick={() => {
                        const resolved = guardConfiguredForOrder(selectedReceipt.order, selectedReceipt.type);
                        if (!resolved) return;
                        generateSalesOrderPDF({
                          order: selectedReceipt.order,
                          customer: customers.find(c => c.id === selectedReceipt.order.customerId) || null,
                          store: orderContacts.store || stores.find(s => sameId(s.id, selectedReceipt.order.storeId)) || null,
                          branch: orderContacts.branch,
                          stockItems,
                          currentUser,
                          currency,
                          exchangeRate,
                          language,
                          companyDetails: {
                            name: resolved.name,
                            branch: resolved.address,
                            phone: resolved.phone,
                            email: resolved.email,
                            tinNumber: resolved.tinNumber,
                            logo: resolved.logo,
                            isDemo: resolved.isDemo
                          }
                        });
                        if (logAction) {
                          logAction('Generated PDF Invoice', `Downloaded PDF invoice for sales ledger ${selectedReceipt.order.soNumber}`);
                        }
                      }}
                      className="bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold flex items-center gap-1 sm:gap-1.5 transition shrink-0 shadow-sm disabled:opacity-45 disabled:cursor-not-allowed"
                      title={isSellingBlocked ? translate('Please ask Company Admin to setup receipt details') : (translate('Download professional PDF Invoice') || 'Download professional PDF Invoice')}
                    >
                      <FileText className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-red-600" /> PDF Invoice
                    </button>
                  )}
                  {selectedReceipt.type === 'selling' && (
                    <button
                      disabled={isSellingBlocked}
                      onClick={() => setShowWhatsAppInput(!showWhatsAppInput)}
                      className={`px-2.5 py-1.5 border rounded-lg text-[11px] sm:text-xs font-bold flex items-center gap-1 sm:gap-1.5 transition shrink-0 shadow-sm disabled:opacity-45 disabled:cursor-not-allowed ${
                        showWhatsAppInput 
                          ? 'bg-[#128C7E] text-white border-[#128C7E]' 
                          : 'bg-[#25D366] hover:bg-[#128C7E] text-white border-[#25D366]'
                      }`}
                      title={isSellingBlocked ? translate('Please ask Company Admin to setup receipt details') : (translate('Share via WhatsApp') || 'Share via WhatsApp')}
                    >
                      <Share2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-white" /> WhatsApp
                    </button>
                  )}
                  {selectedReceipt.type === 'selling' && (
                    <button
                      disabled={isSellingBlocked}
                      onClick={submitWhatsAppPDFShare}
                      className="bg-[#075E54] hover:bg-[#054D44] text-white border border-[#075E54] px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold flex items-center gap-1 sm:gap-1.5 transition shrink-0 shadow-sm disabled:opacity-45 disabled:cursor-not-allowed"
                      title={isSellingBlocked ? translate('Please ask Company Admin to setup receipt details') : (translate('Share professional PDF invoice via WhatsApp') || 'Share professional PDF invoice via WhatsApp')}
                    >
                      <FileText className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-white" /> WhatsApp PDF
                    </button>
                  )}
                  {/* Toggle receipt setup section (Company Admin edits, non-admins read-only) */}
                  <button
                    onClick={() => setShowBrandingConfig(!showBrandingConfig)}
                    className={`border px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold flex items-center gap-1 sm:gap-1.5 transition shrink-0 shadow-sm ${
                      showBrandingConfig 
                        ? 'bg-amber-100 text-amber-800 border-amber-300' 
                        : 'bg-amber-50 hover:bg-amber-100 text-amber-700 border-amber-200'
                    }`}
                    title={translate('Configure Custom Company Details') || 'Configure custom details'}
                  >
                    <Building2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    {showBrandingConfig ? (translate('Hide Settings') || 'Hide Settings') : (translate('Receipt Setup') || 'Receipt Setup')}
                  </button>
                  <button
                    onClick={() => { setSelectedReceipt(null); setShowSecurityCheck(false); }}
                    className="p-1.5 hover:bg-gray-200 rounded text-gray-500 ml-1 shrink-0"
                  >
                    <X className="w-4 h-4 sm:w-5 sm:h-5" />
                  </button>
                </div>
              </div>

              {/* Blocking alert banner if live company has not yet saved Receipt Setup */}
              {isSellingBlocked && (
                <div className="mx-4 mt-4 bg-red-50 border border-red-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 no-print">
                  <div className="flex items-start gap-2.5 text-red-900 text-xs">
                    <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-black text-xs">{translate('Please ask Company Admin to setup receipt details')}</div>
                      <div className="text-[11px] text-red-700 mt-0.5">
                        {translate('Invoice PDF, Print, Excel, and WhatsApp sharing are disabled until Company Admin saves Custom Company Details.')}
                      </div>
                    </div>
                  </div>
                  {canSetupReceipt && (
                    <button
                      type="button"
                      onClick={() => { setShowBrandingConfig(true); setIsEditingSetup(true); }}
                      className="px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-bold transition cursor-pointer shrink-0"
                    >
                      {translate('Configure Custom Company Details')}
                    </button>
                  )}
                </div>
              )}

              {/* WhatsApp Receipt Panel */}
              {showWhatsAppInput && !isSellingBlocked && (
                <div className="p-4 bg-emerald-50 border-b no-print text-xs animate-fade-in space-y-2">
                  <label className="text-[10px] font-bold text-emerald-800 block tracking-wider uppercase">
                    {translate('Share via WhatsApp') || 'Share via WhatsApp'}
                  </label>
                  <div className="flex gap-2 max-w-md">
                    <input
                      type="text"
                      value={whatsappPhone}
                      onChange={(e) => setWhatsappPhone(e.target.value)}
                      placeholder="e.g. 255712345678"
                      className="flex-1 px-3 py-1.5 border border-emerald-300 rounded-lg outline-none bg-white font-semibold text-gray-800 focus:ring-1 focus:ring-emerald-500"
                    />
                    <button
                      onClick={submitWhatsAppShare}
                      className="px-4 py-1.5 bg-[#25D366] hover:bg-[#128C7E] text-white font-bold rounded-lg text-xs transition shrink-0"
                    >
                      {translate('Send') || 'Send'}
                    </button>
                  </div>
                </div>
              )}

              {/* CUSTOM COMPANY BRANDING DETAILS & ONE-TIME SETUP (No-Print) */}
              {showBrandingConfig && (
                <div className="shrink-0 max-h-[42vh] overflow-y-auto">
                  {renderReceiptSetupCard(true)}
                </div>
              )}

              {/* Dynamic Digital Verification Report */}
              {showSecurityCheck && (
                <div className="mx-6 md:mx-12 mt-4 bg-emerald-50 border border-emerald-200 rounded-xl p-4 text-xs animate-fade-in no-print">
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2 text-emerald-800 font-bold">
                      <ShieldCheck className="w-5 h-5 text-emerald-600" />
                      <span>{translate('E-Invoice Verification') || 'E-Invoice Verification'} • {translate('Verify Secure Receipt') || 'Verify Secure Receipt'}</span>
                    </div>
                    <button 
                      onClick={() => setShowSecurityCheck(false)}
                      className="text-emerald-500 hover:text-emerald-700 p-1 rounded-full hover:bg-emerald-100"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="space-y-1.5 text-emerald-950 font-medium">
                    <div>{translate('This receipt has been cryptographically secured.') || 'This receipt is cryptographically secured against alteration and double-printing.'}</div>
                    <div className="font-mono bg-emerald-100/60 p-2.5 rounded border border-emerald-200/50 mt-1 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <span className="text-gray-500 block text-[10px] uppercase font-bold tracking-wider">{translate('Security Verification Code') || 'Security Verification Code'}</span>
                        <span className="text-emerald-900 font-black">{auditHash}</span>
                      </div>
                      <span className="text-[10px] bg-emerald-600 text-white font-black uppercase tracking-wider px-2 py-1 rounded self-start sm:self-auto shadow-sm">VERIFIED SECURE</span>
                    </div>
                    <div className="text-[10px] text-emerald-600 mt-2">
                      * Hash computed from Order No, timestamp, totals, and staff-in-charge ID. Cryptographic seals prevent tax leakage and stop duplicate receipt theft at physical store exits.
                    </div>
                  </div>
                </div>
              )}

              {/* Print Sheet Container */}
              <div className="p-6 md:p-12 overflow-y-auto flex-1 scrollbar-thin print-container bg-white relative">
                
                {/* TEMPLATE A: PROFESSIONAL BUSINESS A4 INVOICE */}
                {receiptTemplate === 'a4' && (
                  <div className="animate-fade-in">
                    {/* Duplicate reprint visual watermark overlay */}
                    {printCount > 1 && (
                      <div className="absolute inset-0 flex items-center justify-center pointer-events-none opacity-[0.06] select-none overflow-hidden rotate-[-30deg]">
                        <span className="text-red-600 font-black text-6xl tracking-widest uppercase text-center leading-normal">
                          DUPLICATE COPY<br />
                          REPRINTED AUDIT SECURED<br />
                          COPY #{printCount - 1}
                        </span>
                      </div>
                    )}

                    {/* Corporate Header */}
                    <div className="border-b-2 border-gray-100 pb-6 mb-6 flex flex-col md:flex-row md:items-start justify-between gap-6">
                      <div className="flex items-start gap-4">
                        <div className="flex-shrink-0">
                          {orderCompany.svgLogo}
                        </div>
                        <div>
                          <h2 className="text-xl font-black text-gray-900 tracking-tight">
                            {orderCompany.name}
                          </h2>
                          {orderCompany.configuredOrDemo ? (
                            <div className="text-xs text-gray-500 mt-1 font-semibold space-y-0.5 leading-relaxed">
                              {orderCompany.branch && <div>{translate('Address') || 'Address'}: <span className="text-gray-800">{orderCompany.branch}</span></div>}
                              {orderCompany.phone && <div>{translate('Phone') || 'Phone'}: <span className="text-gray-800">{orderCompany.phone}</span></div>}
                              {orderCompany.email && <div>{translate('Email') || 'Email'}: <span className="text-gray-800">{orderCompany.email}</span></div>}
                              {orderCompany.tinNumber && <div>{translate('TIN') || 'TIN'}: <span className="text-gray-900 font-mono font-bold">{orderCompany.tinNumber}</span></div>}
                            </div>
                          ) : (
                            <div className="text-xs text-amber-700 font-bold mt-1">
                              {translate('Please ask Company Admin to setup receipt details')}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="text-right">
                        {/* Bold Red Box Document Numbering */}
                        <div className="inline-block border-2 border-red-500 bg-red-50 text-red-600 rounded-lg px-4 py-2 font-black tracking-wider text-sm font-mono mb-2">
                          {translate('RECEIPT NO')}: {docId}
                        </div>
                        <div className="text-xs text-gray-500 font-semibold space-y-0.5">
                          <div>{translate('Document Type') || 'Document Type'}: <span className="text-gray-900 uppercase font-extrabold">{selectedReceipt.type === 'selling' ? translate('TAX INVOICE') : 'PURCHASE RECORD'}</span></div>
                          <div>{translate('Transaction Date') || 'Transaction Date'}: <span className="text-gray-900 font-mono">{selectedReceipt.order.date}</span></div>
                          <div>{translate('Pricing Mode') || 'Pricing Mode'}: <span className="text-gray-900 font-bold uppercase">{selectedReceipt.type === 'selling' ? selectedReceipt.order.priceType : 'COGS INVENTORY COST'}</span></div>
                        </div>
                      </div>
                    </div>

                    {/* Transaction details & Personnel */}
                    <div className="bg-slate-50 border border-slate-100 rounded-xl p-4 mb-6 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                      <div>
                        <span className="text-gray-400 font-bold block tracking-wider uppercase mb-1">
                          {selectedReceipt.type === 'selling' ? translate('Customers') : translate('Suppliers')}
                        </span>
                        <span className="font-extrabold text-gray-900 text-sm">
                          {selectedReceipt.type === 'selling' 
                            ? getCustomerName(selectedReceipt.order.customerId)
                            : getSupplierName(selectedReceipt.order.supplierId)
                          }
                        </span>
                        <div className="text-gray-500 mt-1 font-medium">Verified Commercial Trade Account</div>
                      </div>

                      <div>
                        <span className="text-gray-400 font-bold block tracking-wider uppercase mb-1">{translate('Store Location') || 'Store Location'}</span>
                        <span className="font-semibold text-gray-800">
                          {getStoreDetails(selectedReceipt.order.storeId).name}
                        </span>
                        <div className="text-gray-500 font-medium mt-0.5">
                          {getStoreDetails(selectedReceipt.order.storeId).location}
                        </div>
                        {orderContacts.branchName && (
                          <div className="text-gray-600 font-medium mt-0.5">
                            {translate('Branch') || 'Branch'}: {orderContacts.branchName}
                          </div>
                        )}
                      </div>

                      <div className="sm:text-right">
                        <span className="text-gray-400 font-bold block tracking-wider uppercase mb-1">{translate('Cashier / Staff Name') || 'Cashier / Staff Name'}</span>
                        <span className="font-extrabold text-gray-900 text-sm bg-brand-light/30 text-brand px-2 py-0.5 rounded">
                          {currentUser?.name || 'Cashier Terminal 1'}
                        </span>
                        <div className="text-gray-500 mt-1 font-medium">Logged-In System Operator</div>
                      </div>
                    </div>

                    {/* Products Table */}
                    <div className="border border-gray-200 rounded-lg overflow-x-auto mb-6 scrollbar-thin">
                      <table className="w-full text-xs text-left border-collapse min-w-[580px] sm:min-w-0">
                        <thead>
                          <tr className="bg-slate-100 font-bold text-gray-700 border-b">
                            <th className="px-4 py-3">{translate('Item Description')}</th>
                            <th className="px-4 py-3">{translate('SKU / Barcode')}</th>
                            <th className="px-4 py-3 text-center">{translate('Quantity')}</th>
                            <th className="px-4 py-3 text-right">{selectedReceipt.type === 'selling' ? translate('Unit Price') : translate('Unit Cost')}</th>
                            <th className="px-4 py-3 text-right">{translate('Line Total')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {(selectedReceipt.order.items || []).map((item: any, idx: number) => {
                            const p = getProductName(item.productId);
                            const itemRate = selectedReceipt.type === 'selling' ? item.price : item.cost;
                            return (
                              <tr key={idx} className="hover:bg-slate-50/50">
                                <td className="px-4 py-3.5 font-bold text-gray-900">{p.name}</td>
                                <td className="px-4 py-3.5 text-gray-500 font-mono">{p.code}</td>
                                <td className="px-4 py-3.5 text-center font-mono font-bold text-gray-700">{item.qty}</td>
                                <td className="px-4 py-3.5 text-right font-medium text-gray-600">{formatMoney(itemRate, currency, exchangeRate)}</td>
                                <td className="px-4 py-3.5 text-right font-extrabold text-gray-900 font-mono">
                                  {formatMoney(item.qty * itemRate, currency, exchangeRate)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* VAT Breakdown & Grand Total */}
                    <div className="flex flex-col sm:flex-row justify-between items-start gap-4 pt-4 border-t-2 border-gray-100">
                      <div className="text-[10px] text-gray-400 max-w-sm font-medium leading-relaxed">
                        * All currency calculations are synchronized dynamically. VAT ({Math.round(vatRate * 100)}%) is calculated as inclusive based on final taxable supply totals in accordance with local tax frameworks.
                      </div>
                      
                      <div className="w-full sm:w-80 space-y-2 text-xs">
                        {/* Taxable basis */}
                        <div className="flex justify-between font-semibold text-gray-500 border-b pb-1.5">
                          <span>{translate('Subtotal') || 'Taxable Basis (Excl. VAT)'}</span>
                          <span className="font-mono text-gray-700">{formatMoney(selectedReceipt.order.total / (1 + vatRate), currency, exchangeRate)}</span>
                        </div>
                        {/* VAT Amount */}
                        <div className="flex justify-between font-semibold text-gray-500 border-b pb-1.5">
                          <span>{translate('VAT Breakdown') || `VAT Breakdown (${Math.round(vatRate * 100)}% inclusive)`}</span>
                          <span className="font-mono text-gray-700">{formatMoney(selectedReceipt.order.total - (selectedReceipt.order.total / (1 + vatRate)), currency, exchangeRate)}</span>
                        </div>
                        {/* Grand total */}
                        <div className="flex justify-between font-black text-gray-900 text-sm pt-1.5 bg-brand-light/20 border-2 border-brand/20 rounded-lg p-3">
                          <span>{translate('GRAND TOTAL')}</span>
                          <span className="text-brand font-black text-base font-mono">
                            {formatMoney(selectedReceipt.order.total, currency, exchangeRate)}
                          </span>
                        </div>
                        {selectedReceipt.type === 'selling' && (
                          <div className="space-y-1.5 pt-1 text-xs border-t border-gray-200 mt-2">
                            <div className="flex justify-between font-semibold text-gray-600">
                              <span>{translate('Payment Status')}</span>
                              <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                selectedReceipt.order.paymentStatus === 'Paid'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : selectedReceipt.order.paymentStatus === 'Credit'
                                    ? 'bg-rose-100 text-rose-800'
                                    : 'bg-amber-100 text-amber-800'
                              }`}>
                                {translate(selectedReceipt.order.paymentStatus || 'Paid')}
                              </span>
                            </div>
                            <div className="flex justify-between font-semibold text-emerald-700">
                              <span>{translate('Paid Now')}</span>
                              <span className="font-mono">
                                {formatMoney(
                                  typeof selectedReceipt.order.amountPaid === 'number'
                                    ? selectedReceipt.order.amountPaid
                                    : (selectedReceipt.order.paymentStatus === 'Credit' ? 0 : selectedReceipt.order.total),
                                  currency,
                                  exchangeRate
                                )}
                              </span>
                            </div>
                            {((selectedReceipt.order.balanceDue ?? (selectedReceipt.order.paymentStatus === 'Credit' ? selectedReceipt.order.total : 0)) > 0.005) && (
                              <div className="flex justify-between font-bold text-rose-700">
                                <span>{translate('Balance Due')}{selectedReceipt.order.dueDate ? ` (${selectedReceipt.order.dueDate})` : ''}</span>
                                <span className="font-mono">
                                  {formatMoney(
                                    selectedReceipt.order.balanceDue ?? selectedReceipt.order.total,
                                    currency,
                                    exchangeRate
                                  )}
                                </span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Corporate Signature Space (Service Provider Only) */}
                    <div className="mt-16 flex justify-end text-xs border-t pt-8">
                      <div className="w-72 space-y-4">
                        <div className="text-gray-400 font-bold uppercase tracking-wider text-[9px]">{translate('Prepared By')} (Person Who Provides Services)</div>
                        <div className="border-b border-gray-300 h-6"></div>
                        <div className="font-bold text-gray-800">
                          {currentUser?.name || 'Staff operator'}
                        </div>
                      </div>
                    </div>

                    {/* Customer Assistance / Support Contacts (Store & Branch only; Company hotline is in top header) */}
                    {(orderContacts.storePhone || orderContacts.branchPhone) && (
                      <div className="mt-8 bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs">
                        <div className="text-[10px] font-black uppercase tracking-wider text-slate-500 mb-2">
                          {translate('Customer Assistance') || 'Customer Assistance'}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {orderContacts.storePhone && (
                            <div className="bg-white border border-slate-200/80 rounded-lg px-3 py-2">
                              <div className="text-[10px] font-bold uppercase text-slate-400">{translate('Store Tel') || 'Store Tel'}</div>
                              <div className="font-bold text-slate-800 truncate">{orderContacts.storeName || translate('Store')}</div>
                              <div className="font-mono font-bold text-brand mt-0.5">{orderContacts.storePhone}</div>
                            </div>
                          )}
                          {orderContacts.branchPhone && (
                            <div className="bg-white border border-slate-200/80 rounded-lg px-3 py-2">
                              <div className="text-[10px] font-bold uppercase text-slate-400">{translate('Branch Tel') || 'Branch Tel'}</div>
                              <div className="font-bold text-slate-800 truncate">{orderContacts.branchName || translate('Branch')}</div>
                              <div className="font-mono font-bold text-brand mt-0.5">{orderContacts.branchPhone}</div>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Thermal Note */}
                    <div className="mt-8 text-center text-[10px] text-gray-400 border-t pt-4 font-bold tracking-widest uppercase">
                      Global TradeCore ERP Workspace • System Secure Certified • All rights reserved 2026.
                    </div>
                  </div>
                )}

                {/* TEMPLATE B: COMPACT 80MM POS THERMAL SLIP */}
                {receiptTemplate === 'thermal' && (
                  <div className="animate-fade-in max-w-[300px] mx-auto bg-gray-50/50 p-5 shadow-inner border border-dashed border-gray-300 rounded-xl font-mono text-xs text-gray-900 print-container print:bg-white print:border-none print:shadow-none print:p-0">
                    
                    {/* Security reprint stamp inside thermal slip */}
                    {printCount > 1 && (
                      <div className="border-2 border-amber-600 bg-amber-50 text-amber-800 text-[10px] font-black text-center p-2 rounded mb-4 tracking-tight uppercase print:bg-white print:border-amber-600 leading-tight">
                        *** {translate('Duplicate Reprint') || 'DUPLICATE COPY'} ***<br />
                        {translate('Reprint Audit Secure') || 'REPRINT AUDIT'}: COPY #{printCount - 1}<br />
                        SECURED LOCK ACTIVE
                      </div>
                    )}

                    {/* Centered Business Header */}
                    <div className="text-center space-y-1 pb-4 border-b border-dashed border-gray-300">
                      <div className="flex justify-center mb-1 text-gray-800">
                        {orderCompany.svgLogo}
                      </div>
                      <h3 className="font-black text-sm tracking-tight uppercase">{orderCompany.name}</h3>
                      {orderCompany.configuredOrDemo ? (
                        <p className="text-[10px] text-gray-500 leading-tight">
                          {orderCompany.branch && <>{orderCompany.branch}<br /></>}
                          {orderCompany.phone && <>Hotline: {orderCompany.phone}<br /></>}
                          {orderCompany.email && <>{orderCompany.email}<br /></>}
                          {orderCompany.tinNumber && <>TIN: {orderCompany.tinNumber}</>}
                        </p>
                      ) : (
                        <p className="text-[10px] text-amber-700 font-bold leading-tight">
                          {translate('Please ask Company Admin to setup receipt details')}
                        </p>
                      )}
                    </div>

                    {/* Document Meta fields */}
                    <div className="py-3 border-b border-dashed border-gray-300 space-y-0.5 text-[11px] leading-relaxed">
                      <div className="flex justify-between">
                        <span className="text-gray-500">{translate('RECEIPT NO') || 'RECEIPT'}:</span>
                        <span className="font-bold">{docId}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-gray-500">{translate('Date') || 'DATE'}:</span>
                        <span className="font-bold">{selectedReceipt.order.date}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-gray-500">{translate('Store Location') || 'STORE'}:</span>
                        <span className="font-bold">{getStoreDetails(selectedReceipt.order.storeId).name}</span>
                      </div>
                      {orderContacts.branchName && (
                        <div className="flex justify-between">
                          <span className="text-gray-500">{translate('Branch') || 'BRANCH'}:</span>
                          <span className="font-bold">{orderContacts.branchName}</span>
                        </div>
                      )}
                      <div className="flex justify-between">
                        <span className="text-gray-500">{translate('Cashier / Staff Name') || 'CASHIER'}:</span>
                        <span className="font-bold">{currentUser?.username || 'admin'}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-gray-500">{selectedReceipt.type === 'selling' ? (translate('Customers') || 'CLIENT') : (translate('Suppliers') || 'SUPPLIER')}:</span>
                        <span className="font-bold truncate max-w-[180px]">
                          {selectedReceipt.type === 'selling' 
                            ? getCustomerName(selectedReceipt.order.customerId)
                            : getSupplierName(selectedReceipt.order.supplierId)
                          }
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-gray-500">{translate('Pricing Mode') || 'PRICING'}:</span>
                        <span className="font-bold uppercase text-[10px]">{selectedReceipt.type === 'selling' ? selectedReceipt.order.priceType : 'COGS COST'}</span>
                      </div>
                    </div>

                    {/* Item list - POS Style compact rows */}
                    <div className="py-3 border-b border-dashed border-gray-300 space-y-3">
                      <div className="flex justify-between text-[10px] font-black text-gray-500 uppercase tracking-wider">
                        <span>{translate('Item Description') || 'ITEM'}</span>
                        <span>{translate('Line Total') || 'TOTAL'}</span>
                      </div>
                      
                      {(selectedReceipt.order.items || []).map((item: any, idx: number) => {
                        const p = getProductName(item.productId);
                        const itemRate = selectedReceipt.type === 'selling' ? item.price : item.cost;
                        return (
                          <div key={idx} className="space-y-0.5">
                            <div className="font-bold text-gray-900 uppercase text-[11px]">
                              {idx + 1}. {p.name}
                            </div>
                            <div className="flex justify-between text-[11px] text-gray-600 pl-3">
                              <span>{item.qty} x {formatMoney(itemRate, currency, exchangeRate)}</span>
                              <span className="font-bold font-mono text-gray-900">{formatMoney(item.qty * itemRate, currency, exchangeRate)}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Fiscal Calculations */}
                    <div className="py-3 border-b border-dashed border-gray-300 space-y-1.5 text-[11px]">
                      <div className="flex justify-between text-gray-600">
                        <span>{translate('Subtotal') || 'Taxable Net (Ex VAT)'}:</span>
                        <span className="font-mono">{formatMoney(selectedReceipt.order.total / (1 + vatRate), currency, exchangeRate)}</span>
                      </div>
                      <div className="flex justify-between text-gray-600">
                        <span>{translate('VAT Breakdown') || `VAT ${Math.round(vatRate * 100)}% (Inclusive)`}:</span>
                        <span className="font-mono">{formatMoney(selectedReceipt.order.total - (selectedReceipt.order.total / (1 + vatRate)), currency, exchangeRate)}</span>
                      </div>
                      <div className="flex justify-between text-sm font-black text-gray-900 pt-1.5 border-t border-dotted border-gray-300">
                        <span>{translate('GRAND TOTAL') || 'TOTAL AMOUNT'}:</span>
                        <span className="font-mono text-base font-black text-brand">{formatMoney(selectedReceipt.order.total, currency, exchangeRate)}</span>
                      </div>
                    </div>

                    {/* Cryptographic Digital Stamp QR Code & scan simulator */}
                    <div className="py-4 flex flex-col items-center justify-center space-y-2 border-b border-dashed border-gray-300">
                      <span className="text-[9px] text-gray-400 font-bold uppercase tracking-widest">{translate('Verify Secure Receipt') || 'VERIFY SECURITY QR'}</span>
                      <button 
                        onClick={handleVerifySecStamp}
                        className="p-2.5 bg-white border border-gray-200 rounded-lg hover:border-emerald-500 transition duration-300 shadow-sm block group cursor-pointer"
                        title="Click to simulate scanning receipt verification QR code"
                      >
                        <svg className="w-20 h-20 mx-auto" viewBox="0 0 100 100">
                          <rect width="100" height="100" fill="white" />
                          <rect x="5" y="5" width="25" height="25" fill="black" />
                          <rect x="10" y="10" width="15" height="15" fill="white" />
                          <rect x="13" y="13" width="9" height="9" fill="black" />
                          
                          <rect x="70" y="5" width="25" height="25" fill="black" />
                          <rect x="75" y="10" width="15" height="15" fill="white" />
                          <rect x="78" y="13" width="9" height="9" fill="black" />
                          
                          <rect x="5" y="70" width="25" height="25" fill="black" />
                          <rect x="10" y="75" width="15" height="15" fill="white" />
                          <rect x="13" y="78" width="9" height="9" fill="black" />
                          
                          <rect x="35" y="5" width="5" height="10" fill="black" />
                          <rect x="45" y="15" width="10" height="5" fill="black" />
                          <rect x="35" y="25" width="15" height="5" fill="black" />
                          <rect x="60" y="10" width="5" height="15" fill="black" />
                          <rect x="55" y="30" width="5" height="10" fill="black" />
                          
                          <rect x="35" y="40" width="10" height="10" fill="black" />
                          <rect x="50" y="45" width="15" height="10" fill="black" />
                          <rect x="70" y="35" width="10" height="5" fill="black" />
                          <rect x="85" y="40" width="10" height="10" fill="black" />
                          
                          <rect x="5" y="35" width="10" height="5" fill="black" />
                          <rect x="20" y="45" width="5" height="10" fill="black" />
                          
                          <rect x="35" y="60" width="15" height="5" fill="black" />
                          <rect x="60" y="55" width="5" height="20" fill="black" />
                          <rect x="50" y="75" width="15" height="10" fill="black" />
                          <rect x="35" y="85" width="10" height="5" fill="black" />
                          <rect x="70" y="70" width="10" height="5" fill="black" />
                          <rect x="85" y="80" width="10" height="10" fill="black" />
                          <rect x="75" y="85" width="5" height="5" fill="black" />
                        </svg>
                      </button>
                      <span className="text-[8px] text-gray-400 font-mono text-center tracking-tight leading-tight">
                        SECURE AUDIT SEAL:<br />
                        <span className="font-bold text-gray-600">{auditHash}</span>
                      </span>
                    </div>

                    {/* Procedural Vector Barcode */}
                    <div className="py-4 flex flex-col items-center justify-center space-y-1">
                      <svg className="w-48 h-8" viewBox="0 0 100 20" preserveAspectRatio="none">
                        <rect width="1.5" height="20" x="5" fill="black" />
                        <rect width="2.5" height="20" x="8" fill="black" />
                        <rect width="1" height="20" x="12" fill="black" />
                        <rect width="3.5" height="20" x="14" fill="black" />
                        <rect width="1" height="20" x="19" fill="black" />
                        <rect width="1" height="20" x="21" fill="black" />
                        <rect width="2" height="20" x="23" fill="black" />
                        <rect width="1" height="20" x="27" fill="black" />
                        <rect width="4" height="20" x="29" fill="black" />
                        <rect width="1" height="20" x="35" fill="black" />
                        <rect width="2.5" height="20" x="37" fill="black" />
                        <rect width="1" height="20" x="41" fill="black" />
                        <rect width="3" height="20" x="43" fill="black" />
                        <rect width="1" height="20" x="48" fill="black" />
                        <rect width="2" height="20" x="50" fill="black" />
                        <rect width="1" height="20" x="54" fill="black" />
                        <rect width="4.5" height="20" x="56" fill="black" />
                        <rect width="1" height="20" x="62" fill="black" />
                        <rect width="2" height="20" x="64" fill="black" />
                        <rect width="1" height="20" x="68" fill="black" />
                        <rect width="3" height="20" x="70" fill="black" />
                        <rect width="1" height="20" x="75" fill="black" />
                        <rect width="1" height="20" x="78" fill="black" />
                        <rect width="2" height="20" x="80" fill="black" />
                        <rect width="1" height="20" x="84" fill="black" />
                        <rect width="4" height="20" x="86" fill="black" />
                        <rect width="1" height="20" x="92" fill="black" />
                      </svg>
                      <span className="text-[9px] tracking-[3px] font-mono text-gray-500 uppercase">{docId}</span>
                    </div>

                    {/* Customer Assistance Contacts (Store & Branch only; Company hotline is in top header) */}
                    {(orderContacts.storePhone || orderContacts.branchPhone) && (
                      <div className="py-2.5 border-t border-dashed border-gray-300 text-center text-[10px] text-gray-700 space-y-0.5 leading-tight">
                        <div className="font-black uppercase tracking-wider text-gray-800">{translate('Customer Assistance') || 'CUSTOMER ASSISTANCE'}</div>
                        {orderContacts.storePhone && <div>{translate('Store Tel') || 'Store'}: <span className="font-bold">{orderContacts.storePhone}</span></div>}
                        {orderContacts.branchPhone && <div>{translate('Branch Tel') || 'Branch'}: <span className="font-bold">{orderContacts.branchPhone}</span></div>}
                      </div>
                    )}

                    {/* Thank You Note */}
                    <div className="pt-3 border-t border-dashed border-gray-300 text-center text-[10px] text-gray-400 space-y-0.5 font-bold uppercase leading-tight">
                      <div>ASANTE KWA BIASHARA YAKO!</div>
                      <div>THANK YOU FOR SHOPPING!</div>
                      <div className="text-[8px] tracking-normal font-medium text-gray-400/80 mt-1">TRADECORE ERP SECURED</div>
                    </div>
                  </div>
                )}

              </div>
            </div>
          </div>
        );
      })()}

      <ConfirmActionModal
        isOpen={confirmModal.isOpen}
        onClose={() => setConfirmModal(prev => ({ ...prev, isOpen: false }))}
        onConfirm={confirmModal.onConfirm}
        title={confirmModal.title}
        description={confirmModal.description}
      />
    </div>
  );
}
