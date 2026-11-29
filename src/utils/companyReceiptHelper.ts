import { Branch, Company, CompanyReceiptSetup, Settings, Store, User } from '../types';
import { sameId } from './idUtils';

/**
 * Strictly restricts receipt configuration permissions to Company Admins (and Super Admin).
 * Branch Administrator, Store Admin, Retailer, and Wholesaler must only have read-only access.
 */
export function isCompanyAdminOnlyRole(user?: User | null): boolean {
  if (!user) return false;
  return user.role === 'Admin' || user.role === 'Super Admin';
}

export function resolveOrderCompanyId({
  order,
  companyId,
  stores = [],
  branches = []
}: {
  order?: { companyId?: string | number | null; company_id?: string | number | null; storeId?: string | number | null; store_id?: string | number | null } | null;
  companyId?: string | number | null;
  stores?: Store[];
  branches?: Branch[];
}): string | null {
  const directOrderCid = order?.companyId ?? (order as any)?.company_id;
  if (directOrderCid != null && String(directOrderCid).trim() !== '') {
    return String(directOrderCid).trim();
  }

  const orderStoreId = order?.storeId ?? (order as any)?.store_id;
  if (orderStoreId != null && String(orderStoreId).trim() !== '') {
    const store = stores.find(s => sameId(s.id, orderStoreId));
    if (store) {
      const storeCid = store.companyId ?? (store as any).company_id;
      if (storeCid != null && String(storeCid).trim() !== '') {
        return String(storeCid).trim();
      }
      if (store.branchId != null) {
        const branch = branches.find(b => sameId(b.id, store.branchId));
        const branchCid = branch?.companyId ?? (branch as any)?.company_id;
        if (branchCid != null && String(branchCid).trim() !== '') {
          return String(branchCid).trim();
        }
      }
    }
  }

  if (companyId != null && String(companyId).trim() !== '') {
    return String(companyId).trim();
  }

  return null;
}

export function getSavedReceiptSetupForCompany(
  settings: Settings | undefined,
  companyId: string | number | null | undefined
): CompanyReceiptSetup | null {
  if (companyId == null || String(companyId).trim() === '') return null;
  const cid = String(companyId).trim();
  const map = settings?.receiptConfigsByCompany || {};
  const found = map[cid] || Object.entries(map).find(([k]) => sameId(k, cid))?.[1];
  if (!found) return null;
  return {
    ...found,
    companyId: found.companyId ?? cid
  };
}

export function buildDefaultReceiptSetupForCompany({
  company,
  stores = [],
  branches = [],
  fallbackEmail = ''
}: {
  company: Company | null | undefined;
  stores?: Store[];
  branches?: Branch[];
  fallbackEmail?: string;
}): CompanyReceiptSetup {
  const cid = company?.id != null ? String(company.id) : '';
  const companyBranchIds = new Set(
    branches.filter(b => cid && sameId(b.companyId, cid)).map(b => String(b.id))
  );
  const companyStore = stores.find(
    s =>
      !s.isDeleted &&
      cid &&
      (sameId(s.companyId, cid) || (s.branchId != null && companyBranchIds.has(String(s.branchId))))
  );

  const addressParts = [
    company?.addressText,
    (company as any)?.street,
    (company as any)?.ward,
    (company as any)?.district,
    (company as any)?.region
  ].filter(Boolean);
  const resolvedAddress =
    company?.addressText ||
    (addressParts.length > 0 ? addressParts.join(', ') : '') ||
    companyStore?.location ||
    companyStore?.address ||
    '';

  return {
    companyId: cid,
    companyName: company?.name || '',
    address: resolvedAddress,
    phone: company?.phone || company?.whatsappNumber || companyStore?.phone || '',
    email: (company as any)?.email || fallbackEmail || '',
    tinNumber: company?.tinNumber || (company as any)?.tin_number || '',
    logo: company?.logoUrl || (company as any)?.logo_url || null,
    isConfigured: false
  };
}

