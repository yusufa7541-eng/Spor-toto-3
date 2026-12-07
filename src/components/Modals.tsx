import React, { useEffect, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import { parseBulletinText } from '../data/initialWeek21';
import { packColumns } from '../engine/packer';
import { MatchItem, PickOption } from '../types/toto';

interface PackerModalProps {
  isOpen: boolean;
  onClose: () => void;
  couponId: string;
  couponName: string;
  columns: PickOption[][];
  unitPrice: number;
  matches: MatchItem[];
}

export const PackerModal: React.FC<PackerModalProps> = ({
  isOpen,
  onClose,
  couponId,
  couponName,
  columns,
  unitPrice,
  matches
}) => {
  const [doneMap, setDoneMap] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem('st_pack_done_v2');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const blocks = packColumns(columns);
  const totalCols = blocks.reduce((acc, b) => acc + b.columnCount, 0);

  const toggleDone = (idx: number) => {
    const key = `${couponId}:${idx}`;
    const next = { ...doneMap, [key]: !doneMap[key] };
    setDoneMap(next);
    try {
      localStorage.setItem('st_pack_done_v2', JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  };

  const copyBlock = (idx: number, picks: PickOption[][]) => {
    const text = picks
      .map((p, i) => `${i + 1}. ${matches[i]?.home ?? ''} - ${matches[i]?.away ?? ''}: ${p.join('/')}`)
      .join('\n');
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedIdx(idx);
      setTimeout(() => setCopiedIdx(null), 1600);
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-start justify-center overflow-y-auto p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-3xl my-6 text-slate-900 shadow-2xl overflow-hidden">
        <div className="flex items-start justify-between gap-4 p-5 border-b border-slate-200 bg-slate-50/70">
          <div>
            <h3 className="text-base font-bold text-slate-900">Siteye Kolay Giriş (Sistem Sıkıştırma)</h3>
            <p className="text-xs text-slate-600 mt-1 tabular-nums">
              {couponName} · {totalCols.toLocaleString('tr-TR')} kolon →{' '}
              <span className="text-emerald-700 font-semibold">{blocks.length} adet sistem kuponu</span> · Toplam{' '}
              {(totalCols * unitPrice).toLocaleString('tr-TR')} TL
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-xs text-slate-700 leading-relaxed bg-slate-50 border border-slate-200 rounded-xl p-3">
            Aşağıdaki her kartı bahis sitesinde tek bir kupon olarak işaretleyin. Bir maçta birden fazla tercih (ör.{' '}
            <span className="font-mono font-bold text-amber-700">1 X</span>) yer alıyorsa sitede o maç için ilgili kutucukları birlikte seçin. Fazladan kolon veya ücret üretilmez.
          </p>

          <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-1">
            {blocks.map((block, bi) => {
              const isDone = !!doneMap[`${couponId}:${bi}`];
              return (
                <div
                  key={bi}
                  className={`border rounded-xl transition-opacity ${
                    isDone ? 'border-emerald-300 bg-emerald-50/50 opacity-70' : 'border-slate-200 bg-slate-50/60'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200/80">
                    <div className="text-xs sm:text-sm font-semibold text-slate-900 tabular-nums">
                      Kupon {bi + 1}{' '}
                      <span className="text-slate-500 font-normal">
                        · {block.columnCount} kolon · {(block.columnCount * unitPrice).toLocaleString('tr-TR')} TL
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => copyBlock(bi, block.picks)}
                        className="inline-flex items-center gap-1 text-xs text-slate-700 hover:text-slate-900 px-2.5 py-1 rounded bg-white border border-slate-300 hover:bg-slate-100 transition-colors cursor-pointer"
                      >
                        {copiedIdx === bi ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{copiedIdx === bi ? 'Kopyalandı' : 'Kopyala'}</span>
                      </button>
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-800 font-medium cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={isDone}
                          onChange={() => toggleDone(bi)}
                          className="rounded border-slate-300 accent-emerald-600"
                        />
                        <span>Girildi</span>
                      </label>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 p-3 text-xs">
                    {block.picks.map((picks, mi) => {
                      const m = matches[mi];
                      const multi = picks.length > 1;
                      return (
                        <div
                          key={mi}
                          className={`flex items-center justify-between gap-2 px-2 py-1 rounded ${
                            multi ? 'bg-amber-50' : ''
                          }`}
                        >
                          <span className="truncate text-slate-700">
                            <span className="font-mono text-slate-400 mr-1.5">{mi + 1}.</span>
                            {m?.home} – {m?.away}
                          </span>
                          <span
                            className={`font-mono font-bold tracking-wider shrink-0 ${
                              multi ? 'text-amber-700' : 'text-emerald-700'
                            }`}
                          >
                            {picks.join(' ')}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};

interface ImportBulletinModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentWeek: number;
  onImport: (newMatches: MatchItem[], weekNo: number) => void;
}

export const ImportBulletinModal: React.FC<ImportBulletinModalProps> = ({
  isOpen,
  onClose,
  currentWeek,
  onImport
}) => {
  const [text, setText] = useState('');
  const [weekNo, setWeekNo] = useState(String(currentWeek));
  const [error, setError] = useState('');

  useEffect(() => {
    setWeekNo(String(currentWeek));
    setError('');
  }, [currentWeek, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseBulletinText(text);
    if (!parsed) {
      setError('Lütfen her satırda bir maç olacak şekilde tam 15 maçlık bülten girin (ör: 1. AEK Athens - Galatasaray 08.12 23:00 19 21 60).');
      return;
    }
    const wk = parseInt(weekNo, 10);
    onImport(parsed, isNaN(wk) ? currentWeek : wk);
    setText('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-start justify-center overflow-y-auto p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-xl my-6 text-slate-900 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between p-5 border-b border-slate-200 bg-slate-50/70">
          <div>
            <h3 className="text-base font-bold text-slate-900">Yeni Bülten Yükle (15 Maç)</h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Maçları satır satır yapıştırın; tarih, saat ve halkoyu yüzdeleri isteğe bağlıdır.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="flex items-center gap-3">
            <label htmlFor="wk-input" className="text-xs font-medium text-slate-700">
              Hafta Numarası:
            </label>
            <input
              id="wk-input"
              type="number"
              min={1}
              max={60}
              value={weekNo}
              onChange={(e) => setWeekNo(e.target.value)}
              className="w-24 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
          </div>

          <textarea
            rows={11}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (error) setError('');
            }}
            placeholder={
              '1. AEK Athens - Galatasaray 08.12 23:00 19 21 60\n2. AS Roma - Sporting Lizbon 08.12 23:00 70 18 12\n...'
            }
            className="w-full text-xs font-mono bg-slate-50 border border-slate-300 focus:border-emerald-600 focus:outline-none rounded-xl p-3 text-slate-900 placeholder-slate-400"
          />

          {error && (
            <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              Vazgeç
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-colors cursor-pointer"
            >
              Bülteni Uygula
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
