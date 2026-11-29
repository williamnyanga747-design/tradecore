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
import { sameId, sv } from './idUtils';
import { normalizeRole } from './rbacHelper';

export const FREE_BRANCHES_PER_COMPANY = 5;
export const FREE_STORES_PER_BRANCH = 3;
export const DEFAULT_EXTRA_BRANCH_PRICE_TZS = 20000;
export const DEFAULT_EXTRA_STORE_PRICE_TZS = 10000;

export interface QuotaSummary {
  used: number;
  limit: number;
  freeBase: number;
  paidExtraSlots: number;
  remaining: number;
  percentUsed: number;
  isLimitReached: boolean;
  isGrandfathered: boolean;
  pendingRequest: ExpansionPaymentRequest | null;
}

export interface ExpansionPriceQuote {
  amount: number;
  amountTzs: number;
  currencyCode: string;
  exchangeRateUsed: number;
  formatted: string;
}

export function isRootMandateUser(user: Partial<User> | null | undefined): boolean {
  if (!user) return false;
  if (user.isRoot === true) return true;
  return String(user.username || '').trim().toLowerCase() === 'root_mandate';
}

export function canUserRequestOrPayExpansion(user: Partial<User> | null | undefined, targetCompanyId?: string | number | null): boolean {
  if (!user) return false;
  if (isRootMandateUser(user)) return true;
  const role = normalizeRole(user as User);
  // Prompt rule: "Only Company Admin can pay for expansion. Branch Admin cannot pay for new Branch.
  // Retailer, Wholesaler, Agent cannot pay or add Branch / Store beyond limit."
  if (role === 'Super Admin') return true;
  if (role !== 'Admin') return false;
  if (targetCompanyId != null && user.companyId != null) {
    return sameId(user.companyId, targetCompanyId);
  }
  return true;
}

export function canUserApproveExpansion(user: Partial<User> | null | undefined): boolean {
  if (!user) return false;
  return normalizeRole(user as User) === 'Super Admin';
}

export function canUserManageGlobalExpansionPricing(user: Partial<User> | null | undefined): boolean {
  // Prompt rule: "Only root_mandate can change global prices and override limits."
  return isRootMandateUser(user);
}

export function getCompanyActiveBranches(companyId: string | number, branches: Branch[]): Branch[] {
  const cid = sv(companyId);
  if (!cid) return [];
  return (branches || []).filter(b => {
    if (!b || b.isDeleted) return false;
    const bCid = (b as any).companyId ?? (b as any).company_id;
    return sameId(bCid, cid);
  });
}

export function getBranchActiveStores(branchId: string | number, stores: Store[]): Store[] {
  const bid = sv(branchId);
  if (!bid) return [];
  return (stores || []).filter(s => {
    if (!s || s.isDeleted) return false;
    const sBid = (s as any).branchId ?? (s as any).branch_id;
    return sameId(sBid, bid);
  });
}

export function getCompanyBranchQuota(params: {
  company: Partial<Company> | null | undefined;
  companyId?: string | number | null;
  branches: Branch[];
  expansionRequests?: ExpansionPaymentRequest[];
}): QuotaSummary {
  const { company, branches, expansionRequests = [] } = params;
  const cid = company?.id ?? params.companyId ?? '';
  const activeBranches = cid ? getCompanyActiveBranches(cid, branches) : [];
  const used = activeBranches.length;

  const approvedBranchRequests = cid
    ? expansionRequests.filter(r => r.type === 'extra_branch' && r.status === 'Approved' && sameId(r.companyId, cid)).length
    : 0;
  const paidExtraSlots = Math.max(Number(company?.extraBranchSlots || 0), approvedBranchRequests);
  const grandfatheredBase = Number(company?.grandfatheredBranchBase || 0);
  const limit = Math.max(FREE_BRANCHES_PER_COMPANY, grandfatheredBase) + paidExtraSlots;
  const remaining = Math.max(0, limit - used);
  const isLimitReached = used >= limit;
  const isGrandfathered = used > limit;
  const percentUsed = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100;

  const pendingRequest = cid
    ? (expansionRequests.find(r => r.type === 'extra_branch' && r.status === 'Pending' && sameId(r.companyId, cid)) || null)
    : null;

  return {
    used,
    limit,
    freeBase: FREE_BRANCHES_PER_COMPANY,
    paidExtraSlots,
    remaining,
    percentUsed,
    isLimitReached,
    isGrandfathered,
    pendingRequest,
  };
}

