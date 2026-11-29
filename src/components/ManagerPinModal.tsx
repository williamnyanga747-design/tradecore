import React, { useState, useEffect, useRef } from 'react';
import { ShieldCheck, Lock, X, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Settings, User } from '../types';
import { verifyCompanySupervisorPin } from '../utils/pinOverrideHelper';

interface ManagerPinModalProps {
  isOpen: boolean;
  title?: string;
  reason: string;
  capability: 'discount' | 'credit' | 'return' | 'negative_stock' | 'void';
  companyId: string | number | null | undefined;
  branchId?: string | number | null;
  storeId?: string | number | null;
  users: User[];
  settings?: Settings;
  onCancel: () => void;
  onAuthorized: (approver: { approverName: string; approverRole: string }) => void;
  t?: (s: string) => string;
}

export default function ManagerPinModal({
  isOpen,
  title = 'Supervisor Approval Required',
  reason,
  capability,
  companyId,
  branchId,
  storeId,
  users,
  settings,
  onCancel,
  onAuthorized,
  t = (s) => s
}: ManagerPinModalProps) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setPin('');
      setError('');
      const timer = setTimeout(() => inputRef.current?.focus(), 60);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = verifyCompanySupervisorPin({
      pin,
      companyId,
      branchId,
      storeId,
      users,
      settings,
      requiredCapability: capability
    });

    if (!res.authorized) {
      setError(res.reason || t('Invalid Supervisor PIN.'));
      return;
    }

    onAuthorized({
      approverName: res.approverName || 'Supervisor',
      approverRole: res.approverRole || 'Admin'
    });
  };

  return (
    <div className="fixed inset-0 z-[100] bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden">
        <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-400/30">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-sm">{t(title)}</h3>
              <p className="text-[11px] text-slate-300">{t('Manager PIN Verification')}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-xs leading-relaxed">
              <span className="font-bold block mb-0.5">{t('Action Requires Override')}</span>
              <span>{reason}</span>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              {t('Enter 4–6 Digit Supervisor / Manager PIN')}
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                ref={inputRef}
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={pin}
                onChange={(e) => {
                  setPin(e.target.value.replace(/\D/g, '').slice(0, 6));
                  setError('');
                }}
                placeholder="••••"
                className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-center tracking-[0.45em] font-black text-lg text-slate-900 focus:ring-2 focus:ring-brand focus:border-brand outline-none"
              />
            </div>
            {error && (
              <p className="text-xs text-rose-600 font-semibold mt-1.5">{error}</p>
            )}
            <p className="text-[11px] text-slate-500 mt-2">
              {t('Authorized Admin, Branch Admin, or Store Manager must authorize with their assigned PIN. This override will be logged in the Audit Trail.')}
            </p>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 font-semibold text-xs transition"
            >
              {t('Cancel')}
            </button>
            <button
              type="submit"
              disabled={pin.length < 4}
              className="px-5 py-2 rounded-xl bg-brand hover:bg-brand/90 disabled:opacity-50 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm transition"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{t('Verify & Authorize')}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
