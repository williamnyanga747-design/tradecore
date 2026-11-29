import {
  PushEventType,
  PushNotificationHistoryEntry,
  PushSubscriptionRec,
  User,
  UserNotificationSettings,
} from '../types';
import { DispatchPushEventInput } from './pushTargeting';

export type BrowserPushPermission = 'granted' | 'denied' | 'default' | 'unsupported';

const DEVICE_ID_STORAGE_KEY = 'tradecore_device_id';

export function getOrCreateDeviceId(): string {
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing) return existing;
    const created = `dev_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return `dev_${Date.now()}`;
  }
}

export function getBrowserPushPermission(): BrowserPushPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission as BrowserPushPermission;
}

export function isWebPushSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function playNotificationChime(enabled = true): void {
  if (!enabled || typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.09);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.24);
    setTimeout(() => {
      try {
        void ctx.close();
      } catch {}
    }, 350);
  } catch {}
}

export async function fetchVapidPublicKey(): Promise<string | null> {
  try {
    const res = await fetch('/api/push/vapid-public-key');
    if (!res.ok) return null;
    const json = await res.json();
    return json?.publicKey || null;
  } catch {
    return null;
  }
}

export async function registerServiceWorkerAndSubscribe(user: User): Promise<{
  ok: boolean;
  permission: BrowserPushPermission;
  subscription?: PushSubscriptionRec;
  error?: string;
}> {
  if (!isWebPushSupported()) {
    return { ok: false, permission: 'unsupported', error: 'Web Push is not supported in this browser.' };
  }

  let permission = getBrowserPushPermission();
  if (permission === 'default') {
    try {
      permission = (await Notification.requestPermission()) as BrowserPushPermission;
    } catch (e: any) {
      return { ok: false, permission: getBrowserPushPermission(), error: e?.message || 'Permission request failed.' };
    }
  }

  if (permission === 'denied') {
    return {
      ok: false,
      permission: 'denied',
      error: 'Notifications are blocked in your browser. Click the lock/site icon next to the address bar and allow Notifications.',
    };
  }

  if (permission !== 'granted') {
    return { ok: false, permission, error: 'Notification permission not granted.' };
  }

  const deviceId = getOrCreateDeviceId();
  let swSubJson: PushSubscriptionJSON | null = null;

  try {
    let registration = await navigator.serviceWorker.getRegistration();
    if (!registration) {
      registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(async () => {
        return await navigator.serviceWorker.ready;
      });
    }
    if (registration && 'pushManager' in registration) {
      const publicKey = await fetchVapidPublicKey();
      let sub = await registration.pushManager.getSubscription();
      if (!sub && publicKey) {
        sub = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource,
        });
      }
      if (sub) {
        swSubJson = sub.toJSON();
      }
    }
  } catch {
    // Fallback to device-bound in-app/SSE subscription record if pushManager fails in restricted iframe
  }

  const endpoint = swSubJson?.endpoint || `inapp://${deviceId}/${user.id}`;
  const p256dh = swSubJson?.keys?.p256dh || '';
  const auth = swSubJson?.keys?.auth || '';

  const payload: Omit<PushSubscriptionRec, 'id' | 'createdAt'> & { id?: string } = {
    userId: user.id,
    companyId: user.companyId ?? null,
    branchId: user.branchId ?? (Array.isArray(user.assignedBranchIds) ? user.assignedBranchIds[0] : null) ?? null,
    storeId: user.storeId ?? (Array.isArray(user.assignedStoreIds) ? user.assignedStoreIds[0] : null) ?? null,
    role: user.role,
    deviceId,
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 180) : '',
    endpoint,
    p256dh,
    auth,
    keys: p256dh && auth ? { p256dh, auth } : undefined,
  };

  try {
    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Operator-Id': String(user.id),
        'X-Operator': String(user.username || ''),
        'X-Operator-Role': String(user.role || ''),
      },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok || !json?.success) {
      return { ok: false, permission, error: json?.error || 'Failed to save push subscription.' };
    }
    return { ok: true, permission, subscription: json.subscription };
  } catch (e: any) {
    return { ok: false, permission, error: e?.message || 'Network error saving push subscription.' };
  }
}

export async function unsubscribePushDevice(userId: string | number): Promise<boolean> {
  const deviceId = getOrCreateDeviceId();
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager?.getSubscription();
      if (sub) {
        await sub.unsubscribe().catch(() => {});
      }
    }
    const res = await fetch('/api/push/unsubscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, deviceId }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchUserNotificationSettings(userId: string | number): Promise<UserNotificationSettings | null> {
  try {
    const res = await fetch(`/api/push/preferences?user_id=${encodeURIComponent(String(userId))}`);
    if (!res.ok) return null;
    const json = await res.json();
    return json?.preferences || null;
  } catch {
    return null;
  }
}

