import {
  Branch,
  PushEventType,
  Store,
  User,
  UserNotificationSettings,
} from '../types';
import { sameId, sv } from './idUtils';
import {
  getUserAssignedBranchIds,
  getUserAssignedStoreIds,
  normalizeRole,
} from './rbacHelper';

export class BroadcastRejectedError extends Error {
  constructor(message = 'Broadcast notifications to ALL_USERS are strictly forbidden.') {
    super(message);
    this.name = 'BroadcastRejectedError';
  }
}

export interface PushEventMetaItem {
  type: PushEventType;
  label: string;
  description: string;
  defaultPage: string;
  iconKey: string;
}

export const PUSH_EVENT_META: Record<PushEventType, PushEventMetaItem> = {
  new_sales_order: {
    type: 'new_sales_order',
    label: 'New Sales Orders',
    description: 'Order created in your store, branch, or company',
    defaultPage: 'sales-order',
    iconKey: 'shopping-bag',
  },
  customer_payment: {
    type: 'customer_payment',
    label: 'Customer Payments & Debt Settlements',
    description: 'Full, partial, or credit balance payment recorded',
    defaultPage: 'sales-order',
    iconKey: 'credit-card',
  },
  quotation_created: {
    type: 'quotation_created',
    label: 'New Quotations / Proformas',
    description: 'Proforma or sales quotation generated',
    defaultPage: 'quotations',
    iconKey: 'file-text',
  },
  quotation_accepted: {
    type: 'quotation_accepted',
    label: 'Quotations Accepted',
    description: 'Customer accepted a quotation for conversion',
    defaultPage: 'quotations',
    iconKey: 'check-circle',
  },
  quotation_rejected: {
    type: 'quotation_rejected',
    label: 'Quotations Rejected',
    description: 'Quotation declined or expired',
    defaultPage: 'quotations',
    iconKey: 'x-circle',
  },
  return_requested: {
    type: 'return_requested',
    label: 'New Return Requests',
    description: 'Sales return or credit note requested for approval',
    defaultPage: 'sales-returns',
    iconKey: 'rotate-ccw',
  },
  return_approved: {
    type: 'return_approved',
    label: 'Returns Approved',
    description: 'Return request / credit note approved',
    defaultPage: 'sales-returns',
    iconKey: 'check-circle',
  },
  return_rejected: {
    type: 'return_rejected',
    label: 'Returns Rejected',
    description: 'Return request declined',
    defaultPage: 'sales-returns',
    iconKey: 'x-circle',
  },
  stock_low: {
    type: 'stock_low',
    label: 'Low Stock Alerts',
    description: 'Store product stock dropped below minimum reorder level',
    defaultPage: 'inventory-alerts',
    iconKey: 'alert-triangle',
  },
  stock_out: {
    type: 'stock_out',
    label: 'Out of Stock Alerts',
    description: 'Store product reached zero available quantity',
    defaultPage: 'inventory-alerts',
    iconKey: 'alert-octagon',
  },
  stocktake_approved: {
    type: 'stocktake_approved',
    label: 'Stocktake Variance Approved',
    description: 'Physical stock count variance posted to inventory',
    defaultPage: 'stocktake',
    iconKey: 'clipboard-check',
  },
  new_purchase_order: {
    type: 'new_purchase_order',
    label: 'New Purchase Orders',
    description: 'Supplier purchase order created or received',
    defaultPage: 'purchase-order',
    iconKey: 'truck',
  },
  supplier_payment_due: {
    type: 'supplier_payment_due',
    label: 'Supplier Payments Due',
    description: 'Payable invoice due or overdue for supplier settlement',
    defaultPage: 'supplier-payables',
    iconKey: 'calendar-clock',
  },
  company_registered: {
    type: 'company_registered',
    label: 'New Company Registrations',
    description: 'New tenant company onboarded onto platform',
    defaultPage: 'subscriptions',
    iconKey: 'building-2',
  },
  user_added: {
    type: 'user_added',
    label: 'New Users Added',
    description: 'New staff or administrator added to company',
    defaultPage: 'user-info',
    iconKey: 'user-plus',
  },
  branch_store_limit: {
    type: 'branch_store_limit',
    label: 'Branch / Store Limit Reached',
    description: 'Free quota exhausted and expansion slot required',
    defaultPage: 'branches',
    iconKey: 'layers',
  },
  expansion_submitted: {
    type: 'expansion_submitted',
    label: 'Expansion Payment Submitted',
    description: 'Extra branch or store payment awaiting approval',
    defaultPage: 'subscriptions',
    iconKey: 'receipt',
  },
  expansion_approved: {
    type: 'expansion_approved',
    label: 'Expansion Payment Approved',
    description: 'Extra branch or store slot unlocked',
    defaultPage: 'branches',
    iconKey: 'unlock',
  },
  expansion_rejected: {
    type: 'expansion_rejected',
    label: 'Expansion Payment Rejected',
    description: 'Expansion payment declined with reason',
    defaultPage: 'branches',
    iconKey: 'ban',
  },
  system_error: {
    type: 'system_error',
    label: 'Platform System Errors',
    description: 'Critical backend or service error alert',
    defaultPage: 'root-dashboard',
    iconKey: 'shield-alert',
  },
  team_chat_message: {
    type: 'team_chat_message',
    label: 'Team & Support Chat Messages',
    description: 'Unread message received when you are outside the chat',
    defaultPage: 'team-chat',
    iconKey: 'message-square',
  },
  fiscal_period_locked: {
    type: 'fiscal_period_locked',
    label: 'Fiscal Period Locked',
    description: 'Accounting period closed or locked by administration',
    defaultPage: 'accounting',
    iconKey: 'lock',
  },
  expense_budget_exceeded: {
    type: 'expense_budget_exceeded',
    label: 'Expense Budget Exceeded',
    description: 'Recorded expense crossed configured budget cap',
    defaultPage: 'expenses',
    iconKey: 'trending-up',
  },
  marketplace_order_status: {
    type: 'marketplace_order_status',
    label: 'Marketplace Order Status',
    description: 'Order confirmed, shipped, or delivered updates',
    defaultPage: 'marketplace-orders',
    iconKey: 'package-check',
  },
  agent_customer_event: {
    type: 'agent_customer_event',
    label: 'Agent Customer Activity',
    description: 'Customer payment, conversion, or return under your referral',
    defaultPage: 'affiliate-program',
    iconKey: 'award',
  },
};

