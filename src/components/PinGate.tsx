import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, ShieldCheck, X } from 'lucide-react';
import { apiFetch, setInMemoryAuthToken } from '../utils/api';

interface PinGateProps {
  isOpen: boolean;
  needsSetup: boolean;
  onUnlocked: () => void;
  onClose: () => void;
}

export const PinGate: React.FC<PinGateProps> = ({
  isOpen,
  needsSetup,
  onUnlocked,
  onClose
}) => {
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, loading, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = pin.trim();
    if (!clean) {
      setError('Lütfen PIN kodunu girin.');
      return;
    }
    if (needsSetup) {
      if (clean.length < 4) {
        setError('PIN en az 4 karakter olmalıdır.');
        return;
      }
      if (clean !== confirmPin.trim()) {
        setError('Girilen PIN kodları eşleşmiyor.');
        return;
      }
    }

    setLoading(true);
    setError('');
    try {
      const endpoint = needsSetup ? '/api/auth/setup' : '/api/auth/verify';
      const res = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: clean })
      });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        token?: string;
        error?: string;
      };
      if (!res.ok) {
        setError(payload?.error || 'PIN doğrulanamadı.');
        return;
      }
      if (payload.token) {
        setInMemoryAuthToken(payload.token);
      }
      setPin('');
      setConfirmPin('');
      onUnlocked();
    } catch {
      setError('Sunucuya bağlanılamadı. Lütfen tekrar deneyin.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pin-gate-title"
        className="w-full max-w-sm bg-white border border-slate-200/90 rounded-2xl shadow-2xl overflow-hidden"
      >
        <div className="bg-gradient-to-r from-emerald-950 via-slate-900 to-emerald-900 px-5 py-4 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center shrink-0">
              {needsSetup ? (
                <KeyRound className="w-4 h-4 text-emerald-300" />
              ) : (
                <Lock className="w-4 h-4 text-emerald-300" />
              )}
            </div>
            <div>
              <h2 id="pin-gate-title" className="text-base font-display font-bold tracking-tight">
                Yetkili Girişi
              </h2>
              <p className="text-[11px] text-emerald-200/90">
                {needsSetup ? 'İlk Kurulum PIN Belirleme' : 'Kayıtlı Kuponlar & Bulut Kasası'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            aria-label="Kapat"
            className="p-1.5 rounded-lg text-emerald-100/80 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <p className="text-xs text-slate-600 leading-relaxed">
            {needsSetup
              ? 'Yetkili verilerinizi, bulut kuponlarınızı ve Gemini API analizini korumak için bir PIN belirleyin. Misafir modunda yalnızca bülten görüntülenebilir.'
              : 'Kayıtlı kuponlarınıza, geçmiş kasa özetine, özel notlara ve bulut senkronizasyonuna erişmek için yetkili PIN kodunu girin.'}
          </p>

          <div className="space-y-1.5">
            <label htmlFor="app-pin-input" className="block text-xs font-semibold text-slate-700">
              {needsSetup ? 'Yeni Yetkili PIN Kodu' : 'Yetkili PIN Kodu'}
            </label>
            <div className="relative">
              <input
                id="app-pin-input"
                type={showPin ? 'text' : 'password'}
                inputMode="numeric"
                autoComplete={needsSetup ? 'new-password' : 'current-password'}
                autoFocus
                value={pin}
                onChange={(e) => {
                  setPin(e.target.value);
                  if (error) setError('');
                }}
                placeholder="••••"
                className="w-full px-3.5 py-2.5 pr-10 rounded-xl border border-slate-300 bg-slate-50 text-sm font-mono tracking-widest text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPin((v) => !v)}
                aria-label={showPin ? 'PIN gizle' : 'PIN göster'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {needsSetup && (
            <div className="space-y-1.5">
              <label htmlFor="app-pin-confirm" className="block text-xs font-semibold text-slate-700">
                PIN Tekrar
              </label>
              <input
                id="app-pin-confirm"
                type={showPin ? 'text' : 'password'}
                inputMode="numeric"
                autoComplete="new-password"
                value={confirmPin}
                onChange={(e) => {
                  setConfirmPin(e.target.value);
                  if (error) setError('');
                }}
                placeholder="••••"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-slate-50 text-sm font-mono tracking-widest text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
              />
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2"
            >
              {error}
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="px-3.5 py-2.5 rounded-xl text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              Vazgeç
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white shadow-xs transition-colors cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>
                {loading
                  ? 'Doğrulanıyor...'
                  : needsSetup
                    ? 'PIN Belirle ve Yetkili Aç'
                    : 'Yetkili Girişi Yap'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