export function getBranchStoreQuota(params: {
  branch: Partial<Branch> | null | undefined;
  company?: Partial<Company> | null | undefined;
  stores: Store[];
  expansionRequests?: ExpansionPaymentRequest[];
}): QuotaSummary {
  const { branch, company, stores, expansionRequests = [] } = params;
  const bid = branch?.id ?? '';
  const cid = branch?.companyId ?? (branch as any)?.company_id ?? company?.id ?? '';
  const activeStores = bid ? getBranchActiveStores(bid, stores) : [];
  const used = activeStores.length;

  const approvedStoreRequests = bid
    ? expansionRequests.filter(
        r =>
          r.type === 'extra_store' &&
          r.status === 'Approved' &&
          sameId(r.branchId, bid) &&
          (!cid || sameId(r.companyId, cid))
      ).length
    : 0;

  const paidFromCompany = bid ? Number(company?.extraStoreSlotsByBranch?.[String(bid)] || 0) : 0;
  const paidFromBranch = Number(branch?.extraStoreSlots || 0);
  const paidExtraSlots = Math.max(paidFromCompany, paidFromBranch, approvedStoreRequests);

  const gfCompany = bid ? Number(company?.grandfatheredStoreBaseByBranch?.[String(bid)] || 0) : 0;
  const gfBranch = Number(branch?.grandfatheredStoreBase || 0);
  const grandfatheredBase = Math.max(gfCompany, gfBranch);

  const limit = Math.max(FREE_STORES_PER_BRANCH, grandfatheredBase) + paidExtraSlots;
  const remaining = Math.max(0, limit - used);
  const isLimitReached = used >= limit;
  const isGrandfathered = used > limit;
  const percentUsed = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100;

  const pendingRequest = bid
    ? (expansionRequests.find(
        r =>
          r.type === 'extra_store' &&
          r.status === 'Pending' &&
          sameId(r.branchId, bid) &&
          (!cid || sameId(r.companyId, cid))
      ) || null)
    : null;

  return {
    used,
    limit,
    freeBase: FREE_STORES_PER_BRANCH,
    paidExtraSlots,
    remaining,
    percentUsed,
    isLimitReached,
    isGrandfathered,
    pendingRequest,
  };
}