export type NotificationRecipientRole =
  | 'Super Admin'
  | 'Admin'
  | 'Branch Administrator'
  | 'Store Admin'
  | 'Retailer'
  | 'Wholesaler'
  | 'Agent'
  | 'Customer';

export function resolveNotificationRole(user: Partial<User> | null | undefined): NotificationRecipientRole {
  if (!user) return 'Customer';
  if (user.isRoot === true) return 'Super Admin';
  const uname = String(user.username || '').trim().toLowerCase();
  if (uname === 'root_mandate' || uname === 'superadmin') return 'Super Admin';
  const raw = String(user.role || '').trim().toLowerCase();
  if (['agent', 'affiliate', 'wakala', 'sales agent'].includes(raw)) return 'Agent';
  if (['customer', 'buyer', 'marketplace customer'].includes(raw)) return 'Customer';
  return normalizeRole(user as User);
}

const SUPER_ADMIN_TYPES: PushEventType[] = [
  'company_registered',
  'expansion_submitted',
  'expansion_approved',
  'expansion_rejected',
  'system_error',
  'user_added',
];

const COMPANY_ADMIN_TYPES: PushEventType[] = [
  'new_sales_order',
  'customer_payment',
  'quotation_created',
  'quotation_accepted',
  'quotation_rejected',
  'return_requested',
  'return_approved',
  'return_rejected',
  'stock_low',
  'stock_out',
  'stocktake_approved',
  'new_purchase_order',
  'supplier_payment_due',
  'user_added',
  'branch_store_limit',
  'expansion_submitted',
  'expansion_approved',
  'expansion_rejected',
  'team_chat_message',
  'fiscal_period_locked',
  'expense_budget_exceeded',
  'marketplace_order_status',
];

