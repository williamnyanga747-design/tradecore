import { Settings, User } from '../types';
import { hashPassword, verifyPassword } from './hash';
import { sameId } from './idUtils';
import { getUserAssignedBranchIds, getUserAssignedStoreIds, normalizeRole } from './rbacHelper';

export function hashSupervisorPin(pin: string): string {
  return hashPassword(`PIN::${pin.trim()}`);
}

export function verifySupervisorPinValue(inputPin: string, storedPin: string | undefined | null): boolean {
  if (!inputPin || !storedPin) return false;
  const clean = inputPin.trim();
  if (clean.length < 4) return false;
  return verifyPassword(`PIN::${clean}`, storedPin) || verifyPassword(clean, storedPin);
}

export interface SupervisorPinCheckResult {
  authorized: boolean;
  approverName?: string;
  approverRole?: string;
  reason?: string;
}

/**
 * Verifies a 4-6 digit Supervisor/Manager Approval PIN against:
 * 1) Any Admin / Super Admin in the company who has a `managerPin` set
 * 2) Branch Administrator assigned to the target branch with `managerPin` set
 * 3) Store Manager (Store Admin) assigned to the target store with `managerPin` set
 * 4) Explicit `canApproveDiscounts` / `canOverrideCreditLimit` user with `managerPin`
 * 5) Company fallback `settings.supervisorPinByCompany[companyId]`
 */
export function verifyCompanySupervisorPin(params: {
  pin: string;
  companyId: string | number | null | undefined;
  branchId?: string | number | null;
  storeId?: string | number | null;
  users: User[];
  settings?: Settings;
  requiredCapability?: 'discount' | 'credit' | 'return' | 'negative_stock' | 'void';
}): SupervisorPinCheckResult {
  const { pin, companyId, branchId, storeId, users, settings, requiredCapability } = params;
  const cleanPin = String(pin || '').trim();
  if (!/^\d{4,6}$/.test(cleanPin)) {
    return { authorized: false, reason: 'Supervisor PIN must be 4 to 6 digits.' };
  }

  const eligibleApprovers = (users || []).filter(u => {
    if (!u || u.status === 'Blocked') return false;
    if (!u.managerPin) return false;
    const role = normalizeRole(u);
    if (role === 'Super Admin') return true;
    const userCo = u.companyId ?? (u as any).company_id;
    if (companyId != null && userCo != null && !sameId(userCo, companyId)) return false;

    if (role === 'Admin') return true;
    if (requiredCapability === 'credit' && u.canOverrideCreditLimit) return true;
    if (requiredCapability === 'discount' && u.canApproveDiscounts) return true;
    if (requiredCapability === 'return' && u.canProcessReturns) return true;

    if (role === 'Branch Administrator') {
      if (requiredCapability === 'credit' && u.canOverrideCreditLimit === false) return false;
      const bIds = getUserAssignedBranchIds(u);
      return bIds.length === 0 || (branchId != null && bIds.some(b => sameId(b, branchId)));
    }
    if (role === 'Store Admin') {
      if (requiredCapability === 'credit') return Boolean(u.canOverrideCreditLimit);
      const sIds = getUserAssignedStoreIds(u);
      const bIds = getUserAssignedBranchIds(u);
      if (sIds.length > 0) return storeId != null && sIds.some(s => sameId(s, storeId));
      if (bIds.length > 0) return branchId != null && bIds.some(b => sameId(b, branchId));
      return true;
    }
    return false;
  });

  for (const approver of eligibleApprovers) {
    if (verifySupervisorPinValue(cleanPin, approver.managerPin)) {
      return {
        authorized: true,
        approverName: approver.name || approver.username,
        approverRole: approver.role
      };
    }
  }

  // Fallback company-level supervisor PIN
  if (companyId != null && settings?.supervisorPinByCompany) {
    const companyPinHash = settings.supervisorPinByCompany[String(companyId)];
    if (companyPinHash && verifySupervisorPinValue(cleanPin, companyPinHash)) {
      return {
        authorized: true,
        approverName: 'Company Supervisor PIN',
        approverRole: 'Admin'
      };
    }
  }

  return { authorized: false, reason: 'Invalid Supervisor PIN or approver lacks scope for this store/branch.' };
}
