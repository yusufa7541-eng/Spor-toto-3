import React, { useMemo, useState } from 'react';
import {
  Archive,
  Check,
  Layers,
  Pencil,
  Radio,
  RefreshCw,
  Scissors,
  Trash2,
  Trophy,
  X
} from 'lucide-react';
import { evaluateColumnsPayout } from '../engine/totoEngine';
import { LiveMatchStatus, MatchItem, PickOption, PlayedCoupon } from '../types/toto';

interface PlayedTabProps {
  matches: MatchItem[];
  matchResults: Record<number, PickOption | null>;
  matchScores: Record<number, string>;
  liveStatuses: Record<number, LiveMatchStatus>;
  lastLiveSyncISO: string | null;
  hasLiveMatch: boolean;
  playedCoupons: PlayedCoupon[];
  activeCouponId: string;
  onSelectCouponId: (id: string) => void;
  generatedColumns: PickOption[][];
  onToggleStatus: (id: string) => void;
  onRenameCoupon: (id: string, nextTitle: string) => void;
  onDedupeCoupons: (onlyPlayed: boolean) => void;
  onDeleteCoupon: (id: string) => void;
  onOpenPacker: (couponId: string, couponName: string, cols: PickOption[][], unitPrice: number) => void;
  onArchiveWeek: (cols: PickOption[][], unitPrice: number, isPlayed: boolean) => void;
}

interface IndexedColumn {
  col: PickOption[];
  sourceIndex: number;
  couponTag?: string;
}