const BRANCH_ADMIN_TYPES: PushEventType[] = [
  'new_sales_order',
  'customer_payment',
  'quotation_created',
  'quotation_accepted',
  'quotation_rejected',
  'return_requested',
  'return_approved',
  'return_rejected',
  'stock_low',
  'stock_out',
  'stocktake_approved',
  'new_purchase_order',
  'supplier_payment_due',
  'branch_store_limit',
  'team_chat_message',
  'expense_budget_exceeded',
  'marketplace_order_status',
];

const STORE_MANAGER_TYPES: PushEventType[] = [
  'new_sales_order',
  'customer_payment',
  'quotation_created',
  'quotation_accepted',
  'quotation_rejected',
  'return_requested',
  'return_approved',
  'return_rejected',
  'stock_low',
  'stock_out',
  'stocktake_approved',
  'new_purchase_order',
  'team_chat_message',
  'marketplace_order_status',
];

const RETAILER_WHOLESALER_TYPES: PushEventType[] = [
  'new_sales_order',
  'customer_payment',
  'quotation_created',
  'quotation_accepted',
  'quotation_rejected',
  'return_requested',
  'return_approved',
  'return_rejected',
  'stock_low',
  'stock_out',
  'team_chat_message',
  'marketplace_order_status',
];

const AGENT_TYPES: PushEventType[] = [
  'agent_customer_event',
  'customer_payment',
  'return_requested',
  'return_approved',
  'return_rejected',
  'marketplace_order_status',
];

const CUSTOMER_TYPES: PushEventType[] = [
  'marketplace_order_status',
  'customer_payment',
  'return_approved',
  'return_rejected',
];

export function getAvailableNotificationTypesForRole(
  user: Partial<User> | null | undefined
): PushEventType[] {
  const role = resolveNotificationRole(user);
  switch (role) {
    case 'Super Admin':
      return [...SUPER_ADMIN_TYPES];
    case 'Admin':
      return [...COMPANY_ADMIN_TYPES];
    case 'Branch Administrator':
      return [...BRANCH_ADMIN_TYPES];
    case 'Store Admin':
      return [...STORE_MANAGER_TYPES];
    case 'Retailer':
    case 'Wholesaler':
      return [...RETAILER_WHOLESALER_TYPES];
    case 'Agent':
      return [...AGENT_TYPES];
    case 'Customer':
      return [...CUSTOMER_TYPES];
    default:
      return [...RETAILER_WHOLESALER_TYPES];
  }
}

export function sanitizePushBody(raw: string): string {
  if (!raw) return '';
  let text = String(raw);
  // Mask passwords, pins, secrets, tokens
  text = text.replace(/\b(password|passwd|pwd|pin|cvv|cvc|secret|token)\s*[:=]\s*[^\s,;]+/gi, '$1: [REDACTED]');
  text = text.replace(/\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]');
  text = text.replace(/\bsha256\$[A-Za-z0-9+/=]+/gi, '[REDACTED]');
  // Mask 13-19 digit card numbers (with optional spaces or hyphens), preserving 10-12 digit phone numbers
  text = text.replace(/(?<!\+)\b(?:\d[ -]*?){13,19}\b/g, (match) => {
    const digitsOnly = match.replace(/\D/g, '');
    if (digitsOnly.length >= 13 && digitsOnly.length <= 19) {
      return `****${digitsOnly.slice(-4)}`;
    }
    return match;
  });
  return text.trim();
}