export interface ResolvedOrderCompanyDetails {
  companyId: string | null;
  company: Company | null;
  setup: CompanyReceiptSetup | null;
  name: string;
  address: string;
  phone: string;
  email: string;
  tinNumber: string;
  logo: string | null;
  isConfigured: boolean;
  isDemo: boolean;
}

/**
 * Resolves company receipt details strictly for the target order/company without ever falling
 * back to hardcoded demo data ('Singida Grain Millers Ltd') in live company views.
 */
export function resolveOrderCompanyDetails({
  order,
  companyId,
  companies = [],
  branches = [],
  stores = [],
  settings
}: {
  order?: { companyId?: string | number | null; company_id?: string | number | null; storeId?: string | number | null; store_id?: string | number | null } | null;
  companyId?: string | number | null;
  companies?: Company[];
  branches?: Branch[];
  stores?: Store[];
  settings?: Settings;
}): ResolvedOrderCompanyDetails {
  const resolvedCid = resolveOrderCompanyId({ order, companyId, stores, branches });
  const company = resolvedCid ? companies.find(c => sameId(c.id, resolvedCid)) || null : null;
  const isDemo = !!company?.isDemo;
  const savedSetup = getSavedReceiptSetupForCompany(settings, resolvedCid);

  if (savedSetup && savedSetup.isConfigured) {
    return {
      companyId: resolvedCid,
      company,
      setup: savedSetup,
      name: savedSetup.companyName || company?.name || '',
      address: savedSetup.address || '',
      phone: savedSetup.phone || '',
      email: savedSetup.email || '',
      tinNumber: savedSetup.tinNumber || company?.tinNumber || '',
      logo: savedSetup.logo ?? company?.logoUrl ?? null,
      isConfigured: true,
      isDemo
    };
  }

  // Demo companies keep demo-mode preview defaults so demo tours work cleanly,
  // while live companies MUST show "Company details not setup" and block invoicing.
  if (isDemo && company) {
    const draft = buildDefaultReceiptSetupForCompany({ company, stores, branches });
    return {
      companyId: resolvedCid,
      company,
      setup: savedSetup,
      name: draft.companyName || company.name,
      address: draft.address || 'Demo Store Branch',
      phone: draft.phone || '',
      email: draft.email || '',
      tinNumber: draft.tinNumber || '',
      logo: draft.logo || company.logoUrl || null,
      isConfigured: true,
      isDemo: true
    };
  }

  return {
    companyId: resolvedCid,
    company,
    setup: savedSetup,
    name: '',
    address: '',
    phone: '',
    email: '',
    tinNumber: '',
    logo: null,
    isConfigured: false,
    isDemo: false
  };
}

export interface ResolvedReceiptHierarchyContacts {
  company: ResolvedOrderCompanyDetails;
  store: Store | null;
  branch: Branch | null;
  storeName: string;
  storeLocation: string;
  storePhone: string;
  branchName: string;
  branchPhone: string;
  companyName: string;
  companyPhone: string;
  assistanceContacts: Array<{
    tier: 'store' | 'branch' | 'company';
    label: string;
    entityName: string;
    phone: string;
  }>;
}

/**
 * Resolves company-scoped receipt contact hierarchy across Store, Branch, and Company levels
 * so customers seeking assistance on receipts/invoices can reach any of the 3 tiers directly.
 * Strictly isolates tenants: never attaches a store or branch belonging to another company.
 */
