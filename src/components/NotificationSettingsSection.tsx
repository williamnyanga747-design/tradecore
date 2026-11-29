import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  CheckCircle2,
  History,
  Mail,
  RefreshCw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  PushEventType,
  PushNotificationHistoryEntry,
  User,
  UserNotificationSettings,
} from '../types';
import {
  getAvailableNotificationTypesForRole,
  PUSH_EVENT_META,
  resolveNotificationRole,
} from '../utils/pushTargeting';
import {
  BrowserPushPermission,
  fetchNotificationHistory,
  fetchUserNotificationSettings,
  getBrowserPushPermission,
  registerServiceWorkerAndSubscribe,
  saveUserNotificationSettings,
  unsubscribePushDevice,
} from '../utils/webPushClient';

interface NotificationSettingsSectionProps {
  currentUser: User;
  onPreferencesUpdated?: (prefs: UserNotificationSettings) => void;
}

export const NotificationSettingsSection: React.FC<NotificationSettingsSectionProps> = ({
  currentUser,
  onPreferencesUpdated,
}) => {
  const [browserPermission, setBrowserPermission] = useState<BrowserPushPermission>(() =>
    getBrowserPushPermission()
  );
  const [prefs, setPrefs] = useState<UserNotificationSettings>({
    userId: currentUser.id,
    allowPush: true,
    allowSound: true,
    allowEmail: false,
    mutedTypes: [],
  });
  const [history, setHistory] = useState<PushNotificationHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [showBlockedGuide, setShowBlockedGuide] = useState(false);

  const roleLabel = useMemo(() => resolveNotificationRole(currentUser), [currentUser]);
  const roleAllowedTypes = useMemo(
    () => getAvailableNotificationTypesForRole(currentUser),
    [currentUser]
  );

  const loadData = async () => {
    setLoading(true);
    setBrowserPermission(getBrowserPushPermission());
    try {
      const [loadedPrefs, loadedHistory] = await Promise.all([
        fetchUserNotificationSettings(currentUser.id),
        fetchNotificationHistory({
          userId: currentUser.id,
          role: currentUser.role,
          companyId: currentUser.companyId,
          limit: 50,
        }),
      ]);
      if (loadedPrefs) {
        setPrefs(loadedPrefs);
      }
      setHistory(loadedHistory);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [currentUser.id]);

  const persistPrefs = async (next: UserNotificationSettings) => {
    setPrefs(next);
    setSaving(true);
    try {
      const saved = await saveUserNotificationSettings(next);
      if (saved) {
        setPrefs(saved);
        onPreferencesUpdated?.(saved);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePush = async () => {
    const nextAllowPush = !prefs.allowPush;
    setStatusMessage('');
    if (nextAllowPush) {
      const res = await registerServiceWorkerAndSubscribe(currentUser);
      setBrowserPermission(res.permission);
      if (!res.ok) {
        if (res.permission === 'denied') {
          setShowBlockedGuide(true);
        }
        setStatusMessage(res.error || 'Could not enable push notifications.');
        return;
      }
      setStatusMessage('Push notifications enabled for this device.');
    } else {
      await unsubscribePushDevice(currentUser.id);
      setStatusMessage('Push notifications disabled for this device.');
    }
    await persistPrefs({ ...prefs, allowPush: nextAllowPush });
  };

  const handleToggleTypeMute = async (type: PushEventType) => {
    const isMuted = prefs.mutedTypes.includes(type);
    const nextMuted = isMuted
      ? prefs.mutedTypes.filter(t => t !== type)
      : [...prefs.mutedTypes, type];
    await persistPrefs({ ...prefs, mutedTypes: nextMuted });
  };

  const handleRequestAllowClick = async () => {
    const res = await registerServiceWorkerAndSubscribe(currentUser);
    setBrowserPermission(res.permission);
    if (!res.ok) {
      setShowBlockedGuide(true);
      setStatusMessage(res.error || 'Browser permission is blocked.');
    } else {
      setShowBlockedGuide(false);
      await persistPrefs({ ...prefs, allowPush: true });
      setStatusMessage('Push notifications allowed and subscribed.');
    }
  };

  return (
    <div className="bg-white dark:bg-slate-800 rounded-xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden">
      <div className="p-6 border-b border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Bell className="w-5 h-5 text-red-600" />
            <span>Notification Settings &amp; Privacy</span>
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Role Scope: <strong>{roleLabel}</strong> &middot; Only events relevant to your assigned company, branch, store, or orders appear here.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-600 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      <div className="p-6 space-y-6">
        {browserPermission === 'denied' && (
          <div className="p-4 rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 space-y-2">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                <div>
                  <div className="text-sm font-bold text-red-800 dark:text-red-300">
                    Notifications Blocked - Click to Allow
                  </div>
                  <p className="text-xs text-red-700 dark:text-red-400 mt-0.5">
                    Your browser blocked notifications for this site. Re-enable permission in site settings to receive background alerts.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleRequestAllowClick}
                className="px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold shrink-0"
              >
                Click to Allow
              </button>
            </div>
            {(showBlockedGuide || browserPermission === 'denied') && (
              <ol className="list-decimal list-inside text-xs text-red-700 dark:text-red-300 space-y-1 pl-1 pt-1 border-t border-red-200/70 dark:border-red-800/70">
                <li>Click the padlock or site-info icon on the left side of your browser address bar.</li>
                <li>Find <strong>Notifications</strong> and switch it from <strong>Block</strong> to <strong>Allow</strong>.</li>
                <li>Reload the page and click <strong>Refresh</strong> above to register this device.</li>
              </ol>
            )}
          </div>
        )}

        {statusMessage && (
          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 text-xs font-medium text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{statusMessage}</span>
          </div>
        )}

        {/* Master Switches */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <button
            type="button"
            onClick={() => void handleTogglePush()}
            disabled={saving}
            className="flex items-center justify-between p-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/40 text-left transition-colors"
          >
            <div className="flex items-center gap-3">
              {prefs.allowPush ? (
                <Bell className="w-5 h-5 text-emerald-600" />
              ) : (
                <BellOff className="w-5 h-5 text-slate-400" />
              )}
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-white">Allow Push Notifications</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Background alerts even when closed
                </div>
              </div>
            </div>
            <span
              className={`px-2.5 py-1 rounded-md text-[11px] font-bold ${
                prefs.allowPush
                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
              }`}
            >
              {prefs.allowPush ? 'ON' : 'OFF'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void persistPrefs({ ...prefs, allowSound: !prefs.allowSound })}
            disabled={saving}
            className="flex items-center justify-between p-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/40 text-left transition-colors"
          >
            <div className="flex items-center gap-3">
              {prefs.allowSound ? (
                <Volume2 className="w-5 h-5 text-blue-600" />
              ) : (
                <VolumeX className="w-5 h-5 text-slate-400" />
              )}
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-white">Allow Sound</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Play chime when popup arrives
                </div>
              </div>
            </div>
            <span
              className={`px-2.5 py-1 rounded-md text-[11px] font-bold ${
                prefs.allowSound
                  ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
              }`}
            >
              {prefs.allowSound ? 'ON' : 'OFF'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void persistPrefs({ ...prefs, allowEmail: !prefs.allowEmail })}
            disabled={saving}
            className="flex items-center justify-between p-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/40 text-left transition-colors"
          >
            <div className="flex items-center gap-3">
              <Mail className={`w-5 h-5 ${prefs.allowEmail ? 'text-amber-600' : 'text-slate-400'}`} />
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-white">Allow Email</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Digest summary to account email
                </div>
              </div>
            </div>
            <span
              className={`px-2.5 py-1 rounded-md text-[11px] font-bold ${
                prefs.allowEmail
                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
              }`}
            >
              {prefs.allowEmail ? 'ON' : 'OFF'}
            </span>
          </button>
        </div>

        {/* Role-Scoped Event Types */}
        <div>
          <h4 className="text-sm font-bold text-slate-900 dark:text-white mb-2">
            Event Subscriptions ({roleLabel})
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
            Toggle individual alerts you wish to receive or mute.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {roleAllowedTypes.map(typeKey => {
              const meta = PUSH_EVENT_META[typeKey];
              const isEnabled = !prefs.mutedTypes.includes(typeKey);
              return (
                <label
                  key={typeKey}
                  className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-900/30 cursor-pointer hover:bg-slate-100/70 dark:hover:bg-slate-800/70"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-100">{meta.label}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{meta.description}</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={isEnabled}
                    onChange={() => void handleToggleTypeMute(typeKey)}
                    className="w-4 h-4 accent-red-600 rounded shrink-0"
                  />
                </label>
              );
            })}
          </div>
        </div>

        {/* Notification Delivery Audit Log */}
        <div className="pt-2 border-t border-slate-200 dark:border-slate-700">
          <div className="flex items-center justify-between mb-3">
            <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <History className="w-4 h-4 text-slate-500" />
              <span>Notification History Log</span>
            </h4>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              Showing {history.length} recent records
            </span>
          </div>
          {history.length === 0 ? (
            <div className="p-6 text-center rounded-xl border border-dashed border-slate-200 dark:border-slate-700 text-xs text-slate-500">
              No targeted notifications logged for this account yet.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">Notification</th>
                    <th className="py-2.5 px-3 font-semibold">Why Sent</th>
                    <th className="py-2.5 px-3 font-semibold">Related ID</th>
                    <th className="py-2.5 px-3 font-semibold">Sent At</th>
                    <th className="py-2.5 px-3 font-semibold">Read / Clicked</th>
                    <th className="py-2.5 px-3 font-semibold">Delivered</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {history.slice(0, 20).map(row => (
                    <tr key={row.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-900 dark:text-white">{row.title}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">{row.body}</div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300 max-w-[200px]">
                        {row.whySent}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                        {row.relatedId || '-'}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap tabular-nums">
                        {new Date(row.sentAt).toLocaleString()}
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-slate-500 whitespace-nowrap tabular-nums">
                        <div>Read: {row.readAt ? new Date(row.readAt).toLocaleTimeString() : 'No'}</div>
                        <div>Click: {row.clickedAt ? new Date(row.clickedAt).toLocaleTimeString() : 'No'}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[11px] font-bold ${
                            row.delivered
                              ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                              : 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                          }`}
                        >
                          {row.delivered ? 'Yes' : 'Queued'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
