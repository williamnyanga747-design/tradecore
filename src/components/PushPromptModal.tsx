import React, { useState } from 'react';
import { Bell, ShieldCheck, X } from 'lucide-react';
import { User } from '../types';
import { registerServiceWorkerAndSubscribe } from '../utils/webPushClient';

interface PushPromptModalProps {
  isOpen: boolean;
  currentUser: User;
  onAllowSuccess: () => void;
  onLater: () => void;
}

export const PushPromptModal: React.FC<PushPromptModalProps> = ({
  isOpen,
  currentUser,
  onAllowSuccess,
  onLater,
}) => {
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  if (!isOpen) return null;

  const handleAllow = async () => {
    setSubmitting(true);
    setErrorMsg('');
    try {
      const res = await registerServiceWorkerAndSubscribe(currentUser);
      if (res.ok) {
        onAllowSuccess();
      } else {
        setErrorMsg(res.error || 'Could not enable browser notifications.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed bottom-5 right-5 z-[115] w-[calc(100vw-2rem)] max-w-sm bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-red-600/10 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
            <Bell className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Allow Notifications?</h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
              Receive real-time alerts for orders, payments, stock levels, returns, and approvals scoped strictly to your role &mdash; even when TradeCore is closed.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onLater}
          aria-label="Dismiss notification prompt"
          className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="mt-3 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
        <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
        <span>Strictly targeted to your account. Never broadcast.</span>
      </div>

      {errorMsg && (
        <div className="mt-2.5 p-2 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-[11px] text-red-700 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      <div className="mt-4 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onLater}
          className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          Later
        </button>
        <button
          type="button"
          onClick={() => void handleAllow()}
          disabled={submitting}
          className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold shadow-sm disabled:opacity-50"
        >
          {submitting ? 'Enabling...' : 'Allow'}
        </button>
      </div>
    </div>
  );
};
