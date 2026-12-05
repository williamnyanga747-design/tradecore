import { discoverApiUrl, getOperatorHeaders, getPhpConfig } from './api';
import {
  PersonalWorkbook,
  SavedSalesComparison,
  SupportChatMessage,
  SupportChatThread,
  TeamChatAttachment,
  TeamChatMessage,
  TeamChatThread,
  TeamChatThreadType,
} from '../types';

export interface ApiActionResult<T = any> {
  ok: boolean;
  status: number;
  rateLimited?: boolean;
  accessDenied?: boolean;
  data?: T;
  error?: string;
}

async function resolveApiUrl(): Promise<string> {
  const { apiUrl } = getPhpConfig();
  if (apiUrl && apiUrl !== '/cpanel/api.php') return apiUrl;
  const discovered = await discoverApiUrl().catch(() => null);
  return discovered || apiUrl || '/cpanel/api.php';
}

async function callV2Action<T = any>(
  action: string,
  method: 'GET' | 'POST',
  paramsOrBody?: Record<string, any>
): Promise<ApiActionResult<T>> {
  const apiUrl = await resolveApiUrl();
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...getOperatorHeaders(),
  };
  let url = `${apiUrl}?action=${encodeURIComponent(action)}`;
  const init: RequestInit = { method, headers, cache: 'no-store' };

  if (method === 'GET' && paramsOrBody) {
    const qs = new URLSearchParams();
    Object.entries(paramsOrBody).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v) !== '') {
        qs.set(k, String(v));
      }
    });
    const extra = qs.toString();
    if (extra) url += `&${extra}`;
  } else if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify({ action, ...(paramsOrBody || {}) });
  }

  try {
    const res = await fetch(url, init);
    if (res.status === 429) {
      return {
        ok: false,
        status: 429,
        rateLimited: true,
        error: 'Waiting, retrying...',
      };
    }
    if (res.status === 403) {
      const parsed = await res.json().catch(() => ({}));
      return {
        ok: false,
        status: 403,
        accessDenied: true,
        error: parsed?.error || 'Access Denied',
      };
    }
    const parsed = await res.json().catch(() => null);
    if (!res.ok || !parsed || parsed.success === false) {
      return {
        ok: false,
        status: res.status,
        error: parsed?.error || `Request failed (${res.status})`,
        data: parsed as T,
      };
    }
    return {
      ok: true,
      status: res.status,
      data: parsed as T,
    };
  } catch (err: any) {
    return {
      ok: false,
      status: 0,
      error: err?.message || 'Network error',
    };
  }
}

// =========================================================================
// SAVED SALES COMPARISONS API
// =========================================================================
export async function listSavedComparisonsApi(userId: string | number, companyId: string | number) {
  return callV2Action<{ list: SavedSalesComparison[] }>('v2_list_sales_comparisons', 'GET', {
    userId,
    companyId,
  });
}

export async function saveSalesComparisonApi(payload: Partial<SavedSalesComparison> & { userId: string | number; companyId: string | number; role?: string }) {
  return callV2Action<{ comparison: SavedSalesComparison }>('v2_save_sales_comparison', 'POST', payload);
}

export async function deleteSalesComparisonApi(id: string, userId: string | number) {
  return callV2Action<{ id: string }>('v2_delete_sales_comparison', 'POST', { id, userId });
}

// =========================================================================
// TEAM CHAT API (STRICTLY PER COMPANY, NEVER POLLS SUPPORT CHAT)
// =========================================================================
export interface TeamChatCompanyUser {
  id: string | number;
  name: string;
  username: string;
  role: string;
  companyId: string;
  branchId?: string | number | null;
  storeId?: string | number | null;
  photoUrl?: string;
}

export interface ListTeamChatPayload {
  threads: TeamChatThread[];
  messages: TeamChatMessage[];
  companyUsers: TeamChatCompanyUser[];
  onlineUserIds: string[];
}

export async function listTeamChatApi(params: {
  companyId?: string | number | null;
  threadId?: string | null;
  userId?: string | number;
}) {
  return callV2Action<ListTeamChatPayload>('v2_list_team_chat', 'GET', {
    companyId: params.companyId ?? '',
    threadId: params.threadId ?? '',
    userId: params.userId ?? '',
  });
}

export async function upsertTeamThreadApi(payload: {
  id?: string;
  type: TeamChatThreadType;
  name: string;
  memberUserIds: Array<string | number>;
  adminUserIds?: Array<string | number>;
  branchId?: string | number | null;
  storeId?: string | number | null;
  userId?: string | number;
}) {
  return callV2Action<{ thread: TeamChatThread; reused?: boolean }>('v2_upsert_team_thread', 'POST', payload);
}

export async function sendTeamMessageApi(payload: {
  threadId: string;
  body: string;
  replyToMessageId?: string | null;
  replyToSenderName?: string | null;
  replyToPreview?: string | null;
  forwardedFromMessageId?: string | null;
  attachments?: TeamChatAttachment[];
  clientMessageId?: string;
  userId?: string | number;
}) {
  return callV2Action<{ message: TeamChatMessage; thread: TeamChatThread }>('v2_send_team_message', 'POST', payload);
}