export const PlayedTab: React.FC<PlayedTabProps> = ({
  matches,
  matchResults,
  matchScores,
  liveStatuses,
  lastLiveSyncISO,
  hasLiveMatch,
  playedCoupons,
  activeCouponId,
  onSelectCouponId,
  generatedColumns,
  onToggleStatus,
  onRenameCoupon,
  onDedupeCoupons,
  onDeleteCoupon,
  onOpenPacker,
  onArchiveWeek
}) => {
  const [showOnlyPlayed, setShowOnlyPlayed] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [ballImgError, setBallImgError] = useState(false);

  const reallyPlayedList = useMemo(
    () => playedCoupons.filter((c) => c.isPlayed),
    [playedCoupons]
  );

  const realColsTotal = useMemo(
    () => reallyPlayedList.reduce((acc, c) => acc + (c.columns?.length ?? 0), 0),
    [reallyPlayedList]
  );

  const realCostTotal = useMemo(
    () =>
      reallyPlayedList.reduce(
        (acc, c) => acc + (c.columns?.length ?? 0) * (c.unitPrice || 10),
        0
      ),
    [reallyPlayedList]
  );

  const visibleCoupons = showOnlyPlayed ? reallyPlayedList : playedCoupons;
  const isUnifiedAllPlayed =
    showOnlyPlayed &&
    reallyPlayedList.length > 1 &&
    (activeCouponId === 'all_played' || activeCouponId === 'current');

  const activeCoupon = useMemo(() => {
    if (isUnifiedAllPlayed) return null;
    if (activeCouponId === 'current' && !showOnlyPlayed) {
      return {
        id: 'current',
        name: `Taslak: Aktif Bülten (${generatedColumns.length} Kolon)`,
        unitPrice: 10,
        isPlayed: false,
        columns: generatedColumns
      };
    }
    const found = visibleCoupons.find((c) => c.id === activeCouponId) ?? visibleCoupons[0];
    if (found) return found;
    if (!showOnlyPlayed && generatedColumns.length > 0) {
      return {
        id: 'current',
        name: `Taslak: Aktif Bülten (${generatedColumns.length} Kolon)`,
        unitPrice: 10,
        isPlayed: false,
        columns: generatedColumns
      };
    }
    return null;
  }, [isUnifiedAllPlayed, activeCouponId, showOnlyPlayed, visibleCoupons, generatedColumns]);

  const indexedCols: IndexedColumn[] = useMemo(() => {
    if (isUnifiedAllPlayed) {
      const list: IndexedColumn[] = [];
      reallyPlayedList.forEach((cp) => {
        const shortName = cp.name.replace(/\s*\([^)]*\)\s*$/, '').trim();
        cp.columns.forEach((col, i) => {
          list.push({
            col,
            sourceIndex: i,
            couponTag: shortName
          });
        });
      });
      return list;
    }
    return (activeCoupon?.columns ?? []).map((col, i) => ({
      col,
      sourceIndex: i
    }));
  }, [isUnifiedAllPlayed, reallyPlayedList, activeCoupon]);

  const targetCols = useMemo(() => indexedCols.map((x) => x.col), [indexedCols]);
  const activePayout = useMemo(
    () => evaluateColumnsPayout(matches, targetCols),
    [matches, targetCols]
  );
  const playedMatchesCount = matches.filter((m) => !!matchResults[m.id]).length;
  const liveCount = matches.filter((m) => liveStatuses[m.id]?.state === 'in').length;

  const evaluation = useMemo(() => {
    let c15 = 0;
    let c14 = 0;
    let c13 = 0;
    let c12 = 0;
    let cLost = 0;

    const rows = indexedCols.map((item, globalIdx) => {
      let correct = 0;
      let wrong = 0;
      for (let i = 0; i < matches.length; i++) {
        const res = matchResults[matches[i].id];
        if (!res) continue;
        if (item.col[i] === res) correct++;
        else wrong++;
      }

      let status = "15'e Gidiyor";
      let tier: '15' | '14' | '13' | '12' | 'lost' = '15';
      if (wrong === 0) {
        c15++;
        if (playedMatchesCount === 15) status = '15 BİLDİ';
      } else if (wrong === 1) {
        c14++;
        tier = '14';
        status = playedMatchesCount === 15 ? '14 BİLDİ' : "14'e Gidiyor";
      } else if (wrong === 2) {
        c13++;
        tier = '13';
        status = playedMatchesCount === 15 ? '13 BİLDİ' : "13'e Gidiyor";
      } else if (wrong === 3) {
        c12++;
        tier = '12';
        status = playedMatchesCount === 15 ? '12 BİLDİ' : "12'ye Gidiyor";
      } else {
        cLost++;
        tier = 'lost';
        status = 'Kaybetti';
      }

      return {
        idx: globalIdx,
        sourceIndex: item.sourceIndex,
        couponTag: item.couponTag,
        col: item.col,
        correct,
        wrong,
        status,
        tier
      };
    });

    // En çok doğru / en az yanlış olandan aşağıya sırala (15 -> 14 -> 13 -> 12 -> Kaybeden)
    rows.sort((a, b) => a.wrong - b.wrong || b.correct - a.correct || a.idx - b.idx);

    const won15 = rows.filter((r) => r.correct === 15).length;
    const won14 = rows.filter((r) => r.correct === 14).length;
    const won13 = rows.filter((r) => r.correct === 13).length;

    return { rows, c15, c14, c13, c12, cLost, won15, won14, won13 };
  }, [indexedCols, matches, matchResults, playedMatchesCount]);

  const lastSyncLabel = useMemo(() => {
    if (!lastLiveSyncISO) return '';
    const dt = new Date(lastLiveSyncISO);
    if (Number.isNaN(dt.getTime())) return '';
    return dt.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }, [lastLiveSyncISO]);

  return (
    <div className="space-y-6">
      {/* Control Header */}
      <div className="bg-white border border-slate-200/90 shadow-xs rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3.5">
            {!ballImgError && (
              <div className="w-12 h-12 rounded-xl overflow-hidden border border-emerald-200 bg-emerald-100 shrink-0 hidden sm:block">
                <img
                  src="/src/assets/images/card_match_ball_1796651452443.webp"
                  alt="Yeşil sahada maç topu"
                  referrerPolicy="no-referrer"
                  onError={() => setBallImgError(true)}
                  className="w-full h-full object-cover"
                />
              </div>
            )}
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900">
                Oynadığım Kuponlar &amp; Canlı Takip
              </h2>
              <div className="text-xs text-slate-600 mt-0.5 flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                  <Radio className={`w-3.5 h-3.5 ${hasLiveMatch ? 'animate-pulse text-emerald-600' : 'text-emerald-600'}`} />
                  <span>
                    {liveCount > 0
                      ? `${liveCount} canlı maç anlık güncelleniyor`
                      : 'Maç saatlerinde skorlar otomatik güncellenir'}
                  </span>
                </span>
                {lastSyncLabel && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-500 tabular-nums">Son güncelleme: {lastSyncLabel}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex p-0.5 rounded-lg bg-slate-100 border border-slate-200 text-[11px]">
              <button
                type="button"
                onClick={() => setShowOnlyPlayed(true)}
                className={`px-2 py-1 rounded-md font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  showOnlyPlayed
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Sadece Oynadıklarım
              </button>
              <button
                type="button"
                onClick={() => setShowOnlyPlayed(false)}
                className={`px-2 py-1 rounded-md font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  !showOnlyPlayed
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Tümü (Taslak Dahil)
              </button>
            </div>

            <select
              aria-label="Kupon Seç"
              value={isUnifiedAllPlayed ? 'all_played' : activeCoupon?.id ?? 'none'}
              onChange={(e) => onSelectCouponId(e.target.value)}
              className="text-xs font-medium bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 max-w-xs focus:border-emerald-600 focus:outline-none"
            >
              {showOnlyPlayed && reallyPlayedList.length > 1 && (
                <option value="all_played">
                  Tüm Oynananlar ({realColsTotal} Kolon · Birleşik Sıralama)
                </option>
              )}
              {!showOnlyPlayed && generatedColumns.length > 0 && (
                <option value="current">
                  Taslak: Aktif Bülten ({generatedColumns.length} Kolon)
                </option>
              )}
              {visibleCoupons.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.isPlayed ? '[Oynandı] ' : '[Taslak] '}
                  {c.name}
                </option>
              ))}
              {visibleCoupons.length === 0 && (showOnlyPlayed || generatedColumns.length === 0) && (
                <option value="none">Kayıtlı kupon bulunmuyor</option>
              )}
            </select>
          </div>
        </div>

        {/* Action Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200">
          <div className="text-xs text-slate-600 tabular-nums flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>
              Bu Hafta Gerçekten Oynanan:{' '}
              <strong className="text-slate-900">
                {reallyPlayedList.length} kupon · {realColsTotal} kolon
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Toplam Harcama:{' '}
              <strong className="font-mono text-emerald-700">
                {realCostTotal.toLocaleString('tr-TR')} TL
              </strong>
            </span>
            {targetCols.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-semibold text-amber-700">
                  {activePayout.label} (Halkoyu %{activePayout.avgPublicPct})
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {activeCoupon && activeCoupon.columns.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  onOpenPacker(
                    activeCoupon.id,
                    activeCoupon.name,
                    activeCoupon.columns,
                    activeCoupon.unitPrice || 10
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Layers className="w-3 h-3" />
                <span>Siteye Kolay Giriş</span>
              </button>
            )}

            {activeCoupon && activeCoupon.id !== 'current' && (
              <>
                {editingId === activeCoupon.id ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      onRenameCoupon(activeCoupon.id, editTitle);
                      setEditingId(null);
                    }}
                    className="inline-flex items-center gap-1"
                  >
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      placeholder="Yeni kupon adı"
                      autoFocus
                      className="w-36 px-2 py-1 rounded-lg text-[11px] bg-white border border-emerald-600 text-slate-900 focus:outline-none"
                    />
                    <button
                      type="submit"
                      aria-label="İsmi kaydet"
                      className="p-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                    >
                      <Check className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      aria-label="İptal"
                      className="p-1.5 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(activeCoupon.id);
                      setEditTitle(activeCoupon.name.replace(/\s*\([^)]*\)\s*$/, '').trim());
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>Adını Değiştir</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onToggleStatus(activeCoupon.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>{activeCoupon.isPlayed ? 'Taslağa Al' : 'Oynandı İşaretle'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteCoupon(activeCoupon.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-white hover:bg-rose-50 text-rose-600 border border-slate-300 hover:border-rose-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Kuponu Sil</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => onDedupeCoupons(showOnlyPlayed)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Scissors className="w-3 h-3" />
              <span>Çakışanları Temizle</span>
            </button>

            <button
              type="button"
              onClick={() =>
                onArchiveWeek(
                  targetCols,
                  activeCoupon?.unitPrice || 10,
                  activeCoupon?.isPlayed ?? true
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Archive className="w-3 h-3" />
              <span>Haftayı Arşivle</span>
            </button>
          </div>
        </div>

        {/* Quick Named Coupon Tabs */}
        {visibleCoupons.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="text-xs text-slate-500">Kayıtlı Kuponlar:</span>
            {showOnlyPlayed && reallyPlayedList.length > 1 && (
              <button
                type="button"
                onClick={() => onSelectCouponId('all_played')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isUnifiedAllPlayed
                    ? 'bg-emerald-600 text-white border-emerald-600 font-semibold shadow-xs'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400'
                }`}
              >
                Tüm Oynananlar ({realColsTotal})
              </button>
            )}
            {visibleCoupons.map((c) => {
              const selected = !isUnifiedAllPlayed && activeCoupon?.id === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onSelectCouponId(c.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    selected
                      ? 'bg-emerald-600 text-white border-emerald-600 font-semibold shadow-xs'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400'
                  }`}
                >
                  {c.name}
                </button>
              );
            })}
          </div>
        )}

        {/* 15 / 14 / 13 / 12 / Lost Counters */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
            <div className="text-xs text-slate-500">Başlayan / Biten Maç</div>
            <div className="text-lg font-mono font-bold text-slate-900 mt-1 tabular-nums">
              {playedMatchesCount} / {matches.length}
            </div>
          </div>
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3">
            <div className="text-xs text-emerald-800 font-medium">15&apos;e Giden</div>
            <div className="text-lg font-mono font-bold text-emerald-700 mt-1 tabular-nums">
              {evaluation.c15}
            </div>
          </div>
          <div className="bg-teal-50 border border-teal-200 rounded-xl p-3">
            <div className="text-xs text-teal-800 font-medium">14&apos;e Giden</div>
            <div className="text-lg font-mono font-bold text-teal-700 mt-1 tabular-nums">
              {evaluation.c14}
            </div>
          </div>
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
            <div className="text-xs text-amber-800 font-medium">13&apos;e Giden</div>
            <div className="text-lg font-mono font-bold text-amber-700 mt-1 tabular-nums">
              {evaluation.c13}
            </div>
          </div>
          <div className="bg-orange-50 border border-orange-200 rounded-xl p-3">
            <div className="text-xs text-orange-800 font-medium">12&apos;ye Giden</div>
            <div className="text-lg font-mono font-bold text-orange-700 mt-1 tabular-nums">
              {evaluation.c12}
            </div>
          </div>
          <div className="bg-rose-50 border border-rose-200 rounded-xl p-3">
            <div className="text-xs text-rose-800 font-medium">Kaybeden</div>
            <div className="text-lg font-mono font-bold text-rose-700 mt-1 tabular-nums">
              {evaluation.cLost}
            </div>
          </div>
        </div>

        {(evaluation.won15 > 0 || evaluation.won14 > 0 || evaluation.won13 > 0) && (
          <div
            role="status"
            className="bg-emerald-600 text-white rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 shadow-sm"
          >
            <div className="flex items-center gap-2 text-xs sm:text-sm font-bold">
              <Trophy className="w-4 h-4 text-amber-300 shrink-0" />
              <span>
                Kazanç Bildirimi:{' '}
                {[
                  evaluation.won15 > 0 ? `${evaluation.won15} kolon 15 BİLDİ` : '',
                  evaluation.won14 > 0 ? `${evaluation.won14} kolon 14 BİLDİ` : '',
                  evaluation.won13 > 0 ? `${evaluation.won13} kolon 13 BİLDİ` : ''
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </div>
            <span className="text-[11px] text-emerald-100 font-medium">
              En başarılı kolonlar matrisin en üstünde listelenir.
            </span>
          </div>
        )}
      </div>

      {/* Live 15-Match Quick Scoreboard Strip */}
      <div className="bg-white border border-slate-200/90 shadow-xs rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs sm:text-sm font-bold text-slate-900">
            15 Maç Canlı Skor Özeti
          </h3>
          <div className="flex items-center gap-3 text-[11px] text-slate-600">
            <span className="inline-flex items-center gap-1">
              <span className="w-3 h-3 rounded bg-emerald-600 inline-block" /> Doğru
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-3 h-3 rounded bg-rose-600 inline-block" /> Yanlış
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-3 h-3 rounded bg-white border border-slate-300 inline-block" /> Oynanmadı
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
          {matches.map((m, mi) => {
            const st = liveStatuses[m.id];
            const res = matchResults[m.id];
            const score = matchScores[m.id];
            const isLive = st?.state === 'in';
            const isDone = st?.state === 'post' || (!st && !!res);
            let c1 = 0;
            let cX = 0;
            let c2 = 0;
            for (const col of targetCols) {
              const p = col[mi];
              if (p === '1') c1++;
              else if (p === 'X') cX++;
              else if (p === '2') c2++;
            }

            return (
              <div
                key={m.id}
                className={`rounded-xl border px-2.5 py-2 text-[11px] flex flex-col justify-between gap-1.5 tabular-nums ${
                  isLive
                    ? 'bg-emerald-50/70 border-emerald-300'
                    : isDone
                      ? 'bg-slate-50 border-slate-200'
                      : 'bg-white border-slate-200/80'
                }`}
              >
                <div className="flex items-start justify-between gap-1.5">
                  <div className="min-w-0">
                    <div className="text-[10.5px] leading-tight font-semibold text-slate-800 break-words">
                      {m.id}. {m.home} – {m.away}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      <span className="font-mono">{m.date}</span>
                      {(isLive || isDone) && (
                        <span className={isLive ? ' text-emerald-700 font-bold' : ' text-slate-700 font-semibold'}>
                          {' · '}{isLive ? st.label || 'CANLI' : st?.label || 'MS'}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    {res ? (
                      <div className="flex flex-col items-end gap-0.5">
                        <span className="font-mono font-bold text-slate-900">
                          {score || '–'}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                            isLive
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-800 text-white'
                          }`}
                        >
                          {res}
                        </span>
                      </div>
                    ) : (
                      <span className="text-[10px] font-mono text-slate-400">–</span>
                    )}
                  </div>
                </div>

                {targetCols.length > 0 && (
                  <div className="flex items-center gap-1 pt-1 border-t border-slate-200/70 text-[10px] font-mono">
                    {(['1', 'X', '2'] as const).map((opt) => {
                      const cnt = opt === '1' ? c1 : opt === 'X' ? cX : c2;
                      const isHit = res === opt;
                      return (
                        <span
                          key={opt}
                          className={`flex-1 text-center py-0.5 rounded border ${
                            isHit
                              ? 'bg-emerald-600 text-white border-emerald-600 font-bold'
                              : cnt > 0
                                ? 'bg-slate-100 text-slate-800 border-slate-200 font-semibold'
                                : 'bg-white text-slate-400 border-slate-200/70'
                          }`}
                        >
                          {opt}:{cnt}
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Column x Match Hit Matrix (1 / X / 2 inside crisp white / green / red boxes) */}
      <div className="bg-white border border-slate-200/90 shadow-xs rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              {isUnifiedAllPlayed
                ? 'Tüm Oynadığım Kuponlar — Canlı Başarı Sıralaması'
                : activeCoupon
                  ? activeCoupon.name
                  : 'Kolon & Maç Doğru / Yanlış Matrisi'}
            </h3>
            <p className="text-[11px] text-slate-500">
              Kolonlar en yüksek doğru sayısına göre (15&apos;e giden en üstte) otomatik sıralanır.
            </p>
          </div>
          <span className="text-xs text-slate-500 tabular-nums">
            {targetCols.length} kolon gösteriliyor
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Kolon</th>
                <th className="px-2.5 py-2.5 text-center font-semibold whitespace-nowrap">D / Y</th>
                <th className="px-3 py-2.5 text-center font-semibold whitespace-nowrap">Durum</th>
                {matches.map((m) => {
                  const st = liveStatuses[m.id];
                  const res = matchResults[m.id];
                  const score = matchScores[m.id];
                  const isLive = st?.state === 'in';
                  return (
                    <th
                      key={m.id}
                      title={`${m.home} – ${m.away}${score ? ` (${score})` : ''}`}
                      className="px-1.5 py-2 text-center font-mono font-semibold min-w-[38px]"
                    >
                      <div className="text-slate-700">{m.id}</div>
                      {res ? (
                        <div className="mt-0.5 space-y-0.5">
                          {score && (
                            <div
                              className={`text-[9px] leading-none font-bold ${
                                isLive ? 'text-emerald-700' : 'text-slate-600'
                              }`}
                            >
                              {score}
                            </div>
                          )}
                          <div
                            className={`inline-block px-1 rounded text-[10px] leading-tight font-bold ${
                              isLive
                                ? 'bg-emerald-600 text-white'
                                : 'bg-slate-200 text-slate-800'
                            }`}
                          >
                            {res}
                          </div>
                        </div>
                      ) : (
                        <div className="text-[9px] text-slate-400 font-normal mt-0.5">–</div>
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 tabular-nums font-mono">
              {evaluation.rows.length === 0 ? (
                <tr>
                  <td colSpan={18} className="px-4 py-10 text-center text-slate-500 font-sans">
                    Takip edilecek kupon bulunamadı. Bülten veya YZ Kupon sekmesinden kupon oluşturup kaydedin.
                  </td>
                </tr>
              ) : (
                evaluation.rows.slice(0, 200).map((row) => {
                  const statusColor =
                    row.tier === '15'
                      ? 'text-emerald-700'
                      : row.tier === '14'
                        ? 'text-teal-700'
                        : row.tier === '13'
                          ? 'text-amber-700'
                          : row.tier === '12'
                            ? 'text-orange-700'
                            : 'text-rose-700';

                  return (
                    <tr key={row.idx} className="hover:bg-slate-50/80">
                      <td className="px-3 py-2 text-slate-600 whitespace-nowrap">
                        <span className="font-bold">#{row.sourceIndex + 1}</span>
                        {row.couponTag && (
                          <span className="ml-1.5 text-[10px] font-sans text-slate-500">
                            {row.couponTag}
                          </span>
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-center whitespace-nowrap">
                        <span className="text-emerald-700 font-bold">{row.correct}</span>
                        <span className="text-slate-400 mx-0.5">/</span>
                        <span className="text-rose-600 font-bold">{row.wrong}</span>
                      </td>
                      <td className={`px-3 py-2 text-center font-sans font-semibold whitespace-nowrap ${statusColor}`}>
                        {row.status}
                      </td>
                      {row.col.map((pick, mi) => {
                        const res = matchResults[matches[mi].id];
                        const boxCls = !res
                          ? 'bg-white border-slate-300 text-slate-800 shadow-2xs'
                          : pick === res
                            ? 'bg-emerald-600 border-emerald-600 text-white shadow-xs'
                            : 'bg-rose-600 border-rose-600 text-white shadow-xs';
                        return (
                          <td key={mi} className="px-1 py-1.5 text-center">
                            <div
                              className={`mx-auto w-7 h-7 rounded-md border flex items-center justify-center text-xs font-mono font-bold transition-colors ${boxCls}`}
                            >
                              {pick}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
