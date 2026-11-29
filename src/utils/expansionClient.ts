import {
  ExpansionPaymentMethod,
  ExpansionPaymentRequest,
  ExpansionPricingConfig,
  ExpansionType,
  Company,
  Branch,
} from '../types';
import { buildSessionToken, getOperatorHeaders, getPhpConfig } from './api';

async function postExpansionAction<T = any>(action: string, payload: Record<string, unknown>): Promise<T> {
  const { apiUrl, apiKey } = getPhpConfig();
  const targetUrl = apiUrl && !apiUrl.endsWith('/api.php') ? apiUrl : '/api/php_sync.php';
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    ...getOperatorHeaders(),
  };
  if (apiKey) headers['X-API-Key'] = apiKey;
  const token = buildSessionToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(targetUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ action, ...payload }),
  });
  const json = await res.json().catch(() => ({ success: false, error: 'Invalid server response' }));
  if (!res.ok || !json?.success) {
    throw new Error(json?.error || `Request failed (${res.status})`);
  }
  return json as T;
}

export async function submitExpansionPaymentApi(params: {
  type: ExpansionType;
  companyId: string | number;
  branchId?: string | number | null;
  paymentMethod: ExpansionPaymentMethod;
  transactionId: string;
  receiptImageUrl?: string;
  paidByName?: string;
  resubmittedFromId?: string;
}): Promise<{
  success: boolean;
  request: ExpansionPaymentRequest;
  expansionPaymentRequests: ExpansionPaymentRequest[];
}> {
  return postExpansionAction('v2_submit_expansion_payment', params);
}

export async function decideExpansionPaymentApi(params: {
  requestId: string;
  decision: 'Approved' | 'Rejected';
  rejectionReason?: string;
}): Promise<{
  success: boolean;
  request: ExpansionPaymentRequest;
  expansionPaymentRequests: ExpansionPaymentRequest[];
  companies: Company[];
  branches: Branch[];
}> {
  return postExpansionAction('v2_decide_expansion_payment', params);
}

export async function updateExpansionPricingApi(params: {
  extraBranchPriceTzs: number;
  extraStorePriceTzs: number;
  globalPushEnabled?: boolean;
}): Promise<{
  success: boolean;
  expansionPricing: ExpansionPricingConfig;
  globalPushEnabled?: boolean;
}> {
  return postExpansionAction('v2_update_expansion_pricing', params);
}

export async function overrideQuotaApi(params: {
  companyId: string | number;
  type: ExpansionType;
  branchId?: string | number | null;
  extraSlots?: number;
}): Promise<{
  success: boolean;
  companies: Company[];
  branches: Branch[];
}> {
  return postExpansionAction('v2_override_quota', params);
}
