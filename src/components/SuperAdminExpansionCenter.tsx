import React, { useMemo, useState } from 'react';
import {
  BadgeCheck,
  BellOff,
  BellRing,
  Building2,
  Clock,
  CreditCard,
  Eye,
  Layers,
  Plus,
  Receipt,
  Settings as SettingsIcon,
  ShieldCheck,
  Store as StoreIcon,
  X,
  XCircle,
} from 'lucide-react';
import {
  Branch,
  Company,
  Currency,
  ExpansionPaymentRequest,
  ExpansionType,
  Settings,
  Store,
  User,
} from '../types';
import {
  DEFAULT_EXTRA_BRANCH_PRICE_TZS,
  DEFAULT_EXTRA_STORE_PRICE_TZS,
  getCompanyActiveBranches,
  getBranchStoreQuota,
  getCompanyBranchQuota,
  isRootMandateUser,
} from '../utils/quotaHelper';
import {
  decideExpansionPaymentApi,
  overrideQuotaApi,
  updateExpansionPricingApi,
} from '../utils/expansionClient';
import { ExpansionReceiptModal } from './ExpansionPaymentModal';
import { sameId } from '../utils/idUtils';
import { toast } from '../utils/toast';

interface SuperAdminExpansionCenterProps {
  currentUser: User | null;
  companies: Company[];
  branches: Branch[];
  stores: Store[];
  settings: Settings;
  currencies: Currency[];
  darkSurface?: boolean;
  onSyncExpansionState: (patch: {
    companies?: Company[];
    branches?: Branch[];
    settings?: Settings;
  }) => void;
  onLogAction?: (action: string, details: string) => void;
}

