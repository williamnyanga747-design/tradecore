import React, { useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  CreditCard,
  Layers,
  Printer,
  Receipt,
  Store as StoreIcon,
  Upload,
  X,
} from 'lucide-react';
import {
  Branch,
  Company,
  Currency,
  ExpansionPaymentMethod,
  ExpansionPaymentRequest,
  ExpansionType,
  Settings,
  Store,
} from '../types';
import {
  calculateExpansionPrice,
  getBranchStoreQuota,
  getCompanyActiveBranches,
  getCompanyBranchQuota,
} from '../utils/quotaHelper';
import { sameId } from '../utils/idUtils';

interface ExpansionPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialType: ExpansionType;
  company: Company | null;
  branches: Branch[];
  stores: Store[];
  initialBranchId?: string | number | null;
  settings: Settings;
  currencies: Currency[];
  expansionRequests: ExpansionPaymentRequest[];
  resubmitRequest?: ExpansionPaymentRequest | null;
  onSubmit: (payload: {
    type: ExpansionType;
    companyId: string | number;
    branchId?: string | number | null;
    paymentMethod: ExpansionPaymentMethod;
    transactionId: string;
    receiptImageUrl?: string;
    paidByName: string;
    resubmittedFromId?: string;
  }) => Promise<void> | void;
  defaultPaidByName: string;
}

const PAYMENT_METHODS: Array<{ id: ExpansionPaymentMethod; label: string; hint: string }> = [
  { id: 'M-Pesa', label: 'M-Pesa / Mobile Money', hint: 'Lipa Namba / Paybill reference' },
  { id: 'Bank Transfer', label: 'Bank Transfer', hint: 'CRDB / NMB / SWIFT slip reference' },
  { id: 'Company Wallet', label: 'Company Wallet', hint: 'Deduct from available wallet balance' },
  { id: 'Platform Escrow', label: 'Platform Escrow', hint: 'Escrow settlement reference' },
];