function normalizePhoneDigits(phone?: string | null): string {
  if (!phone) return '';
  const d = String(phone).replace(/\D/g, '');
  return d.length >= 9 ? d.slice(-9) : d;
}

export interface DispatchPushEventInput {
  type: PushEventType;
  title: string;
  body: string;
  companyId?: string | number | null;
  branchId?: string | number | null;
  storeId?: string | number | null;
  companyName?: string;
  branchName?: string;
  storeName?: string;
  actorUserId?: string | number | null;
  toUserId?: string | number | null; // optional explicit single recipient ID (must never be ALL_USERS)
  agentId?: string | number | null;
  customerUserId?: string | number | null;
  customerPhone?: string | null;
  newUserRole?: string | null;
  relatedId?: string;
  relatedPage?: string;
  activeChatUserIds?: Array<string | number>;
  conversationId?: string | number | null;
  broadcast?: boolean;
  target?: string;
  audience?: string;
  data?: Record<string, any>;
}

export interface EvaluatedRecipient {
  user: User;
  role: NotificationRecipientRole;
  whySent: string;
  allowPush: boolean;
  allowSound: boolean;
  allowEmail: boolean;
}

function resolveBranchIdFromStore(
  storeId: string | number | null | undefined,
  stores: Store[]
): string {
  if (!storeId) return '';
  const st = stores.find(s => s && sameId(s.id, storeId));
  return st ? sv(st.branchId ?? (st as any).branch_id) : '';
}

