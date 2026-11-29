import { Branch, Settings, Store, User } from '../types';
import { sameId, sv } from './idUtils';

export type CanonicalRole =
  | 'Super Admin'
  | 'Admin'
  | 'Branch Administrator'
  | 'Store Admin'
  | 'Wholesaler'
  | 'Retailer';

export function normalizeRole(userOrRole: Pick<User, 'role' | 'isRoot' | 'username'> | string | null | undefined): CanonicalRole {
  if (!userOrRole) return 'Retailer';
  if (typeof userOrRole !== 'string') {
    if (userOrRole.isRoot) return 'Super Admin';
    const uname = String(userOrRole.username || '').trim().toLowerCase();
    if (uname === 'root_mandate' || uname === 'superadmin') return 'Super Admin';
  }
  const raw = typeof userOrRole === 'string' ? userOrRole : String(userOrRole.role || '');
  const norm = raw.trim().toLowerCase();
  if (['super admin', 'superadmin', 'super_admin', 'root', 'root_mandate'].includes(norm)) return 'Super Admin';
  if (['admin', 'administrator', 'company administrator', 'company admin'].includes(norm)) return 'Admin';
  if (['branch administrator', 'branch admin', 'branch manager'].includes(norm)) return 'Branch Administrator';
  if (['store admin', 'store administrator', 'store manager'].includes(norm)) return 'Store Admin';
  if (norm === 'wholesaler') return 'Wholesaler';
  if (['retailer', 'cashier', 'seller'].includes(norm)) return 'Retailer';
  return 'Retailer';
}

export function getRoleDisplayLabel(role: string | null | undefined): string {
  const c = normalizeRole(role || '');
  if (c === 'Store Admin') return 'Store Manager (Store Admin)';
  return c;
}

export function isSuperScopeRole(user: Pick<User, 'role' | 'isRoot' | 'username'> | null | undefined): boolean {
  return normalizeRole(user) === 'Super Admin';
}

export function isCompanyAdminRole(user: Pick<User, 'role' | 'isRoot' | 'username'> | null | undefined): boolean {
  const c = normalizeRole(user);
  return c === 'Super Admin' || c === 'Admin';
}

export function isBranchAdminRole(user: Pick<User, 'role' | 'isRoot' | 'username'> | null | undefined): boolean {
  return normalizeRole(user) === 'Branch Administrator';
}

export function isStoreManagerRole(user: Pick<User, 'role' | 'isRoot' | 'username'> | null | undefined): boolean {
  return normalizeRole(user) === 'Store Admin';
}

export function isManagerialRole(user: Pick<User, 'role' | 'isRoot' | 'username'> | null | undefined): boolean {
  const c = normalizeRole(user);
  return c === 'Super Admin' || c === 'Admin' || c === 'Branch Administrator' || c === 'Store Admin';
}

export function getUserAssignedBranchIds(user: Partial<User> | null | undefined): string[] {
  if (!user) return [];
  const raw = [
    ...(Array.isArray(user.assignedBranchIds) ? user.assignedBranchIds : []),
    ...(Array.isArray(user.branchIds) ? user.branchIds : []),
    ...(user.branchId != null ? [user.branchId] : [])
  ];
  return raw
    .map(id => sv(id))
    .filter((id, idx, arr) => id !== '' && id !== 'none' && id !== 'all' && arr.indexOf(id) === idx);
}

export function getUserAssignedStoreIds(user: Partial<User> | null | undefined): string[] {
  if (!user) return [];
  const raw = [
    ...(Array.isArray(user.assignedStoreIds) ? user.assignedStoreIds : []),
    ...(Array.isArray(user.storeIds) ? user.storeIds : []),
    ...(user.storeId != null ? [user.storeId] : [])
  ];
  return raw
    .map(id => sv(id))
    .filter((id, idx, arr) => id !== '' && id !== 'none' && id !== 'all' && arr.indexOf(id) === idx);
}

/**
 * Resolves the permitted stores for any user within a company.
 * - Super Admin & Company Admin: all active stores in company
 * - Branch Administrator: stores inside assignedBranchIds (or assignedStoreIds if specified)
 * - Store Manager (Store Admin): assignedStoreIds if assigned, else stores in assignedBranchIds
 * - Wholesaler & Retailer: strictly locked to assignedStoreIds (fixing the old Wholesaler store-unlock bypass!)
 */