export const ExpansionPaymentModal: React.FC<ExpansionPaymentModalProps> = ({
  isOpen,
  onClose,
  initialType,
  company,
  branches,
  stores,
  initialBranchId,
  settings,
  currencies,
  expansionRequests,
  resubmitRequest,
  onSubmit,
  defaultPaidByName,
}) => {
  const [type, setType] = useState<ExpansionType>(resubmitRequest?.type || initialType);
  const companyBranches = useMemo(
    () => (company ? getCompanyActiveBranches(company.id, branches) : []),
    [company, branches]
  );

  const [selectedBranchId, setSelectedBranchId] = useState<string>(
    resubmitRequest?.branchId != null
      ? String(resubmitRequest.branchId)
      : initialBranchId != null
      ? String(initialBranchId)
      : companyBranches[0]?.id != null
      ? String(companyBranches[0].id)
      : ''
  );
  const [paymentMethod, setPaymentMethod] = useState<ExpansionPaymentMethod>(
    resubmitRequest?.paymentMethod || 'M-Pesa'
  );
  const [transactionId, setTransactionId] = useState(resubmitRequest?.transactionId || '');
  const [paidByName, setPaidByName] = useState(resubmitRequest?.paidByName || defaultPaidByName);
  const [receiptImageUrl, setReceiptImageUrl] = useState<string>(resubmitRequest?.receiptImageUrl || '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (!isOpen || !company) return null;

  const selectedBranch = companyBranches.find(b => sameId(b.id, selectedBranchId)) || companyBranches[0] || null;

  const quote = calculateExpansionPrice({
    type,
    company,
    settings,
    currencies,
  });

  const branchQuota = getCompanyBranchQuota({
    company,
    branches,
    expansionRequests,
  });

  const storeQuota = selectedBranch
    ? getBranchStoreQuota({
        branch: selectedBranch,
        company,
        stores,
        expansionRequests,
      })
    : null;

  const currentOldLimit =
    type === 'extra_branch'
      ? Math.max(branchQuota.limit, branchQuota.used)
      : Math.max(storeQuota?.limit ?? 3, storeQuota?.used ?? 0);
  const currentNewLimit = currentOldLimit + 1;

  const handleReceiptFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setReceiptImageUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (type === 'extra_store' && !selectedBranch) {
      setError('Please select a Branch to add an Extra Store slot.');
      return;
    }
    if (!transactionId.trim()) {
      setError('Please enter a valid Transaction ID or payment reference.');
      return;
    }
    setSubmitting(true);
    try {
      await onSubmit({
        type,
        companyId: company.id,
        branchId: type === 'extra_store' ? selectedBranch?.id : null,
        paymentMethod,
        transactionId: transactionId.trim(),
        receiptImageUrl: receiptImageUrl || undefined,
        paidByName: paidByName.trim() || defaultPaidByName,
        resubmittedFromId: resubmitRequest?.id,
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to submit expansion payment.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="expansion-pay-title"
        className="w-full max-w-xl bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-red-600/10 text-red-600 dark:text-red-400 flex items-center justify-center">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <h3 id="expansion-pay-title" className="text-base font-bold text-slate-900 dark:text-white">
                {resubmitRequest ? 'Resubmit Expansion Payment' : 'Pay to Expand Quota'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {company.name} &middot; Base Currency: {quote.currencyCode}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close expansion payment modal"
            className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleConfirm} className="p-6 space-y-4 max-h-[82vh] overflow-y-auto">
          {resubmitRequest?.rejectionReason && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
              <strong className="block font-semibold mb-0.5">Previous Request Rejected:</strong>
              {resubmitRequest.rejectionReason}
            </div>
          )}

          {/* Slot Type Selector */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setType('extra_branch')}
              className={`flex items-center gap-2.5 p-3 rounded-xl border text-left transition-all ${
                type === 'extra_branch'
                  ? 'border-red-600 bg-red-50/70 dark:bg-red-950/30 text-slate-900 dark:text-white'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Building2 className={`w-5 h-5 shrink-0 ${type === 'extra_branch' ? 'text-red-600' : 'text-slate-400'}`} />
              <div>
                <div className="text-xs font-bold">+1 Extra Branch</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Includes 3 free Stores</div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setType('extra_store')}
              disabled={companyBranches.length === 0}
              className={`flex items-center gap-2.5 p-3 rounded-xl border text-left transition-all disabled:opacity-50 ${
                type === 'extra_store'
                  ? 'border-red-600 bg-red-50/70 dark:bg-red-950/30 text-slate-900 dark:text-white'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <StoreIcon className={`w-5 h-5 shrink-0 ${type === 'extra_store' ? 'text-red-600' : 'text-slate-400'}`} />
              <div>
                <div className="text-xs font-bold">+1 Extra Store</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Scoped to selected Branch</div>
              </div>
            </button>
          </div>

          {type === 'extra_store' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Target Branch for Extra Store
              </label>
              <select
                value={selectedBranch ? String(selectedBranch.id) : ''}
                onChange={e => setSelectedBranchId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white"
              >
                {companyBranches.map(b => {
                  const q = getBranchStoreQuota({ branch: b, company, stores, expansionRequests });
                  return (
                    <option key={String(b.id)} value={String(b.id)}>
                      {b.name} ({q.used}/{q.limit} stores used)
                    </option>
                  );
                })}
              </select>
            </div>
          )}

          {/* Price & Limit Transition Card */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-4">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Expansion Fee
              </div>
              <div className="text-2xl font-black text-slate-900 dark:text-white tabular-nums">
                {quote.formatted}
              </div>
              {quote.currencyCode !== 'TZS' && (
                <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  Equivalent: {quote.amountTzs.toLocaleString('en-US')} TZS (Rate: {quote.exchangeRateUsed.toLocaleString('en-US')})
                </div>
              )}
            </div>
            <div className="text-right">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Quota Unlock
              </div>
              <div className="text-sm font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                {currentOldLimit} &rarr; {currentNewLimit} {type === 'extra_branch' ? 'Branches' : 'Stores'}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Approved by Super Admin
              </div>
            </div>
          </div>

          {/* Payment Method */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Payment Method
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {PAYMENT_METHODS.map(m => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setPaymentMethod(m.id)}
                  className={`p-2.5 rounded-xl border text-left transition-all ${
                    paymentMethod === m.id
                      ? 'border-red-600 bg-red-50/70 dark:bg-red-950/30'
                      : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">{m.label}</span>
                    {paymentMethod === m.id && <CheckCircle2 className="w-4 h-4 text-red-600" />}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{m.hint}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="exp-txn-id" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Transaction ID / Reference *
              </label>
              <input
                id="exp-txn-id"
                type="text"
                required
                value={transactionId}
                onChange={e => setTransactionId(e.target.value)}
                placeholder="e.g. MP261128.1842.A921"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label htmlFor="exp-payer-name" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Payer Name
              </label>
              <input
                id="exp-payer-name"
                type="text"
                value={paidByName}
                onChange={e => setPaidByName(e.target.value)}
                placeholder="Authorized payer name"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Upload Payment Receipt (Optional)
            </label>
            <label className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-dashed border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer text-xs font-medium text-slate-600 dark:text-slate-300">
              <Upload className="w-4 h-4" />
              <span>{receiptImageUrl ? 'Receipt image attached — click to replace' : 'Attach receipt screenshot or bank slip'}</span>
              <input type="file" accept="image/*" onChange={handleReceiptFile} className="hidden" />
            </label>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300 font-medium">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-bold shadow-sm disabled:opacity-50"
            >
              <CreditCard className="w-4 h-4" />
              <span>{submitting ? 'Submitting...' : `Submit Payment (${quote.formatted})`}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export const ExpansionReceiptModal: React.FC<{
  request: ExpansionPaymentRequest | null;
  onClose: () => void;
}> = ({ request, onClose }) => {
  if (!request) return null;

  const formattedAmount =
    request.currencyCode === 'TZS'
      ? `${Number(request.amount).toLocaleString('en-US')} TZS`
      : `${request.currencyCode} ${Number(request.amount).toLocaleString('en-US')}`;

  return (
    <div className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="expansion-receipt-title"
        className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Receipt className="w-5 h-5 text-emerald-600" />
            <h3 id="expansion-receipt-title" className="text-sm font-bold text-slate-900 dark:text-white">
              Quota Expansion Receipt
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close receipt modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-3 text-sm">
          <div className="text-center pb-3 border-b border-dashed border-slate-300 dark:border-slate-700">
            <div className="text-xs font-bold uppercase tracking-wider text-emerald-600">
              {request.receiptNumber || request.id}
            </div>
            <div className="text-lg font-black text-slate-900 dark:text-white mt-0.5">
              {request.companyName}
            </div>
            {request.branchName && (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Branch: {request.branchName}
              </div>
            )}
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-500">Expansion Type</span>
              <span className="font-bold text-slate-900 dark:text-white">
                {request.type === 'extra_branch' ? '+1 Extra Branch' : '+1 Extra Store'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Amount Paid</span>
              <span className="font-bold text-slate-900 dark:text-white tabular-nums">{formattedAmount}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Payment Method</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200">{request.paymentMethod}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Transaction ID</span>
              <span className="font-mono text-slate-800 dark:text-slate-200">{request.transactionId}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Quota Updated</span>
              <span className="font-bold text-emerald-600 tabular-nums">
                {request.oldLimit} &rarr; {request.newLimit}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Date</span>
              <span className="text-slate-700 dark:text-slate-300">
                {new Date(request.decidedAt || request.requestedAt).toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Status</span>
              <span className="font-bold text-emerald-700 dark:text-emerald-400">{request.status}</span>
            </div>
            {request.decidedBy && (
              <div className="flex justify-between">
                <span className="text-slate-500">Approved By</span>
                <span className="text-slate-700 dark:text-slate-300">{request.decidedBy}</span>
              </div>
            )}
          </div>

          <div className="pt-4 flex justify-end gap-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-700 text-white text-xs font-bold hover:bg-slate-800"
            >
              <Printer className="w-4 h-4" />
              <span>Print Receipt</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