export function evaluateTargetRecipients(params: {
  event: DispatchPushEventInput;
  users: User[];
  branches: Branch[];
  stores: Store[];
  preferencesByUserId?: Record<string, UserNotificationSettings>;
}): EvaluatedRecipient[] {
  const { event, users, stores, preferencesByUserId = {} } = params;

  // CRITICAL ANTI-BROADCAST GUARD
  if (
    event.broadcast === true ||
    String(event.toUserId || '').trim().toUpperCase() === 'ALL_USERS' ||
    String(event.target || '').trim().toUpperCase() === 'ALL_USERS' ||
    String(event.audience || '').trim().toUpperCase() === 'ALL_USERS'
  ) {
    throw new BroadcastRejectedError();
  }

  const eventCompanyId = sv(event.companyId);
  const eventStoreId = sv(event.storeId);
  const eventBranchId = sv(event.branchId) || resolveBranchIdFromStore(eventStoreId, stores);
  const actorId = sv(event.actorUserId);
  const explicitTargetId = sv(event.toUserId);
  const activeChatSet = new Set((event.activeChatUserIds || []).map(id => sv(id)).filter(Boolean));

  const results: EvaluatedRecipient[] = [];
  const seenUserIds = new Set<string>();

  for (const user of users || []) {
    if (!user || user.isDeleted) continue;
    if (String(user.status || '').toLowerCase() === 'suspended') continue;

    const uid = sv(user.id);
    if (!uid || seenUserIds.has(uid)) continue;

    // 1. Self-action suppression: NEVER notify the actor who triggered the event
    if (actorId && sameId(actorId, uid)) continue;

    // 2. If explicit recipient specified, match strictly
    if (explicitTargetId && !sameId(explicitTargetId, uid)) continue;

    // 3. Chat presence suppression: if user is actively inside that chat, do not push/notify
    if (event.type === 'team_chat_message' && activeChatSet.has(uid)) continue;

    const role = resolveNotificationRole(user);
    const allowedTypes = getAvailableNotificationTypesForRole(user);
    if (!allowedTypes.includes(event.type)) continue;

    const prefs = preferencesByUserId[uid];
    if (prefs && Array.isArray(prefs.mutedTypes) && prefs.mutedTypes.includes(event.type)) {
      continue;
    }

    let matched = false;
    let whySent = '';

    if (role === 'Super Admin') {
      // Super Admin: ONLY platform events; ZERO company operational/sales events
      if (event.type === 'user_added') {
        const addedRole = normalizeRole(event.newUserRole || '');
        if (addedRole === 'Admin') {
          matched = true;
          whySent = `Super Admin notified: New Company Admin added${event.companyName ? ` in ${event.companyName}` : ''}`;
        }
      } else if (
        event.type === 'company_registered' ||
        event.type === 'expansion_submitted' ||
        event.type === 'expansion_approved' ||
        event.type === 'expansion_rejected' ||
        event.type === 'system_error'
      ) {
        matched = true;
        whySent = `Platform-level event (${PUSH_EVENT_META[event.type].label}) routed to Super Admin`;
      }
    } else if (role === 'Admin') {
      // Company Admin: ONLY own company (all branches/stores in own company)
      const userCo = sv(user.companyId ?? (user as any).company_id);
      if (eventCompanyId && userCo && sameId(userCo, eventCompanyId)) {
        matched = true;
        const scopeText = [event.companyName || `Company #${eventCompanyId}`, event.branchName, event.storeName]
          .filter(Boolean)
          .join(' / ');
        whySent = `Company Admin of ${scopeText}`;
      }
    } else if (role === 'Branch Administrator') {
      // Branch Admin: ONLY own company AND own assigned Branch
      const userCo = sv(user.companyId ?? (user as any).company_id);
      if (eventCompanyId && userCo && sameId(userCo, eventCompanyId)) {
        const assignedBranches = getUserAssignedBranchIds(user);
        if (eventBranchId && assignedBranches.some(bid => sameId(bid, eventBranchId))) {
          matched = true;
          whySent = `Branch Admin of ${event.branchName || `Branch #${eventBranchId}`}${event.storeName ? ` / ${event.storeName}` : ''}`;
        }
      }
    } else if (role === 'Store Admin' || role === 'Retailer' || role === 'Wholesaler') {
      // Store roles: ONLY own company AND own assigned Store
      const userCo = sv(user.companyId ?? (user as any).company_id);
      if (eventCompanyId && userCo && sameId(userCo, eventCompanyId)) {
        const assignedStores = getUserAssignedStoreIds(user);
        if (eventStoreId && assignedStores.some(sid => sameId(sid, eventStoreId))) {
          matched = true;
          whySent = `${role} assigned to ${event.storeName || `Store #${eventStoreId}`}`;
        }
      }
    } else if (role === 'Agent') {
      // Agent: ONLY events for OWN customers / orders matching agentId
      const userCo = sv(user.companyId ?? (user as any).company_id);
      const companyOk = !eventCompanyId || !userCo || sameId(userCo, eventCompanyId);
      const userAgentId = sv((user as any).agentId ?? (user as any).affiliateId ?? user.id);
      const eventAgentId = sv(event.agentId);
      if (companyOk && eventAgentId && (sameId(eventAgentId, uid) || (userAgentId && sameId(eventAgentId, userAgentId)))) {
        matched = true;
        whySent = `Assigned Agent (${user.name || user.username}) for customer order/payment`;
      }
    } else if (role === 'Customer') {
      // Customer: ONLY own order status / payment / return status
      const matchById = event.customerUserId != null && sameId(event.customerUserId, uid);
      const userPhone = normalizePhoneDigits(user.phone);
      const evPhone = normalizePhoneDigits(event.customerPhone);
      const matchByPhone = userPhone !== '' && evPhone !== '' && userPhone === evPhone;
      if (matchById || matchByPhone) {
        matched = true;
        whySent = `Customer owner of order/return`;
      }
    }

    if (!matched) continue;

    seenUserIds.add(uid);
    results.push({
      user,
      role,
      whySent,
      allowPush: prefs ? prefs.allowPush !== false : true,
      allowSound: prefs ? prefs.allowSound !== false : true,
      allowEmail: prefs ? Boolean(prefs.allowEmail) : false,
    });
  }

  return results;
}