export function calculateExpansionPrice(params: {
  type: ExpansionType;
  company?: Partial<Company> | null;
  settings?: Partial<Settings> | null;
  currencies?: Currency[];
}): ExpansionPriceQuote {
  const { type, company, settings, currencies = [] } = params;
  const baseTzs =
    type === 'extra_branch'
      ? Number(settings?.expansionPricing?.extraBranchPriceTzs ?? DEFAULT_EXTRA_BRANCH_PRICE_TZS)
      : Number(settings?.expansionPricing?.extraStorePriceTzs ?? DEFAULT_EXTRA_STORE_PRICE_TZS);
  const safeBaseTzs = Number.isFinite(baseTzs) && baseTzs >= 0 ? baseTzs : (type === 'extra_branch' ? DEFAULT_EXTRA_BRANCH_PRICE_TZS : DEFAULT_EXTRA_STORE_PRICE_TZS);

  const cidKey = company?.id != null ? String(company.id) : '';
  const coCurrency = String(
    company?.currencyCode ||
      company?.currency ||
      (cidKey ? settings?.companyCurrencies?.[cidKey] : undefined) ||
      settings?.currency ||
      'TZS'
  )
    .trim()
    .toUpperCase();

  if (coCurrency === 'TZS') {
    const rounded = Math.round(safeBaseTzs);
    return {
      amount: rounded,
      amountTzs: rounded,
      currencyCode: 'TZS',
      exchangeRateUsed: 1,
      formatted: `${rounded.toLocaleString('en-US')} TZS`,
    };
  }

  // Determine 1 unit of coCurrency -> X TZS
  const currencyRow = currencies.find(c => String(c.code || '').trim().toUpperCase() === coCurrency);
  const companyCustomRate = Number(
    company?.exchangeRate ?? (cidKey ? settings?.companyExchangeRates?.[cidKey as any] : undefined) ?? 0
  );

  let rateToTzs = 1;
  if (coCurrency === 'USD') {
    if (Number.isFinite(companyCustomRate) && companyCustomRate > 10) {
      rateToTzs = companyCustomRate;
    } else if (currencyRow && Number(currencyRow.exchangeRate) > 0) {
      rateToTzs = Number(currencyRow.exchangeRate);
    } else {
      rateToTzs = 2600;
    }
  } else if (currencyRow && Number(currencyRow.exchangeRate) > 0) {
    rateToTzs = Number(currencyRow.exchangeRate);
  } else if (Number.isFinite(companyCustomRate) && companyCustomRate > 0) {
    // Fallback via USD rate
    const usdToTzs = Number(currencies.find(c => c.code === 'USD')?.exchangeRate || 2600);
    rateToTzs = usdToTzs / companyCustomRate;
  }

  const rawConverted = rateToTzs > 0 ? safeBaseTzs / rateToTzs : safeBaseTzs;
  const amount = Math.round(rawConverted * 100) / 100;
  const symMap: Record<string, string> = { USD: '$', EUR: '€', GBP: '£', KES: 'KSh', UGX: 'USh', UGD: 'USh', RWF: 'RF' };
  const sym = currencyRow?.symbol || symMap[coCurrency] || coCurrency;
  const formatted = `${sym} ${amount.toLocaleString('en-US', { minimumFractionDigits: amount % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`;

  return {
    amount,
    amountTzs: safeBaseTzs,
    currencyCode: coCurrency,
    exchangeRateUsed: rateToTzs,
    formatted,
  };
}

/**
 * Validates whether adding a new Branch is permitted for the given company.
 * Editing an existing branch is always permitted (not counted as a new slot).
 */
export function validateBranchCreationQuota(params: {
  isNewBranch: boolean;
  company: Partial<Company> | null | undefined;
  companyId: string | number;
  branches: Branch[];
  expansionRequests?: ExpansionPaymentRequest[];
  settings?: Partial<Settings> | null;
  currencies?: Currency[];
}): { allowed: boolean; quota: QuotaSummary; quote: ExpansionPriceQuote; reason?: string } {
  const { isNewBranch, company, companyId, branches, expansionRequests = [], settings, currencies } = params;
  const quota = getCompanyBranchQuota({ company, companyId, branches, expansionRequests });
  const quote = calculateExpansionPrice({ type: 'extra_branch', company, settings, currencies });
  if (!isNewBranch) return { allowed: true, quota, quote };
  if (quota.isLimitReached) {
    return {
      allowed: false,
      quota,
      quote,
      reason: `Branch limit reached (${quota.used}/${quota.limit}). Pay ${quote.formatted} to unlock 1 extra branch slot.`,
    };
  }
  return { allowed: true, quota, quote };
}

/**
 * Validates whether adding a new Store to a specific Branch is permitted.
 * Editing an existing store is always permitted.
 */
export function validateStoreCreationQuota(params: {
  isNewStore: boolean;
  branch: Partial<Branch> | null | undefined;
  company?: Partial<Company> | null | undefined;
  stores: Store[];
  expansionRequests?: ExpansionPaymentRequest[];
  settings?: Partial<Settings> | null;
  currencies?: Currency[];
}): { allowed: boolean; quota: QuotaSummary; quote: ExpansionPriceQuote; reason?: string } {
  const { isNewStore, branch, company, stores, expansionRequests = [], settings, currencies } = params;
  const quota = getBranchStoreQuota({ branch, company, stores, expansionRequests });
  const quote = calculateExpansionPrice({ type: 'extra_store', company, settings, currencies });
  if (!isNewStore) return { allowed: true, quota, quote };
  if (quota.isLimitReached) {
    return {
      allowed: false,
      quota,
      quote,
      reason: `Store limit reached for branch "${branch?.name || 'Selected Branch'}" (${quota.used}/${quota.limit}). Pay ${quote.formatted} to unlock 1 extra store slot.`,
    };
  }
  return { allowed: true, quota, quote };
}