export function resolveReceiptHierarchyContacts({
  order,
  companyId,
  storeId,
  branchId,
  companies = [],
  branches = [],
  stores = [],
  settings
}: {
  order?: {
    companyId?: string | number | null;
    company_id?: string | number | null;
    storeId?: string | number | null;
    store_id?: string | number | null;
    branchId?: string | number | null;
    branch_id?: string | number | null;
  } | null;
  companyId?: string | number | null;
  storeId?: string | number | null;
  branchId?: string | number | null;
  companies?: Company[];
  branches?: Branch[];
  stores?: Store[];
  settings?: Settings;
}): ResolvedReceiptHierarchyContacts {
  const companyDetails = resolveOrderCompanyDetails({
    order,
    companyId,
    companies,
    branches,
    stores,
    settings
  });

  const targetCid = companyDetails.companyId;
  const targetStoreId = storeId ?? order?.storeId ?? (order as any)?.store_id ?? null;

  const belongsToCompany = (entityCid: string | number | null | undefined, entityBranchId?: string | number | null) => {
    if (!targetCid) return true;
    if (entityCid != null && String(entityCid).trim() !== '') {
      return sameId(entityCid, targetCid);
    }
    if (entityBranchId != null && String(entityBranchId).trim() !== '') {
      const parentBranch = branches.find(b => sameId(b.id, entityBranchId));
      if (parentBranch) {
        return sameId(parentBranch.companyId ?? (parentBranch as any).company_id, targetCid);
      }
    }
    return false;
  };

  let resolvedStore: Store | null = null;
  if (targetStoreId != null && String(targetStoreId).trim() !== '') {
    const candidateStore = stores.find(s => !s.isDeleted && sameId(s.id, targetStoreId))
      || stores.find(s => sameId(s.id, targetStoreId))
      || null;
    if (candidateStore && belongsToCompany(candidateStore.companyId ?? (candidateStore as any).company_id, candidateStore.branchId ?? (candidateStore as any).branch_id)) {
      resolvedStore = candidateStore;
    }
  }

  const targetBranchId =
    branchId ??
    order?.branchId ??
    (order as any)?.branch_id ??
    resolvedStore?.branchId ??
    (resolvedStore as any)?.branch_id ??
    null;

  let resolvedBranch: Branch | null = null;
  if (targetBranchId != null && String(targetBranchId).trim() !== '') {
    const candidateBranch = branches.find(b => !b.isDeleted && sameId(b.id, targetBranchId))
      || branches.find(b => sameId(b.id, targetBranchId))
      || null;
    if (candidateBranch && belongsToCompany(candidateBranch.companyId ?? (candidateBranch as any).company_id)) {
      resolvedBranch = candidateBranch;
    }
  }

  const configuredOrDemo = companyDetails.isConfigured || companyDetails.isDemo;
  const storeName = (resolvedStore?.name || '').trim();
  const storeLocation = (resolvedStore?.location || resolvedStore?.address || '').trim();
  const storePhone = (resolvedStore?.phone || '').trim();
  const branchName = (resolvedBranch?.name || '').trim();
  const branchPhone = (resolvedBranch?.phone || '').trim();
  const companyName = configuredOrDemo ? (companyDetails.name || '').trim() : '';
  const companyPhone = configuredOrDemo ? (companyDetails.phone || '').trim() : '';

  const assistanceContacts: ResolvedReceiptHierarchyContacts['assistanceContacts'] = [];
  if (storePhone) {
    assistanceContacts.push({
      tier: 'store',
      label: 'Store Tel',
      entityName: storeName || 'Store',
      phone: storePhone
    });
  }
  if (branchPhone) {
    assistanceContacts.push({
      tier: 'branch',
      label: 'Branch Tel',
      entityName: branchName || 'Branch',
      phone: branchPhone
    });
  }
  if (companyPhone) {
    assistanceContacts.push({
      tier: 'company',
      label: 'Company Tel',
      entityName: companyName || 'Company',
      phone: companyPhone
    });
  }

  return {
    company: companyDetails,
    store: resolvedStore,
    branch: resolvedBranch,
    storeName,
    storeLocation,
    storePhone,
    branchName,
    branchPhone,
    companyName,
    companyPhone,
    assistanceContacts
  };
}