export function getAllowedStoresForUser(params: {
  user: Partial<User> | null | undefined;
  stores: Store[];
  branches: Branch[];
  activeCompanyId?: string | number | null;
  activeBranchId?: string | number | null;
}): Store[] {
  const { user, stores, branches, activeCompanyId, activeBranchId } = params;
  const activeStores = (stores || []).filter(s => s && !s.isDeleted);
  if (!user) return activeStores;

  const role = normalizeRole(user as User);
  const companyId = role === 'Super Admin'
    ? activeCompanyId
    : (user.companyId ?? (user as any).company_id ?? activeCompanyId);

  const inCompany = (st: Store): boolean => {
    if (role === 'Super Admin' && (!companyId || String(companyId) === 'all')) return true;
    const stCo = (st as any).companyId ?? (st as any).company_id;
    if (stCo != null && String(stCo) !== '' && companyId != null) {
      return sameId(stCo, companyId);
    }
    const br = branches.find(b => b && sameId(b.id, st.branchId));
    if (br && companyId != null) {
      return sameId(br.companyId, companyId);
    }
    return !companyId;
  };

  let scoped = activeStores.filter(inCompany);

  if (activeBranchId && String(activeBranchId) !== 'all') {
    scoped = scoped.filter(st => sameId(st.branchId, activeBranchId));
  }

  if (role === 'Super Admin' || role === 'Admin') {
    return scoped;
  }

  const assignedStores = getUserAssignedStoreIds(user);
  const assignedBranches = getUserAssignedBranchIds(user);

  // Wholesaler, Retailer, and Store Manager with explicit store(s) are strictly bound to those stores
  if (assignedStores.length > 0 && (role === 'Retailer' || role === 'Wholesaler' || role === 'Store Admin')) {
    return scoped.filter(st => assignedStores.some(sid => sameId(sid, st.id)));
  }

  if (assignedBranches.length > 0) {
    return scoped.filter(st => assignedBranches.some(bid => sameId(bid, st.branchId)));
  }

  if (assignedStores.length > 0) {
    return scoped.filter(st => assignedStores.some(sid => sameId(sid, st.id)));
  }

  return scoped;
}

export function isUserStoreLocked(user: Partial<User> | null | undefined): boolean {
  if (!user) return false;
  const role = normalizeRole(user as User);
  if (role === 'Super Admin' || role === 'Admin') return false;
  const assignedStores = getUserAssignedStoreIds(user);
  if (assignedStores.length === 1 && (role === 'Retailer' || role === 'Wholesaler' || role === 'Store Admin')) {
    return true;
  }
  return false;
}

// --- Granular Action-Level Capabilities ---

export function canViewCostAndProfit(user: Partial<User> | null | undefined): boolean {
  if (!user) return false;
  if (typeof user.canViewCostPrice === 'boolean') return user.canViewCostPrice;
  const role = normalizeRole(user as User);
  return role === 'Super Admin' || role === 'Admin' || role === 'Branch Administrator' || role === 'Store Admin';
}

export function canManageStockItems(user: Partial<User> | null | undefined): boolean {
  if (!user) return false;
  if (typeof user.canEditStock === 'boolean') return user.canEditStock;
  const role = normalizeRole(user as User);
  return role === 'Super Admin' || role === 'Admin' || role === 'Branch Administrator' || role === 'Store Admin';
}

export function canApproveExpenses(user: Partial<User> | null | undefined): boolean {
  if (!user) return false;
  const role = normalizeRole(user as User);
  return role === 'Super Admin' || role === 'Admin' || role === 'Branch Administrator' || role === 'Store Admin';
}

export function canManageSellerWallet(user: Partial<User> | null | undefined): boolean {
  if (!user) return false;
  const role = normalizeRole(user as User);
  return role === 'Super Admin' || role === 'Admin';
}

export function canBypassCreditLimit(user: Partial<User> | null | undefined): boolean {
  if (!user) return false;
  if (typeof user.canOverrideCreditLimit === 'boolean') return user.canOverrideCreditLimit;
  const role = normalizeRole(user as User);
  return role === 'Super Admin' || role === 'Admin' || role === 'Branch Administrator';
}

export function canProcessReturnsWithoutPin(user: Partial<User> | null | undefined): boolean {
  if (!user) return false;
  if (typeof user.canProcessReturns === 'boolean') return user.canProcessReturns;
  const role = normalizeRole(user as User);
  return role === 'Super Admin' || role === 'Admin' || role === 'Branch Administrator' || role === 'Store Admin';
}

