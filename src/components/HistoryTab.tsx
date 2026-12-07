import React, { useMemo } from 'react';
import { Trash2 } from 'lucide-react';
import { HistoryWeek } from '../types/toto';

interface HistoryTabProps {
  historyWeeks: HistoryWeek[];
  onUpdateWonTl: (id: string, wonTl: number) => void;
  onDeleteWeek: (id: string) => void;
  onClearHistory: () => void;
}

export const HistoryTab: React.FC<HistoryTabProps> = ({
  historyWeeks,
  onUpdateWonTl,
  onDeleteWeek,
  onClearHistory
}) => {
  const kasa = useMemo(() => {
    const playedW = historyWeeks.filter((w) => w.isPlayed !== false);
    const spent = playedW.reduce((a, w) => a + (w.costTl || w.totalColumns * 10), 0);
    const won = playedW.reduce((a, w) => a + (w.wonTl || 0), 0);
    const net = won - spent;
    const best = playedW.reduce((mx, w) => Math.max(mx, w.bestHit || 0), 0);

    const monthlyMap: Record<string, { spent: number; won: number }> = {};
    playedW.forEach((w) => {
      const d = new Date(w.createdAtISO);
      if (isNaN(d.getTime())) return;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      if (!monthlyMap[key]) monthlyMap[key] = { spent: 0, won: 0 };
      monthlyMap[key].spent += w.costTl || w.totalColumns * 10;
      monthlyMap[key].won += w.wonTl || 0;
    });

    const monthlyRows = Object.entries(monthlyMap)
      .sort(([a], [b]) => b.localeCompare(a))
      .slice(0, 12);

    return { playedW, spent, won, net, best, monthlyRows };
  }, [historyWeeks]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-slate-200/90 shadow-xs rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base sm:text-lg font-bold text-slate-900">
            Geçmiş Haftalar &amp; Kasa Performansı
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Arşivlediğiniz haftalarda harcama, kazanç, en iyi tutan kolon ve aylık kasa dengesini izleyin.
          </p>
        </div>

        {historyWeeks.length > 0 && (
          <button
            type="button"
            onClick={onClearHistory}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-white hover:bg-rose-50 text-rose-600 border border-slate-300 hover:border-rose-300 transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Arşivi Temizle</span>
          </button>
        )}
      </div>

      {/* Kasa Summary */}
      <div className="bg-white border border-slate-200/90 shadow-xs rounded-2xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm sm:text-base font-bold text-slate-900">
            Kasa &amp; Haftalık Performans Özeti
          </h3>
          <span className="text-xs font-semibold text-emerald-700 tabular-nums">
            {kasa.best > 0 ? `En İyi Derece: ${kasa.best} / 15` : 'En İyi Derece: –'}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5">
            <div className="text-slate-500">Toplam Harcanan</div>
            <div className="text-lg font-mono font-bold text-slate-900 mt-1 tabular-nums">
              {kasa.spent.toLocaleString('tr-TR')} TL
            </div>
          </div>
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5">
            <div className="text-emerald-800 font-medium">Toplam Kazanılan</div>
            <div className="text-lg font-mono font-bold text-emerald-700 mt-1 tabular-nums">
              {kasa.won.toLocaleString('tr-TR')} TL
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5">
            <div className="text-slate-500">Net Durum</div>
            <div
              className={`text-lg font-mono font-bold mt-1 tabular-nums ${
                kasa.net >= 0 ? 'text-emerald-700' : 'text-rose-600'
              }`}
            >
              {kasa.net >= 0 ? '+' : ''}
              {kasa.net.toLocaleString('tr-TR')} TL
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5">
            <div className="text-slate-500">Oynanan Hafta</div>
            <div className="text-lg font-mono font-bold text-slate-900 mt-1 tabular-nums">
              {kasa.playedW.length}
            </div>
          </div>
        </div>

        {/* Bar Chart of Weekly Best Hits */}
        <div className="pt-4 border-t border-slate-200">
          {kasa.playedW.length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-4">
              Oynadığım Kuponlar sekmesinden hafta arşivlediğinizde performans grafiği burada görünür.
            </p>
          ) : (
            <div className="flex items-end gap-3 h-28 overflow-x-auto pb-1">
              {kasa.playedW
                .slice(0, 12)
                .reverse()
                .map((w) => {
                  const barH = Math.max(12, Math.round((w.bestHit / 15) * 68));
                  const barCls = w.bestHit >= 12 ? 'bg-emerald-600' : 'bg-slate-400';
                  return (
                    <div key={w.id} className="flex flex-col items-center gap-1 min-w-[48px] tabular-nums">
                      <span className="text-[11px] font-mono font-bold text-slate-700">
                        {w.bestHit}/15
                      </span>
                      <div className={`w-7 rounded-t ${barCls}`} style={{ height: `${barH}px` }} />
                      <span className="text-[10px] text-slate-500 truncate max-w-[54px]">
                        {w.title.split(' ')[0]}
                      </span>
                    </div>
                  );
                })}
            </div>
          )}
        </div>

        {/* Monthly Breakdown */}
        {kasa.monthlyRows.length > 0 && (
          <div className="pt-4 border-t border-slate-200 space-y-2 text-xs">
            <div className="font-semibold text-slate-800">Aylık Kasa Özeti</div>
            <div className="divide-y divide-slate-200/80">
              {kasa.monthlyRows.map(([ym, row]) => {
                const net = row.won - row.spent;
                return (
                  <div key={ym} className="flex items-center justify-between py-2 tabular-nums">
                    <span className="font-mono text-slate-700">
                      {ym.slice(5)}/{ym.slice(0, 4)}
                    </span>
                    <span className="text-slate-500">
                      Harcama {row.spent.toLocaleString('tr-TR')} TL · Kazanç{' '}
                      {row.won.toLocaleString('tr-TR')} TL
                    </span>
                    <span
                      className={`font-mono font-bold ${
                        net >= 0 ? 'text-emerald-700' : 'text-rose-600'
                      }`}
                    >
                      {net >= 0 ? '+' : ''}
                      {net.toLocaleString('tr-TR')} TL
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Archived Week Cards */}
      <div className="space-y-3">
        {historyWeeks.map((w) => (
          <div
            key={w.id}
            className="bg-white border border-slate-200/90 shadow-xs rounded-2xl p-5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900">{w.title}</h4>
                <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                  {w.playedMatches}/15 maç sonuçlandı · {w.totalColumns} kolon · Harcama{' '}
                  {w.costTl.toLocaleString('tr-TR')} TL · En iyi: {w.bestHit}/15
                </p>
              </div>

              <div className="flex items-center gap-3">
                <div className="flex items-center gap-1.5 text-xs">
                  <label htmlFor={`won-${w.id}`} className="text-slate-600">
                    Kazanç (TL):
                  </label>
                  <input
                    id={`won-${w.id}`}
                    type="number"
                    min={0}
                    step={10}
                    value={w.wonTl}
                    onChange={(e) => onUpdateWonTl(w.id, Math.max(0, Number(e.target.value) || 0))}
                    className="w-24 px-2 py-1 text-right font-mono bg-slate-50 border border-slate-300 rounded-lg text-emerald-700 font-semibold focus:border-emerald-600 focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => onDeleteWeek(w.id)}
                  aria-label="Hafta kaydını sil"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="text-xs text-slate-700 flex flex-wrap gap-4 tabular-nums font-mono">
              <span>15 Bilen: {w.summary15}</span>
              <span>14 Bilen: {w.summary14}</span>
              <span>13 Bilen: {w.summary13}</span>
              <span>12 Bilen: {w.summary12}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