export const SuperAdminExpansionCenter: React.FC<SuperAdminExpansionCenterProps> = ({
  currentUser,
  companies,
  branches,
  stores,
  settings,
  currencies,
  darkSurface = false,
  onSyncExpansionState,
  onLogAction,
}) => {
  const isRoot = isRootMandateUser(currentUser);
  const requests: ExpansionPaymentRequest[] = settings?.expansionPaymentRequests || [];

  const [extraBranchTzs, setExtraBranchTzs] = useState<string>(
    String(settings?.expansionPricing?.extraBranchPriceTzs ?? DEFAULT_EXTRA_BRANCH_PRICE_TZS)
  );
  const [extraStoreTzs, setExtraStoreTzs] = useState<string>(
    String(settings?.expansionPricing?.extraStorePriceTzs ?? DEFAULT_EXTRA_STORE_PRICE_TZS)
  );
  const [globalPushEnabled, setGlobalPushEnabled] = useState<boolean>(
    settings?.globalPushEnabled !== false
  );
  const [savingPricing, setSavingPricing] = useState(false);

  const [overrideCompanyId, setOverrideCompanyId] = useState<string>(
    companies.find(c => !c.isDeleted)?.id != null ? String(companies.find(c => !c.isDeleted)!.id) : ''
  );
  const [overrideType, setOverrideType] = useState<ExpansionType>('extra_branch');
  const [overrideBranchId, setOverrideBranchId] = useState<string>('');
  const [overrideSlots, setOverrideSlots] = useState<string>('1');
  const [savingOverride, setSavingOverride] = useState(false);

  const [busyRequestId, setBusyRequestId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<ExpansionPaymentRequest | null>(null);
  const [rejectReason, setRejectReason] = useState<string>('');
  const [receiptModalReq, setReceiptModalReq] = useState<ExpansionPaymentRequest | null>(null);
  const [proofLightbox, setProofLightbox] = useState<{ url: string; title: string } | null>(null);

  const pendingRequests = useMemo(
    () =>
      requests
        .filter(r => r.status === 'Pending')
        .sort((a, b) => new Date(b.createdAt || b.requestedAt).getTime() - new Date(a.createdAt || a.requestedAt).getTime()),
    [requests]
  );

  const historyRequests = useMemo(
    () =>
      requests
        .filter(r => r.status !== 'Pending')
        .sort((a, b) => new Date(b.decidedAt || b.createdAt || b.requestedAt).getTime() - new Date(a.decidedAt || a.createdAt || a.requestedAt).getTime()),
    [requests]
  );

  const activeCompanies = useMemo(
    () => companies.filter(c => c && !c.isDeleted),
    [companies]
  );

  const overrideBranches = useMemo(
    () => (overrideCompanyId ? getCompanyActiveBranches(overrideCompanyId, branches) : []),
    [overrideCompanyId, branches]
  );

  const totalPaidTzs = useMemo(
    () =>
      requests
        .filter(r => r.status === 'Approved')
        .reduce((acc, r) => acc + Number(r.amountTzs || 0), 0),
    [requests]
  );

  const cardCls = darkSurface
    ? 'bg-[#2d323e] border border-white/10 text-white rounded-xl'
    : 'bg-white border border-gray-200 text-gray-900 rounded-xl shadow-sm';
  const subTextCls = darkSurface ? 'text-gray-400' : 'text-gray-500';
  const inputCls = darkSurface
    ? 'w-full px-3 py-2 border border-white/10 rounded-lg text-xs bg-white/5 text-white outline-none focus:ring-2 focus:ring-emerald-500/30 font-bold'
    : 'w-full px-3 py-2 border border-gray-300 rounded-lg text-xs bg-white text-gray-900 outline-none focus:ring-2 focus:ring-brand/30 font-bold';

  const handleSavePricing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isRoot) return;
    setSavingPricing(true);
    try {
      const brPrice = Math.max(0, Number(extraBranchTzs) || 0);
      const stPrice = Math.max(0, Number(extraStoreTzs) || 0);
      const res = await updateExpansionPricingApi({
        extraBranchPriceTzs: brPrice,
        extraStorePriceTzs: stPrice,
        globalPushEnabled,
      });
      onSyncExpansionState({
        settings: {
          ...settings,
          expansionPricing: res.expansionPricing,
          globalPushEnabled: res.globalPushEnabled ?? globalPushEnabled,
        },
      });
      onLogAction?.(
        'Expansion Pricing Updated',
        `root_mandate set Branch=${brPrice} TZS, Store=${stPrice} TZS, GlobalPush=${globalPushEnabled ? 'ON' : 'OFF'}`
      );
      toast.success('Platform expansion pricing and global push setting saved.');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save pricing settings.');
    } finally {
      setSavingPricing(false);
    }
  };

  const handleOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isRoot) return;
    if (!overrideCompanyId) {
      toast.error('Select a company first.');
      return;
    }
    const targetBranch = overrideType === 'extra_store' ? (overrideBranchId || overrideBranches[0]?.id) : null;
    if (overrideType === 'extra_store' && !targetBranch) {
      toast.error('Select a branch for the extra store slot.');
      return;
    }
    setSavingOverride(true);
    try {
      const slots = Math.max(1, Number(overrideSlots) || 1);
      const res = await overrideQuotaApi({
        companyId: overrideCompanyId,
        type: overrideType,
        branchId: targetBranch,
        extraSlots: slots,
      });
      onSyncExpansionState({
        companies: res.companies,
        branches: res.branches,
      });
      onLogAction?.(
        'Quota Override',
        `root_mandate granted +${slots} ${overrideType} slot(s) for company #${overrideCompanyId}${targetBranch ? ` branch #${targetBranch}` : ''}`
      );
      toast.success(`Granted +${slots} slot(s) via root_mandate override.`);
    } catch (err: any) {
      toast.error(err?.message || 'Quota override failed.');
    } finally {
      setSavingOverride(false);
    }
  };

  const handleDecide = async (req: ExpansionPaymentRequest, decision: 'Approved' | 'Rejected', reason?: string) => {
    setBusyRequestId(req.id);
    try {
      const res = await decideExpansionPaymentApi({
        requestId: req.id,
        decision,
        rejectionReason: reason,
      });
      onSyncExpansionState({
        companies: res.companies,
        branches: res.branches,
        settings: {
          ...settings,
          expansionPaymentRequests: res.expansionPaymentRequests,
        },
      });
      onLogAction?.(
        `Expansion ${decision}`,
        `${decision} ${req.type} for ${req.companyName} (${req.receiptNumber}) by ${currentUser?.username || 'Super Admin'}`
      );
      if (decision === 'Approved') {
        toast.success(`Approved! Unlocked +1 ${req.type === 'extra_branch' ? 'Branch' : 'Store'} slot for ${req.companyName}.`);
        setReceiptModalReq(res.request);
      } else {
        toast.info(`Rejected expansion payment for ${req.companyName}.`);
      }
    } catch (err: any) {
      toast.error(err?.message || `Failed to mark payment as ${decision}.`);
    } finally {
      setBusyRequestId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className={`${cardCls} p-4`}>
          <div className={`text-[10px] font-bold uppercase tracking-wider ${subTextCls}`}>Pending Expansion Approvals</div>
          <div className="text-2xl font-black mt-1 tabular-nums text-amber-500">{pendingRequests.length}</div>
          <div className={`text-[10px] mt-1 ${subTextCls}`}>Awaiting verification</div>
        </div>
        <div className={`${cardCls} p-4`}>
          <div className={`text-[10px] font-bold uppercase tracking-wider ${subTextCls}`}>Approved Expansions</div>
          <div className="text-2xl font-black mt-1 tabular-nums text-emerald-500">
            {requests.filter(r => r.status === 'Approved').length}
          </div>
          <div className={`text-[10px] mt-1 ${subTextCls}`}>Unlocked slots platform-wide</div>
        </div>
        <div className={`${cardCls} p-4`}>
          <div className={`text-[10px] font-bold uppercase tracking-wider ${subTextCls}`}>Total Expansion Revenue</div>
          <div className="text-xl font-black mt-1 tabular-nums">
            {totalPaidTzs.toLocaleString('en-US')} TZS
          </div>
          <div className={`text-[10px] mt-1 ${subTextCls}`}>Verified payments</div>
        </div>
        <div className={`${cardCls} p-4`}>
          <div className={`text-[10px] font-bold uppercase tracking-wider ${subTextCls}`}>Current Base Pricing</div>
          <div className="text-xs font-black mt-1.5 tabular-nums">
            Branch: {Number(settings?.expansionPricing?.extraBranchPriceTzs ?? DEFAULT_EXTRA_BRANCH_PRICE_TZS).toLocaleString('en-US')} TZS
          </div>
          <div className="text-xs font-black mt-0.5 tabular-nums">
            Store: {Number(settings?.expansionPricing?.extraStorePriceTzs ?? DEFAULT_EXTRA_STORE_PRICE_TZS).toLocaleString('en-US')} TZS
          </div>
        </div>
      </div>

      {/* ROOT_MANDATE ONLY: Global Pricing, Global Push Toggle, Manual Quota Override */}
      {isRoot && (
        <div className={`${cardCls} p-5 space-y-5`}>
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h3 className="text-sm font-black flex items-center gap-2">
                <SettingsIcon className="w-4 h-4 text-amber-500" />
                Platform Settings &gt; Pricing &amp; Quota Controls (root_mandate only)
              </h3>
              <p className={`text-[11px] ${subTextCls}`}>
                Configure base expansion prices in TZS (auto-converted to each company&apos;s currency), manually grant slots, or toggle platform-wide Web Push.
              </p>
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <form onSubmit={handleSavePricing} className="p-4 rounded-xl border border-gray-200/20 bg-black/5 space-y-3">
              <div className="text-xs font-black uppercase tracking-wider flex items-center gap-1.5">
                <CreditCard className="w-3.5 h-3.5 text-emerald-500" /> Global Expansion Pricing &amp; Push
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={`text-[10px] font-bold uppercase block mb-1 ${subTextCls}`}>Extra Branch Fee (TZS)</label>
                  <input
                    type="number"
                    min={0}
                    value={extraBranchTzs}
                    onChange={e => setExtraBranchTzs(e.target.value)}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={`text-[10px] font-bold uppercase block mb-1 ${subTextCls}`}>Extra Store Fee (TZS)</label>
                  <input
                    type="number"
                    min={0}
                    value={extraStoreTzs}
                    onChange={e => setExtraStoreTzs(e.target.value)}
                    className={inputCls}
                  />
                </div>
              </div>
              <label className="flex items-center justify-between gap-3 p-2.5 rounded-lg border border-gray-300/30 cursor-pointer">
                <div className="flex items-center gap-2 text-xs font-bold">
                  {globalPushEnabled ? <BellRing className="w-4 h-4 text-emerald-500" /> : <BellOff className="w-4 h-4 text-red-500" />}
                  <span>Global Web Push Delivery</span>
                </div>
                <input
                  type="checkbox"
                  checked={globalPushEnabled}
                  onChange={e => setGlobalPushEnabled(e.target.checked)}
                  className="w-4 h-4 accent-emerald-600"
                />
              </label>
              <button
                type="submit"
                disabled={savingPricing}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50"
              >
                {savingPricing ? 'Saving...' : 'Save Platform Pricing & Push'}
              </button>
            </form>

            <form onSubmit={handleOverride} className="p-4 rounded-xl border border-gray-200/20 bg-black/5 space-y-3">
              <div className="text-xs font-black uppercase tracking-wider flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-amber-500" /> Manual Quota Override
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className={`text-[10px] font-bold uppercase block mb-1 ${subTextCls}`}>Company</label>
                  <select
                    value={overrideCompanyId}
                    onChange={e => {
                      setOverrideCompanyId(e.target.value);
                      setOverrideBranchId('');
                    }}
                    className={inputCls}
                  >
                    {activeCompanies.map(c => (
                      <option key={c.id} value={String(c.id)} className="text-gray-900">
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={`text-[10px] font-bold uppercase block mb-1 ${subTextCls}`}>Quota Type</label>
                  <select
                    value={overrideType}
                    onChange={e => setOverrideType(e.target.value as ExpansionType)}
                    className={inputCls}
                  >
                    <option value="extra_branch" className="text-gray-900">Extra Branch Slot(s)</option>
                    <option value="extra_store" className="text-gray-900">Extra Store Slot(s)</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {overrideType === 'extra_store' ? (
                  <div>
                    <label className={`text-[10px] font-bold uppercase block mb-1 ${subTextCls}`}>Target Branch</label>
                    <select
                      value={overrideBranchId || String(overrideBranches[0]?.id || '')}
                      onChange={e => setOverrideBranchId(e.target.value)}
                      className={inputCls}
                    >
                      {overrideBranches.map(b => (
                        <option key={b.id} value={String(b.id)} className="text-gray-900">
                          {b.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className={`text-[11px] flex items-center ${subTextCls}`}>
                    Unlocks additional branches for company
                  </div>
                )}
                <div>
                  <label className={`text-[10px] font-bold uppercase block mb-1 ${subTextCls}`}>Extra Slots (+)</label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={overrideSlots}
                    onChange={e => setOverrideSlots(e.target.value)}
                    className={inputCls}
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={savingOverride}
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                {savingOverride ? 'Applying...' : 'Grant Override Slot(s)'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* PENDING EXPANSION PAYMENT APPROVAL QUEUE */}
      <div className={`${cardCls} overflow-hidden`}>
        <div className="p-4 border-b border-gray-200/20 flex items-center justify-between flex-wrap gap-2">
          <div>
            <h3 className="text-xs font-black flex items-center gap-2">
              <Clock className="w-4 h-4 text-amber-500" />
              Pending Branch &amp; Store Expansion Payments
            </h3>
            <p className={`text-[10px] mt-0.5 ${subTextCls}`}>
              Approve to unlock +1 slot atomically; reject with reason to keep limit unchanged and let the company resubmit.
            </p>
          </div>
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-500/15 text-amber-500 border border-amber-500/30">
            {pendingRequests.length} Pending
          </span>
        </div>

        {pendingRequests.length === 0 ? (
          <div className={`p-6 text-center text-xs font-semibold ${subTextCls}`}>
            No pending expansion payments right now.
          </div>
        ) : (
          <div className="divide-y divide-gray-200/15">
            {pendingRequests.map(req => (
              <div key={req.id} className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="space-y-1 flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-black">{req.companyName}</span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/15 text-indigo-400 border border-indigo-500/30">
                      {req.type === 'extra_branch' ? 'Extra Branch (+1)' : `Extra Store (+1) — ${req.branchName || 'Branch'}`}
                    </span>
                    <span className="text-[10px] font-mono opacity-75">{req.receiptNumber}</span>
                  </div>
                  <div className={`text-[11px] font-semibold ${subTextCls}`}>
                    Amount: <strong className="text-emerald-500">{req.currencyCode} {Number(req.amount).toLocaleString('en-US')}</strong> ({Number(req.amountTzs).toLocaleString('en-US')} TZS) &middot; {req.paymentMethod} &middot; Txn: <span className="font-mono">{req.transactionId}</span>
                  </div>
                  <div className={`text-[10px] ${subTextCls}`}>
                    Submitted by {req.paidByName || 'Admin'} on {new Date(req.createdAt).toLocaleString()} &middot; Limit {req.oldLimit} &rarr; {req.newLimit}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  {req.receiptImageUrl && (
                    <button
                      type="button"
                      onClick={() => setProofLightbox({ url: req.receiptImageUrl!, title: `${req.companyName} — ${req.transactionId}` })}
                      className="px-2.5 py-1.5 rounded-lg border border-gray-300/30 text-[11px] font-bold inline-flex items-center gap-1 hover:bg-black/10"
                    >
                      <Eye className="w-3.5 h-3.5" /> Proof
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyRequestId === req.id}
                    onClick={() => void handleDecide(req, 'Approved')}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    <BadgeCheck className="w-3.5 h-3.5" /> Approve
                  </button>
                  <button
                    type="button"
                    disabled={busyRequestId === req.id}
                    onClick={() => {
                      setRejectTarget(req);
                      setRejectReason('');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    <XCircle className="w-3.5 h-3.5" /> Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ALL COMPANIES QUOTA OVERVIEW */}
      <div className={`${cardCls} overflow-hidden`}>
        <div className="p-4 border-b border-gray-200/20 flex items-center justify-between flex-wrap gap-2">
          <div>
            <h3 className="text-xs font-black flex items-center gap-2">
              <Layers className="w-4 h-4 text-brand" />
              Company Branch &amp; Store Quota Overview
            </h3>
            <p className={`text-[10px] mt-0.5 ${subTextCls}`}>
              Base quota: 5 Branches per Company and 3 Stores per Branch. Existing accounts above free limit are grandfathered.
            </p>
          </div>
          <span className={`text-[10px] font-bold ${subTextCls}`}>{activeCompanies.length} Companies</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className={darkSurface ? 'bg-black/25 text-gray-400 text-[10px] uppercase' : 'bg-gray-50 text-gray-500 text-[10px] uppercase'}>
              <tr>
                <th className="px-4 py-2.5">Company</th>
                <th className="px-4 py-2.5">Branches Used / Limit</th>
                <th className="px-4 py-2.5">Branch Store Quotas</th>
                <th className="px-4 py-2.5 text-right">Total Paid (TZS)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200/15">
              {activeCompanies.map(co => {
                const brQuota = getCompanyBranchQuota({
                  company: co,
                  branches,
                  expansionRequests: requests,
                });
                const coBranches = getCompanyActiveBranches(co.id, branches);
                const coPaid = requests
                  .filter(r => r.status === 'Approved' && sameId(r.companyId, co.id))
                  .reduce((s, r) => s + Number(r.amountTzs || 0), 0);
                return (
                  <tr key={co.id}>
                    <td className="px-4 py-3 font-bold">
                      <div className="flex items-center gap-2">
                        <Building2 className="w-4 h-4 text-gray-400 shrink-0" />
                        <span>{co.name}</span>
                      </div>
                      <div className={`text-[10px] font-normal ${subTextCls}`}>
                        {co.currencyCode || co.currency || 'TZS'} {brQuota.isGrandfathered ? '· Grandfathered' : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className={`font-black tabular-nums ${brQuota.isLimitReached ? 'text-red-500' : ''}`}>
                          {brQuota.used} / {brQuota.limit}
                        </span>
                        <div className="w-24 h-2 rounded-full bg-gray-200/30 overflow-hidden">
                          <div
                            className={`h-full ${brQuota.isLimitReached ? 'bg-red-500' : 'bg-emerald-500'}`}
                            style={{ width: `${brQuota.percentUsed}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {coBranches.length === 0 ? (
                        <span className={`text-[10px] ${subTextCls}`}>No branches yet</span>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {coBranches.map(br => {
                            const sq = getBranchStoreQuota({
                              branch: br,
                              company: co,
                              stores,
                              expansionRequests: requests,
                            });
                            return (
                              <span
                                key={br.id}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                  sq.isLimitReached
                                    ? 'bg-red-500/10 text-red-500 border-red-500/30'
                                    : 'bg-emerald-500/10 text-emerald-500 border-emerald-500/30'
                                }`}
                              >
                                <StoreIcon className="w-3 h-3" />
                                {br.name}: {sq.used}/{sq.limit}
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold tabular-nums">
                      {coPaid.toLocaleString('en-US')} TZS
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* EXPANSION AUDIT / HISTORY LEDGER */}
      {historyRequests.length > 0 && (
        <div className={`${cardCls} overflow-hidden`}>
          <div className="p-4 border-b border-gray-200/20 flex items-center justify-between">
            <h3 className="text-xs font-black flex items-center gap-2">
              <Receipt className="w-4 h-4 text-emerald-500" />
              Expansion Payment History &amp; Receipts
            </h3>
            <span className={`text-[10px] font-bold ${subTextCls}`}>{historyRequests.length} records</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className={darkSurface ? 'bg-black/25 text-gray-400 text-[10px] uppercase' : 'bg-gray-50 text-gray-500 text-[10px] uppercase'}>
                <tr>
                  <th className="px-4 py-2.5">Receipt #</th>
                  <th className="px-4 py-2.5">Company / Target</th>
                  <th className="px-4 py-2.5">Amount</th>
                  <th className="px-4 py-2.5">Limit Change</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200/15">
                {historyRequests.slice(0, 50).map(req => (
                  <tr key={req.id}>
                    <td className="px-4 py-2.5 font-mono font-bold">{req.receiptNumber || req.id}</td>
                    <td className="px-4 py-2.5">
                      <div className="font-bold">{req.companyName}</div>
                      <div className={`text-[10px] ${subTextCls}`}>
                        {req.type === 'extra_branch' ? 'Extra Branch' : `Extra Store (${req.branchName || 'Branch'})`} &middot; Txn {req.transactionId}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 font-semibold tabular-nums">
                      {req.currencyCode} {Number(req.amount).toLocaleString('en-US')}
                    </td>
                    <td className="px-4 py-2.5 font-mono font-bold">
                      {req.oldLimit} &rarr; {req.status === 'Approved' ? req.newLimit : req.oldLimit}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          req.status === 'Approved'
                            ? 'bg-emerald-500/15 text-emerald-500'
                            : 'bg-red-500/15 text-red-500'
                        }`}
                      >
                        {req.status}
                      </span>
                      {req.rejectionReason && (
                        <div className="text-[10px] text-red-400 mt-0.5">{req.rejectionReason}</div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => setReceiptModalReq(req)}
                        className="px-2.5 py-1 rounded-lg border border-gray-300/30 text-[10px] font-bold hover:bg-black/10"
                      >
                        View Receipt
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Reject Reason Modal */}
      {rejectTarget && (
        <div className="fixed inset-0 z-[125] bg-black/70 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 w-full max-w-sm p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white text-sm">
                <XCircle className="w-4 h-4 text-red-600" />
                Reject Expansion Payment
              </div>
              <button type="button" onClick={() => setRejectTarget(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {rejectTarget.companyName} &middot; Ref <span className="font-mono">{rejectTarget.transactionId}</span>. Quota limit remains unchanged and the company can resubmit.
            </p>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                Rejection Reason *
              </label>
              <textarea
                rows={3}
                value={rejectReason}
                onChange={e => setRejectReason(e.target.value)}
                placeholder="e.g. Transaction reference not found on statement."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = rejectTarget;
                  const reason = rejectReason.trim() || 'Payment reference could not be verified.';
                  setRejectTarget(null);
                  void handleDecide(target, 'Rejected', reason);
                }}
                className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold"
              >
                Confirm Rejection
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Proof Image Lightbox */}
      {proofLightbox && (
        <div className="fixed inset-0 z-[130] bg-black/80 flex items-center justify-center p-4" onClick={() => setProofLightbox(null)}>
          <div className="max-w-xl w-full" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between text-white text-xs font-bold mb-2">
              <span>{proofLightbox.title}</span>
              <button type="button" onClick={() => setProofLightbox(null)} className="p-1 rounded hover:bg-white/10">
                <X className="w-5 h-5" />
              </button>
            </div>
            <img src={proofLightbox.url} alt={proofLightbox.title} className="w-full max-h-[80vh] object-contain rounded-xl bg-black" />
          </div>
        </div>
      )}

      {/* Printable Expansion Receipt Modal */}
      <ExpansionReceiptModal
        request={receiptModalReq}
        onClose={() => setReceiptModalReq(null)}
      />
    </div>
  );
};