export async function editTeamMessageApi(messageId: string, body: string, userId?: string | number) {
  return callV2Action<{ message: TeamChatMessage }>('v2_edit_team_message', 'POST', { messageId, body, userId });
}

export async function deleteTeamMessageApi(messageId: string, userId?: string | number) {
  return callV2Action<{ message: TeamChatMessage }>('v2_delete_team_message', 'POST', { messageId, userId });
}

export async function markTeamReceiptApi(threadId: string, status: 'delivered' | 'read', userId?: string | number) {
  return callV2Action<{ updatedCount: number }>('v2_mark_team_receipt', 'POST', { threadId, status, userId });
}

// =========================================================================
// SUPPORT CHAT API (COMPANY ADMIN <-> SUPER ADMIN ONLY)
// =========================================================================
export interface ListSupportChatPayload {
  threads: SupportChatThread[];
  messages: SupportChatMessage[];
}

export async function listSupportChatApi(params: { threadId?: string | null; userId?: string | number }) {
  return callV2Action<ListSupportChatPayload>('v2_list_support_chat', 'GET', {
    threadId: params.threadId ?? '',
    userId: params.userId ?? '',
  });
}

export async function sendSupportMessageApi(payload: {
  companyId?: string | number | null;
  body: string;
  orderRef?: string | null;
  attachments?: TeamChatAttachment[];
  clientMessageId?: string;
  userId?: string | number;
}) {
  return callV2Action<{ message: SupportChatMessage; thread: SupportChatThread }>('v2_send_support_message', 'POST', payload);
}

export async function markSupportReadApi(threadId: string, userId?: string | number) {
  return callV2Action<{ thread: SupportChatThread }>('v2_mark_support_read', 'POST', { threadId, userId });
}

// =========================================================================
// WEBSOCKET CHAT + PRESENCE CLIENT
// =========================================================================
export interface ChatWsEvent {
  type:
    | 'presence:update'
    | 'team:thread_upsert'
    | 'team:message'
    | 'team:message_update'
    | 'team:receipt'
    | 'support:message'
    | 'support:receipt'
    | 'pong';
  [key: string]: any;
}

export function connectChatWebSocket(opts: {
  userId: string | number;
  companyId?: string | number | null;
  role?: string;
  initialTab: 'team' | 'support';
  initialThreadId?: string;
  onEvent: (event: ChatWsEvent) => void;
}): {
  updatePresence: (activeTab: 'team' | 'support', activeThreadId?: string) => void;
  close: () => void;
} {
  let ws: WebSocket | null = null;
  let disposed = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let currentTab: 'team' | 'support' = opts.initialTab;
  let currentThreadId = opts.initialThreadId || '';

  const connect = () => {
    if (disposed || typeof window === 'undefined') return;
    try {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const qs = new URLSearchParams({
        userId: String(opts.userId),
        companyId: String(opts.companyId ?? ''),
        role: String(opts.role ?? ''),
        tab: currentTab,
        threadId: currentThreadId,
      });
      const url = `${proto}//${window.location.host}/ws/chat?${qs.toString()}`;
      ws = new WebSocket(url);
      ws.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(String(ev.data)) as ChatWsEvent;
          if (parsed && parsed.type && parsed.type !== 'pong') {
            opts.onEvent(parsed);
          }
        } catch {}
      };
      ws.onopen = () => {
        if (pingTimer) clearInterval(pingTimer);
        pingTimer = setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            try {
              ws.send(JSON.stringify({ type: 'ping', activeTab: currentTab, activeThreadId: currentThreadId }));
            } catch {}
          }
        }, 25000);
      };
      ws.onclose = () => {
        if (pingTimer) {
          clearInterval(pingTimer);
          pingTimer = null;
        }
        if (!disposed) {
          reconnectTimer = setTimeout(connect, 3500);
        }
      };
      ws.onerror = () => {
        // Silent fallback to active-tab REST sync
      };
    } catch {}
  };

  connect();

  return {
    updatePresence: (activeTab: 'team' | 'support', activeThreadId?: string) => {
      currentTab = activeTab;
      if (activeThreadId !== undefined) currentThreadId = activeThreadId;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'presence:update', activeTab: currentTab, activeThreadId: currentThreadId }));
        } catch {}
      }
    },
    close: () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (pingTimer) clearInterval(pingTimer);
      if (ws) {
        try { ws.close(); } catch {}
      }
    },
  };
}

// =========================================================================
// PERSONAL WORKBOOK API (STRICTLY PRIVATE TO AUTHENTICATED USER)
// =========================================================================
export async function getPersonalWorkbookApi(userId: string | number) {
  return callV2Action<{ workbook: PersonalWorkbook | null }>('v2_get_personal_workbook', 'GET', {
    userId,
  });
}

export async function savePersonalWorkbookApi(userId: string | number, workbook: PersonalWorkbook) {
  return callV2Action<{ workbook: PersonalWorkbook }>('v2_save_personal_workbook', 'POST', {
    userId,
    workbook,
  });
}