/**
 * Applies an approved expansion payment atomically to Company / Branch records,
 * capturing grandfathering base if the entity already exceeded the free quota
 * so that 1 approved payment always unlocks 1 actionable new slot.
 */
export function applyApprovedExpansionToEntities(params: {
  request: ExpansionPaymentRequest;
  companies: Company[];
  branches: Branch[];
  stores: Store[];
}): { companies: Company[]; branches: Branch[]; oldLimit: number; newLimit: number } {
  const { request, companies, branches, stores } = params;
  const cid = String(request.companyId);

  if (request.type === 'extra_branch') {
    const comp = companies.find(c => sameId(c.id, cid));
    const activeCount = getCompanyActiveBranches(cid, branches).length;
    const prevBase = Math.max(FREE_BRANCHES_PER_COMPANY, Number(comp?.grandfatheredBranchBase || 0));
    const prevPaid = Number(comp?.extraBranchSlots || 0);
    const prevEffective = prevBase + prevPaid;
    // Grandfather existing branches if activeCount > prevEffective before unlocking +1
    const nextGrandfatheredBase = activeCount > prevEffective ? activeCount : prevBase;
    const nextPaid = prevPaid + 1;
    const oldLimit = prevEffective;
    const newLimit = nextGrandfatheredBase + nextPaid;

    const nextCompanies = companies.map(c =>
      sameId(c.id, cid)
        ? {
            ...c,
            extraBranchSlots: nextPaid,
            ...(nextGrandfatheredBase > FREE_BRANCHES_PER_COMPANY ? { grandfatheredBranchBase: nextGrandfatheredBase } : {}),
          }
        : c
    );
    return { companies: nextCompanies, branches, oldLimit, newLimit };
  }

  // extra_store scoped strictly to request.branchId
  const bid = String(request.branchId || '');
  const comp = companies.find(c => sameId(c.id, cid));
  const br = branches.find(b => sameId(b.id, bid));
  const activeStoreCount = bid ? getBranchActiveStores(bid, stores).length : 0;

  const prevBase = Math.max(
    FREE_STORES_PER_BRANCH,
    Number(comp?.grandfatheredStoreBaseByBranch?.[bid] || 0),
    Number(br?.grandfatheredStoreBase || 0)
  );
  const prevPaid = Math.max(
    Number(comp?.extraStoreSlotsByBranch?.[bid] || 0),
    Number(br?.extraStoreSlots || 0)
  );
  const prevEffective = prevBase + prevPaid;
  const nextGrandfatheredBase = activeStoreCount > prevEffective ? activeStoreCount : prevBase;
  const nextPaid = prevPaid + 1;
  const oldLimit = prevEffective;
  const newLimit = nextGrandfatheredBase + nextPaid;

  const nextCompanies = companies.map(c => {
    if (!sameId(c.id, cid)) return c;
    return {
      ...c,
      extraStoreSlotsByBranch: {
        ...(c.extraStoreSlotsByBranch || {}),
        [bid]: nextPaid,
      },
      ...(nextGrandfatheredBase > FREE_STORES_PER_BRANCH
        ? {
            grandfatheredStoreBaseByBranch: {
              ...(c.grandfatheredStoreBaseByBranch || {}),
              [bid]: nextGrandfatheredBase,
            },
          }
        : {}),
    };
  });

  const nextBranches = branches.map(b =>
    sameId(b.id, bid)
      ? {
          ...b,
          extraStoreSlots: nextPaid,
          ...(nextGrandfatheredBase > FREE_STORES_PER_BRANCH ? { grandfatheredStoreBase: nextGrandfatheredBase } : {}),
        }
      : b
  );

  return { companies: nextCompanies, branches: nextBranches, oldLimit, newLimit };
}