export async function saveUserNotificationSettings(
  prefs: UserNotificationSettings
): Promise<UserNotificationSettings | null> {
  try {
    const res = await fetch('/api/push/preferences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(prefs),
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json?.preferences || prefs;
  } catch {
    return null;
  }
}

export async function dispatchPushEventToServer(
  event: DispatchPushEventInput
): Promise<{
  success: boolean;
  sentCount?: number;
  queuedOfflineCount?: number;
  notifications?: any[];
  error?: string;
}> {
  try {
    const res = await fetch('/api/push/dispatch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(event),
    });
    const json = await res.json();
    if (!res.ok) {
      return { success: false, error: json?.error || 'Dispatch blocked' };
    }
    return json;
  } catch (e: any) {
    return { success: false, error: e?.message || 'Dispatch network failure' };
  }
}

export async function drainOfflinePushQueue(userId: string | number): Promise<any[]> {
  try {
    const res = await fetch(`/api/push/offline-queue?user_id=${encodeURIComponent(String(userId))}&drain=1`);
    if (!res.ok) return [];
    const json = await res.json();
    return Array.isArray(json?.notifications) ? json.notifications : [];
  } catch {
    return [];
  }
}

export async function fetchNotificationHistory(params: {
  userId: string | number;
  role?: string;
  companyId?: string | number | null;
  limit?: number;
}): Promise<PushNotificationHistoryEntry[]> {
  try {
    const qs = new URLSearchParams({
      user_id: String(params.userId),
      limit: String(params.limit ?? 100),
    });
    if (params.role) qs.set('role', params.role);
    if (params.companyId != null) qs.set('company_id', String(params.companyId));
    const res = await fetch(`/api/push/history?${qs.toString()}`);
    if (!res.ok) return [];
    const json = await res.json();
    return Array.isArray(json?.history) ? json.history : [];
  } catch {
    return [];
  }
}

export async function ackNotificationOnServer(params: {
  notificationId?: string | number;
  userId?: string | number;
  action: 'read' | 'click' | 'mark_all_read';
}): Promise<boolean> {
  try {
    const res = await fetch('/api/push/ack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export type NotificationTypeToggleInput = {
  type: PushEventType;
  muted: boolean;
};

export async function evaluateAndDispatchStockAlerts(params: {
  products: Array<{
    id: string | number;
    name: string;
    stock?: Record<string | number, number>;
    lowStockQty?: number;
  }>;
  storeId: string | number | null | undefined;
  storeName?: string;
  branchId?: string | number | null;
  branchName?: string;
  companyId?: string | number | null;
  companyName?: string;
  actorUserId?: string | number | null;
}): Promise<void> {
  const { products, storeId, storeName, branchId, branchName, companyId, companyName, actorUserId } = params;
  if (!storeId || !Array.isArray(products) || products.length === 0) return;
  const today = new Date().toISOString().slice(0, 10);

  for (const prod of products) {
    if (!prod || !prod.stock) continue;
    const rawQty = prod.stock[storeId as any];
    if (rawQty === undefined) continue;
    const qty = Number(rawQty) || 0;
    const lowThreshold = Number(prod.lowStockQty ?? 5);
    const kind: 'stock_out' | 'stock_low' | null =
      qty <= 0 ? 'stock_out' : qty <= lowThreshold ? 'stock_low' : null;
    if (!kind) continue;

    const dedupeKey = `tradecore_stock_push_${today}_${String(storeId)}_${String(prod.id)}_${kind}`;
    try {
      if (window.localStorage.getItem(dedupeKey)) continue;
      window.localStorage.setItem(dedupeKey, '1');
    } catch {}

    await dispatchPushEventToServer({
      type: kind,
      title: kind === 'stock_out' ? `Stock Out: ${prod.name}` : `Low Stock: ${prod.name}`,
      body:
        kind === 'stock_out'
          ? `${prod.name} is out of stock (0 remaining)${storeName ? ` — ${storeName}` : ''}`
          : `${prod.name} dropped to ${qty} left (reorder <= ${lowThreshold})${storeName ? ` — ${storeName}` : ''}`,
      companyId: companyId ?? null,
      branchId: branchId ?? null,
      storeId,
      companyName,
      branchName,
      storeName,
      actorUserId: actorUserId ?? null,
      relatedId: String(prod.id),
      relatedPage: 'inventory-alerts',
    });
  }
}