export function getMaxDiscountPercentWithoutPin(user: Partial<User> | null | undefined): number {
  if (!user) return 0;
  if (typeof user.maxDiscountPercent === 'number' && Number.isFinite(user.maxDiscountPercent)) {
    return Math.max(0, user.maxDiscountPercent);
  }
  if (user.canApproveDiscounts) return 100;
  const role = normalizeRole(user as User);
  if (role === 'Super Admin' || role === 'Admin') return 100;
  if (role === 'Branch Administrator') return 25;
  if (role === 'Store Admin') return 15;
  if (role === 'Wholesaler') return 10;
  return 5; // Retailer default max discount before Supervisor PIN
}

export const ALL_TOGGLEABLE_FEATURE_FLAGS: Array<{ id: string; label: string }> = [
  { id: 'manufacturing', label: 'Manufacturing & Production' },
  { id: 'quotations', label: 'Quotations / Proforma Invoices' },
  { id: 'sales-returns', label: 'Sales Returns & Credit Notes' },
  { id: 'stocktake', label: 'Physical Stocktake & Audits' },
  { id: 'ai-copilot', label: 'AI Copilot & Predictive Analytics' },
  { id: 'marketplace-orders', label: 'Marketplace Orders & Storefront' },
  { id: 'affiliate-program', label: 'Affiliate / Wakala Program' },
  { id: 'accounting', label: 'Accounting (Tally)' }
];

/**
 * Resolves effective pages with fail-closed behavior for restricted custom lists,
 * honoring Super Admin per-company disabled feature flags and without leaking
 * Admin/Marketplace/Tax pages to Retailer/Wholesaler.
 */
export function resolveEffectiveAllowedPages(params: {
  user: Partial<User> | null | undefined;
  rolePermissions: Record<string, string[]>;
  allFullAccessPages: string[];
  settings?: Settings;
  companyId?: string | number | null;
}): string[] {
  const { user, rolePermissions, allFullAccessPages, settings, companyId } = params;
  if (!user) return [];

  const canonical = normalizeRole(user as User);
  if (canonical === 'Super Admin') {
    return Array.from(new Set(allFullAccessPages));
  }

  // If user has an explicit allowedPages array configured by Admin/Super Admin, honor it (even if minimal)
  let pages: string[];
  if (Array.isArray(user.allowedPages)) {
    pages = user.allowedPages.length > 0 ? [...user.allowedPages] : ['dashboard', 'profile'];
  } else {
    const roleKey = (user.role && rolePermissions[user.role]) ? user.role : canonical;
    pages = [...(rolePermissions[roleKey] || rolePermissions[canonical] || ['dashboard', 'profile'])];
  }

  if (canonical === 'Admin') {
    const adminSet = new Set(pages);
    adminSet.add('dashboard');
    adminSet.add('user-info');
    adminSet.add('user-access');
    adminSet.add('profile');
    pages = Array.from(adminSet);
  } else if (canonical === 'Retailer' || canonical === 'Wholesaler') {
    const systemOnlyPages = new Set([
      'companies', 'branches', 'stores', 'taxes', 'data-recovery', 'exchange-rate',
      'user-access', 'subscriptions', 'root-dashboard', 'tra-reports', 'root-disputes',
      'seller-wallet', 'marketplace-settings', 'accounting', 'tally', 'report-tax-vat', 'report-predictive-ai'
    ]);
    const explicit = Array.isArray(user.allowedPages) ? new Set(user.allowedPages) : new Set<string>();
    pages = pages.filter(p => !systemOnlyPages.has(p) || explicit.has(p));
  }

  // Apply Super Admin per-company feature flags (disabled modules)
  const targetCo = companyId ?? user.companyId ?? (user as any).company_id;
  if (targetCo != null && settings?.companyFeatureFlags) {
    const disabled = settings.companyFeatureFlags[String(targetCo)] || [];
    if (disabled.length > 0) {
      const disabledSet = new Set(disabled);
      pages = pages.filter(p => {
        if (disabledSet.has(p)) return false;
        if (disabledSet.has('accounting') && (p === 'accounting' || p === 'tally')) return false;
        if (disabledSet.has('ai-copilot') && (p === 'ai-copilot' || p === 'report-predictive-ai')) return false;
        if (disabledSet.has('marketplace-orders') && ['marketplace-orders', 'marketplace-settings', 'seller-wallet', 'seller-phase2c', 'qr-code-yangu', 'sauti-search'].includes(p)) return false;
        return true;
      });
    }
  }

  return Array.from(new Set([...pages, 'profile']));
}
