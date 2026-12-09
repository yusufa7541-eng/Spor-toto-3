import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Copy,
  Cpu,
  RotateCcw,
  SlidersHorizontal,
  Users
} from 'lucide-react';
import { createDefaultFilters } from '../data/defaultBulletin';
import {
  evaluateColumnsPayout,
  findChannelPickForMatch,
  getBlendedWeights,
  getDefaultFavorite
} from '../engine/totoEngine';
import {
  AiCouponData,
  AiFilterProfile,
  FilterConfig,
  GeminiCouponData,
  MatchItem,
  PickOption,
  SystemMode,
  YouTubeChannel
} from '../types/toto';
import { copyToClipboard } from '../utils/clipboard';
import { TeamCrest } from './TeamCrest';

interface AiCouponTabProps {
  matches: MatchItem[];
  ytChannels: YouTubeChannel[];
  geminiCoupon?: GeminiCouponData | null;
  userSelections: Record<number, PickOption[]>;
  aiCoupon: AiCouponData;
  unitPrice: number;
  onGenerateAi: (
    minTL: number,
    maxTL: number,
    strategy: 'balanced' | 'safe' | 'contrarian',
    preferredProfile?: AiFilterProfile
  ) => void;
  onSelectProfile: (profile: AiFilterProfile) => void;
  onUpdateAiFilters: (nextFilters: FilterConfig, nextSystemMode?: SystemMode) => void;
  onResetAiFilters: () => void;
  onLoadAiToBulletin: () => void;
  onSaveAiCoupon: (customName: string) => void;
  onApplyYtConsensus: () => void;
  onShowToast: (msg: string) => void;
}

const FILTER_PROFILES: AiFilterProfile[] = ['wide', 'medium', 'focused'];
const GUARANTEE_PROFILES: AiFilterProfile[] = ['g14', 'g13', 'g12'];

const SYSTEM_MODES: { id: SystemMode; label: string }[] = [
  { id: 'exact', label: 'Tam Filtre' },
  { id: 'g14', label: '14 Garantili' },
  { id: 'g13', label: '13 Garantili' },
  { id: 'g12', label: '12 Garantili' }
];

interface SmoothBoundInputProps {
  value: number;
  min: number;
  max: number;
  ariaLabel: string;
  onCommit: (val: number) => void;
  className?: string;
}

const SmoothBoundInput: React.FC<SmoothBoundInputProps> = ({
  value,
  min,
  max,
  ariaLabel,
  onCommit,
  className = ''
}) => {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  return (
    <input
      type="text"
      inputMode="numeric"
      aria-label={ariaLabel}
      value={draft}
      onChange={(e) => {
        const clean = e.target.value.replace(/[^\d]/g, '');
        setDraft(clean);
        if (clean !== '') {
          const parsed = parseInt(clean, 10);
          if (Number.isFinite(parsed)) {
            onCommit(Math.max(min, Math.min(max, parsed)));
          }
        }
      }}
      onBlur={() => {
        const parsed = parseInt(draft, 10);
        const finalVal = Number.isFinite(parsed) ? Math.max(min, Math.min(max, parsed)) : value;
        setDraft(String(finalVal));
        if (finalVal !== value) onCommit(finalVal);
      }}
      className={className}
    />
  );
};

export const AiCouponTab: React.FC<AiCouponTabProps> = ({
  matches,
  ytChannels,
  geminiCoupon = null,
  userSelections,
  aiCoupon,
  unitPrice,
  onGenerateAi,
  onSelectProfile,
  onUpdateAiFilters,
  onResetAiFilters,
  onLoadAiToBulletin,
  onSaveAiCoupon,
  onApplyYtConsensus,
  onShowToast
}) => {
  const [minTL, setMinTL] = useState(aiCoupon.minTL || 300);
  const [maxTL, setMaxTL] = useState(aiCoupon.maxTL || 400);
  const [minInput, setMinInput] = useState(String(aiCoupon.minTL || 300));
  const [maxInput, setMaxInput] = useState(String(aiCoupon.maxTL || 400));
  const [strategy, setStrategy] = useState<'balanced' | 'safe' | 'contrarian'>(
    aiCoupon.strategy || 'balanced'
  );
  const [aiCouponName, setAiCouponName] = useState('');
  const [bannerImgError, setBannerImgError] = useState(false);
  const [filterEditorOpen, setFilterEditorOpen] = useState(true);

  const commitRange = (rawMin = minInput, rawMax = maxInput) => {
    const parsedMin = parseInt(rawMin, 10);
    const parsedMax = parseInt(rawMax, 10);
    const nextMin = Math.max(
      unitPrice || 10,
      Number.isFinite(parsedMin) && parsedMin > 0 ? parsedMin : minTL
    );
    const nextMax = Math.max(
      nextMin,
      Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : maxTL
    );
    setMinTL(nextMin);
    setMaxTL(nextMax);
    setMinInput(String(nextMin));
    setMaxInput(String(nextMax));
    return { nextMin, nextMax };
  };

  const activeProfile: AiFilterProfile = aiCoupon.activeProfile || 'wide';
  const activeVariant = aiCoupon.variants?.[activeProfile];
  const cols = aiCoupon.columns;
  const activeFilters: FilterConfig = useMemo(
    () =>
      aiCoupon.appliedFilters ??
      activeVariant?.appliedFilters ??
      createDefaultFilters(matches),
    [aiCoupon.appliedFilters, activeVariant?.appliedFilters, matches]
  );
  const activeSystemMode: SystemMode =
    aiCoupon.systemMode ?? activeVariant?.systemMode ?? 'exact';

  // Live range telemetry of active columns so users see why lowering bounds changes cost
  const poolMetrics = useMemo(() => {
    if (cols.length === 0) {
      return { avgDraws: 0, minDraw: 0, maxDraw: 0, minSurp: 0, maxSurp: 0 };
    }
    let sumDraw = 0;
    let minDraw = 15;
    let maxDraw = 0;
    let minSurp = 15;
    let maxSurp = 0;
    for (const c of cols) {
      let d = 0;
      let s = 0;
      for (let i = 0; i < matches.length; i++) {
        if (c[i] === 'X') d++;
        if (c[i] !== getDefaultFavorite(matches[i])) s++;
      }
      sumDraw += d;
      if (d < minDraw) minDraw = d;
      if (d > maxDraw) maxDraw = d;
      if (s < minSurp) minSurp = s;
      if (s > maxSurp) maxSurp = s;
    }
    return {
      avgDraws: Number((sumDraw / cols.length).toFixed(2)),
      minDraw,
      maxDraw,
      minSurp,
      maxSurp
    };
  }, [cols, matches]);

  const handleCopy = () => {
    if (cols.length === 0) {
      onShowToast('Önce bütçeye uygun YZ kuponu oluşturun.');
      return;
    }
    const text = cols.map((c, i) => `${i + 1}: ${c.join('-')}`).join('\n');
    void copyToClipboard(text).then((ok) => {
      onShowToast(
        ok
          ? `${cols.length} adet YZ kolonu panoya kopyalandı.`
          : 'Pano kopyalama başarısız oldu.'
      );
    });
  };

  const handleBoundPairChange = (
    minKey: keyof FilterConfig,
    maxKey: keyof FilterConfig,
    which: 'min' | 'max',
    val: number
  ) => {
    const curMin = activeFilters[minKey] as number;
    const curMax = activeFilters[maxKey] as number;
    if (which === 'min') {
      onUpdateAiFilters({
        ...activeFilters,
        [minKey]: val,
        [maxKey]: Math.max(val, curMax)
      });
    } else {
      onUpdateAiFilters({
        ...activeFilters,
        [minKey]: Math.min(curMin, val),
        [maxKey]: val
      });
    }
  };

  const overlapCount = matches.filter((m) => {
    const my = userSelections[m.id] ?? [];
    const ai = aiCoupon.selections[m.id] ?? [];
    return my.length > 0 && my.some((o) => ai.includes(o));
  }).length;

  const handleProfileClick = (profileKey: AiFilterProfile) => {
    const { nextMin, nextMax } = commitRange();
    if (
      nextMin !== aiCoupon.minTL ||
      nextMax !== aiCoupon.maxTL ||
      strategy !== aiCoupon.strategy
    ) {
      onGenerateAi(nextMin, nextMax, strategy, profileKey);
    } else {
      onSelectProfile(profileKey);
    }
  };

  const renderVariantButton = (profileKey: AiFilterProfile) => {
    const v = aiCoupon.variants?.[profileKey];
    if (!v) return null;
    const isActive = activeProfile === profileKey;
    const costTl = v.columns.length * (aiCoupon.unitPrice || unitPrice);
    const payout = evaluateColumnsPayout(matches, v.columns);
    const modeShort =
      v.systemMode === 'exact'
        ? 'Tam'
        : v.systemMode === 'g14'
          ? '14G'
          : v.systemMode === 'g13'
            ? '13G'
            : '12G';

    return (
      <button
        key={profileKey}
        type="button"
        onClick={() => handleProfileClick(profileKey)}
        title={v.subtitle}
        className={`text-left rounded-xl px-2.5 py-2 border transition-all cursor-pointer space-y-1 ${
          isActive
            ? 'bg-emerald-50 border-emerald-500 shadow-xs ring-1 ring-emerald-500/30'
            : 'bg-white border-slate-200 hover:border-slate-300'
        }`}
      >
        <div className="flex items-center justify-between gap-1">
          <span
            className={`text-[11px] font-bold truncate ${
              isActive ? 'text-emerald-800' : 'text-slate-900'
            }`}
          >
            {v.title}
          </span>
          <span
            className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold shrink-0 ${
              isActive
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            {modeShort}
          </span>
        </div>

        <div className="flex items-center justify-between gap-1 text-[10px] tabular-nums">
          <span className="font-mono font-semibold text-slate-700">
            {v.stats.kapaliCount}K·{v.stats.cifteCount}Ç·{v.stats.bankoCount}B
          </span>
          <span className="font-mono font-bold text-emerald-700">
            {v.columns.length}k · {costTl.toLocaleString('tr-TR')}₺
          </span>
        </div>

        <div className="text-[9px] text-slate-500 flex items-center justify-between gap-1 tabular-nums">
          <span className="text-amber-700 font-semibold truncate">
            {payout.label.replace('İkramiye Potansiyeli: ', 'İkramiye: ')}
          </span>
          <span className="shrink-0">%{v.stats.eliminatedPct} elendi</span>
        </div>
      </button>
    );
  };

  return (
    <div className="space-y-5">
      {/* AI Configuration Banner with Tactical Football Visual */}
      <div className="relative rounded-2xl border border-emerald-200/80 overflow-hidden bg-emerald-900 shadow-sm">
        {!bannerImgError && (
          <img
            src="/src/assets/images/card_tactics_board_1796651451435.webp"
            alt="Saha kenarında taktik tahtası"
            referrerPolicy="no-referrer"
            onError={() => setBannerImgError(true)}
            className="absolute inset-0 w-full h-full object-cover opacity-55"
          />
        )}
        <div className="relative bg-gradient-to-r from-emerald-950/90 via-slate-900/80 to-emerald-900/60 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1 max-w-xl">
            <div className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5" />
              <span>Akıllı Bütçe &amp; Olasılık Optimizasyonu</span>
            </div>
            <h2 className="text-base sm:text-lg font-bold text-white">
              Filtreli ve Garantili 6 Farklı Yapay Zeka Kuponu
            </h2>
            <p className="text-xs text-slate-200 leading-relaxed">
              Favori koruma aktif · Ağırlık:{' '}
              {geminiCoupon ? (
                <>
                  <strong className="text-emerald-300">%35 Gemini</strong> ·{' '}
                  <strong className="text-white">%32 Halkoyu</strong> ·{' '}
                  <strong className="text-white">%16 YouTube</strong> ·{' '}
                  <strong className="text-white">%12 Form</strong> ·{' '}
                  <strong className="text-white">%5 Eksik</strong>
                </>
              ) : (
                <>
                  <strong className="text-emerald-300">%52 Halkoyu</strong> ·{' '}
                  <strong className="text-white">%24 YouTube</strong> ·{' '}
                  <strong className="text-white">%16 Form</strong> ·{' '}
                  <strong className="text-white">%8 Eksik</strong>{' '}
                  <span className="text-amber-300">(Gemini üretildiğinde %35 devreye girer)</span>
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 bg-white/95 backdrop-blur-sm border border-white/60 rounded-xl p-2.5 shadow-sm">
            <div className="flex items-center gap-1">
              <label htmlFor="ai-min-tl" className="text-[11px] font-medium text-slate-600">
                Min:
              </label>
              <input
                id="ai-min-tl"
                type="text"
                inputMode="numeric"
                value={minInput}
                onChange={(e) => setMinInput(e.target.value.replace(/[^\d]/g, ''))}
                onBlur={() => commitRange()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const { nextMin, nextMax } = commitRange();
                    onGenerateAi(nextMin, nextMax, strategy, activeProfile);
                  }
                }}
                className="w-16 px-1.5 py-1 text-[11px] font-mono font-bold rounded-md bg-slate-50 border border-slate-300 text-slate-900 focus:border-emerald-600 focus:outline-none tabular-nums"
              />
            </div>

            <div className="flex items-center gap-1">
              <label htmlFor="ai-max-tl" className="text-[11px] font-medium text-slate-600">
                Max:
              </label>
              <input
                id="ai-max-tl"
                type="text"
                inputMode="numeric"
                value={maxInput}
                onChange={(e) => setMaxInput(e.target.value.replace(/[^\d]/g, ''))}
                onBlur={() => commitRange()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const { nextMin, nextMax } = commitRange();
                    onGenerateAi(nextMin, nextMax, strategy, activeProfile);
                  }
                }}
                className="w-16 px-1.5 py-1 text-[11px] font-mono font-bold rounded-md bg-slate-50 border border-slate-300 text-slate-900 focus:border-emerald-600 focus:outline-none tabular-nums"
              />
            </div>

            <select
              aria-label="Kupon Stratejisi"
              value={strategy}
              onChange={(e) => {
                const nextStrat = e.target.value as 'balanced' | 'safe' | 'contrarian';
                setStrategy(nextStrat);
                const { nextMin, nextMax } = commitRange();
                onGenerateAi(nextMin, nextMax, nextStrat, activeProfile);
              }}
              className="px-2 py-1 text-[11px] font-medium rounded-md bg-slate-50 border border-slate-300 text-slate-900 focus:border-emerald-600 focus:outline-none"
            >
              <option value="balanced">Dengeli</option>
              <option value="safe">Favori</option>
              <option value="contrarian">Sürpriz</option>
            </select>

            <button
              type="button"
              onClick={() => {
                const { nextMin, nextMax } = commitRange();
                onGenerateAi(nextMin, nextMax, strategy, activeProfile);
              }}
              className="px-3 py-1.5 rounded-md text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
            >
              Kuponları Oluştur
            </button>
          </div>
        </div>
      </div>

      {/* Compact 6 AI Coupon Options (3 Pure Filters + 3 Guarantee Systems) */}
      {aiCoupon.variants && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="bg-white border border-slate-200/90 rounded-2xl p-3 space-y-2 shadow-2xs">
            <div className="text-[11px] font-bold text-slate-700 px-0.5">
              Sadece Filtreli Kuponlar (İndirgemesiz)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {FILTER_PROFILES.map((k) => renderVariantButton(k))}
            </div>
          </div>

          <div className="bg-white border border-slate-200/90 rounded-2xl p-3 space-y-2 shadow-2xs">
            <div className="text-[11px] font-bold text-slate-700 px-0.5">
              Garantili Sistem Kuponları (Ayrı Üretim)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {GUARANTEE_PROFILES.map((k) => renderVariantButton(k))}
            </div>
          </div>
        </div>
      )}

      {/* Generated AI Coupon Breakdown + Live Manual Filter Editor */}
      <div className="bg-white border border-slate-200/90 shadow-xs rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
          <div className="space-y-1">
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              {activeVariant ? `${activeVariant.title} — Maç Dağılımı` : 'Önerilen YZ Kuponu & Maç Dağılımı'}
            </h3>
            <p className="text-xs text-slate-600 tabular-nums">
              {cols.length > 0
                ? `${cols.length} kolon · ${(cols.length * (aiCoupon.unitPrice || unitPrice)).toLocaleString('tr-TR')} TL · Kolon başına ${aiCoupon.unitPrice || unitPrice} TL`
                : 'Seçili filtrelere uyan kolon kalmadı — aşağıdaki filtre sınırlarını genişletin.'}
            </p>
            {aiCoupon.stats && (() => {
              const activePayout = evaluateColumnsPayout(matches, cols);
              return (
                <div className="text-xs text-slate-700 space-y-0.5 pt-1 tabular-nums">
                  <div className="flex flex-wrap items-center gap-2">
                    <span>
                      Ham Havuz:{' '}
                      <strong className="font-mono text-slate-900">
                        {aiCoupon.stats.rawCount.toLocaleString('tr-TR')}
                      </strong>{' '}
                      kolon{' '}
                      <span aria-hidden="true">→</span> Filtre Sonrası:{' '}
                      <strong className="font-mono text-emerald-700">
                        {aiCoupon.stats.filteredCount.toLocaleString('tr-TR')}
                      </strong>{' '}
                      kolon (%{aiCoupon.stats.eliminatedPct} elendi)
                    </span>
                    {cols.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-amber-700">
                          {activePayout.label} (Halkoyu %{activePayout.avgPublicPct})
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="text-slate-600">
                          Ort. <strong className="font-mono">{poolMetrics.avgDraws}</strong> X/kolon
                        </span>
                      </>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {aiCoupon.stats.appliedFiltersSummary}
                  </div>
                </div>
              );
            })()}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <input
              type="text"
              value={aiCouponName}
              onChange={(e) => setAiCouponName(e.target.value)}
              placeholder="Kupon adı"
              aria-label="YZ kuponu kayıt adı"
              className="w-36 px-2.5 py-1.5 rounded-lg text-[11px] bg-slate-50 border border-slate-300 text-slate-900 placeholder-slate-400 focus:border-emerald-600 focus:outline-none"
            />
            <button
              type="button"
              onClick={onLoadAiToBulletin}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowRight className="w-3 h-3 text-emerald-600" />
              <span>Bültene Aktar</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const defaultLabel = activeVariant ? `YZ (${activeVariant.title})` : 'YZ Kuponu';
                onSaveAiCoupon(aiCouponName.trim() || defaultLabel);
                if (cols.length > 0) setAiCouponName('');
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <CheckCircle2 className="w-3 h-3" />
              <span>Oynananlara Kaydet</span>
            </button>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Copy className="w-3 h-3" />
              <span>Kopyala</span>
            </button>
          </div>
        </div>

        {(activeVariant?.comment || aiCoupon.comment) && (
          <div className="bg-emerald-50/70 border border-emerald-200/80 rounded-xl px-3.5 py-2.5 text-xs text-emerald-950 leading-relaxed">
            <span className="font-bold text-emerald-800 mr-1.5">Model Genel Görüşü:</span>
            <span>{activeVariant?.comment || aiCoupon.comment}</span>
          </div>
        )}

        {/* Live Interactive AI Filter Editor */}
        {Object.keys(aiCoupon.selections).length === 15 && (
          <div className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50/70">
            <div className="px-3.5 py-2.5 bg-slate-100/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setFilterEditorOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800 cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-600" />
                <span>Aktif Kupon Filtrelerini Elle Düzenle</span>
                <span className="text-[11px] font-normal text-slate-500">
                  ({filterEditorOpen ? 'Gizle' : 'Göster'})
                </span>
              </button>

              <div className="flex flex-wrap items-center gap-1">
                {SYSTEM_MODES.map((sm) => {
                  const active = activeSystemMode === sm.id;
                  return (
                    <button
                      key={sm.id}
                      type="button"
                      onClick={() => onUpdateAiFilters(activeFilters, sm.id)}
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold border transition-colors cursor-pointer ${
                        active
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-white text-slate-700 border-slate-300 hover:border-slate-400'
                      }`}
                    >
                      {sm.label}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={onResetAiFilters}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 cursor-pointer ml-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Sıfırla</span>
                </button>
              </div>
            </div>

            {filterEditorOpen && (
              <div className="p-3.5 space-y-2.5">
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs tabular-nums">
                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-slate-600">Toplam Sürpriz</div>
                    <div className="flex items-center gap-1">
                      <SmoothBoundInput
                        ariaLabel="YZ Minimum Sürpriz"
                        value={activeFilters.totalSurpMin}
                        min={0}
                        max={15}
                        onCommit={(val) =>
                          handleBoundPairChange('totalSurpMin', 'totalSurpMax', 'min', val)
                        }
                        className="w-full px-2 py-1 rounded border border-slate-300 bg-white font-mono font-bold text-slate-900 text-center"
                      />
                      <span className="text-slate-400">–</span>
                      <SmoothBoundInput
                        ariaLabel="YZ Maksimum Sürpriz"
                        value={activeFilters.totalSurpMax}
                        min={0}
                        max={15}
                        onCommit={(val) =>
                          handleBoundPairChange('totalSurpMin', 'totalSurpMax', 'max', val)
                        }
                        className="w-full px-2 py-1 rounded border border-slate-300 bg-white font-mono font-bold text-slate-900 text-center"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-slate-600">Beraberlik (X)</div>
                    <div className="flex items-center gap-1">
                      <SmoothBoundInput
                        ariaLabel="YZ Minimum Beraberlik"
                        value={activeFilters.drawMin}
                        min={0}
                        max={15}
                        onCommit={(val) => handleBoundPairChange('drawMin', 'drawMax', 'min', val)}
                        className="w-full px-2 py-1 rounded border border-slate-300 bg-white font-mono font-bold text-slate-900 text-center"
                      />
                      <span className="text-slate-400">–</span>
                      <SmoothBoundInput
                        ariaLabel="YZ Maksimum Beraberlik"
                        value={activeFilters.drawMax}
                        min={0}
                        max={15}
                        onCommit={(val) => handleBoundPairChange('drawMin', 'drawMax', 'max', val)}
                        className="w-full px-2 py-1 rounded border border-slate-300 bg-white font-mono font-bold text-slate-900 text-center"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-slate-600">Ters Sürpriz</div>
                    <div className="flex items-center gap-1">
                      <SmoothBoundInput
                        ariaLabel="YZ Minimum Ters Sürpriz"
                        value={activeFilters.upsetMin}
                        min={0}
                        max={15}
                        onCommit={(val) =>
                          handleBoundPairChange('upsetMin', 'upsetMax', 'min', val)
                        }
                        className="w-full px-2 py-1 rounded border border-slate-300 bg-white font-mono font-bold text-slate-900 text-center"
                      />
                      <span className="text-slate-400">–</span>
                      <SmoothBoundInput
                        ariaLabel="YZ Maksimum Ters Sürpriz"
                        value={activeFilters.upsetMax}
                        min={0}
                        max={15}
                        onCommit={(val) =>
                          handleBoundPairChange('upsetMin', 'upsetMax', 'max', val)
                        }
                        className="w-full px-2 py-1 rounded border border-slate-300 bg-white font-mono font-bold text-slate-900 text-center"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-slate-600">Ev Sahibi (1)</div>
                    <div className="flex items-center gap-1">
                      <SmoothBoundInput
                        ariaLabel="YZ Minimum Ev"
                        value={activeFilters.homeMin}
                        min={0}
                        max={15}
                        onCommit={(val) => handleBoundPairChange('homeMin', 'homeMax', 'min', val)}
                        className="w-full px-2 py-1 rounded border border-slate-300 bg-white font-mono font-bold text-slate-900 text-center"
                      />
                      <span className="text-slate-400">–</span>
                      <SmoothBoundInput
                        ariaLabel="YZ Maksimum Ev"
                        value={activeFilters.homeMax}
                        min={0}
                        max={15}
                        onCommit={(val) => handleBoundPairChange('homeMin', 'homeMax', 'max', val)}
                        className="w-full px-2 py-1 rounded border border-slate-300 bg-white font-mono font-bold text-slate-900 text-center"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-slate-600">Deplasman (2)</div>
                    <div className="flex items-center gap-1">
                      <SmoothBoundInput
                        ariaLabel="YZ Minimum Deplasman"
                        value={activeFilters.awayMin}
                        min={0}
                        max={15}
                        onCommit={(val) => handleBoundPairChange('awayMin', 'awayMax', 'min', val)}
                        className="w-full px-2 py-1 rounded border border-slate-300 bg-white font-mono font-bold text-slate-900 text-center"
                      />
                      <span className="text-slate-400">–</span>
                      <SmoothBoundInput
                        ariaLabel="YZ Maksimum Deplasman"
                        value={activeFilters.awayMax}
                        min={0}
                        max={15}
                        onCommit={(val) => handleBoundPairChange('awayMin', 'awayMax', 'max', val)}
                        className="w-full px-2 py-1 rounded border border-slate-300 bg-white font-mono font-bold text-slate-900 text-center"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-slate-600">
                      Ardışık Maks (1 / X / 2)
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      <SmoothBoundInput
                        ariaLabel="YZ Ardışık Maks 1"
                        value={activeFilters.maxSeq1}
                        min={1}
                        max={15}
                        onCommit={(val) => onUpdateAiFilters({ ...activeFilters, maxSeq1: val })}
                        className="w-full px-1 py-1 rounded border border-slate-300 bg-white font-mono font-bold text-center text-emerald-700"
                      />
                      <SmoothBoundInput
                        ariaLabel="YZ Ardışık Maks X"
                        value={activeFilters.maxSeqX}
                        min={1}
                        max={15}
                        onCommit={(val) => onUpdateAiFilters({ ...activeFilters, maxSeqX: val })}
                        className="w-full px-1 py-1 rounded border border-slate-300 bg-white font-mono font-bold text-center text-amber-700"
                      />
                      <SmoothBoundInput
                        ariaLabel="YZ Ardışık Maks 2"
                        value={activeFilters.maxSeq2}
                        min={1}
                        max={15}
                        onCommit={(val) => onUpdateAiFilters({ ...activeFilters, maxSeq2: val })}
                        className="w-full px-1 py-1 rounded border border-slate-300 bg-white font-mono font-bold text-center text-blue-700"
                      />
                    </div>
                  </div>
                </div>

                {cols.length > 0 && (
                  <div className="text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/80 tabular-nums">
                    <span>
                      Kalan Kolon Aralığı: Sürpriz{' '}
                      <strong className="font-mono text-slate-800">
                        {poolMetrics.minSurp}–{poolMetrics.maxSurp}
                      </strong>{' '}
                      · Beraberlik{' '}
                      <strong className="font-mono text-slate-800">
                        {poolMetrics.minDraw}–{poolMetrics.maxDraw}
                      </strong>
                    </span>
                    <span className="text-emerald-700 font-semibold">
                      Anlık Bedel: {(cols.length * (aiCoupon.unitPrice || unitPrice)).toLocaleString('tr-TR')} TL
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {cols.length > 0 ? (
          <>
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Maç</th>
                    <th className="px-3 py-2 font-semibold">Rol</th>
                    <th className="px-3 py-2 text-center font-mono text-emerald-700">1</th>
                    <th className="px-3 py-2 text-center font-mono text-amber-600">X</th>
                    <th className="px-3 py-2 text-center font-mono text-blue-600">2</th>
                    <th className="px-3 py-2 font-semibold">Karma Model Notu</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 tabular-nums">
                  {matches.map((m, i) => {
                    let c1 = 0;
                    let cX = 0;
                    let c2 = 0;
                    cols.forEach((c) => {
                      if (c[i] === '1') c1++;
                      else if (c[i] === 'X') cX++;
                      else c2++;
                    });
                    const picks = aiCoupon.selections[m.id] ?? [];
                    const role =
                      picks.length === 1
                        ? 'Banko'
                        : picks.length === 2
                          ? 'Çifte'
                          : 'Kapalı';
                    const roleCls =
                      role === 'Banko'
                        ? 'text-emerald-700'
                        : role === 'Çifte'
                          ? 'text-amber-700'
                          : 'text-blue-700';
                    const evalData = getBlendedWeights(m, ytChannels, geminiCoupon);

                    return (
                      <tr key={m.id} className="hover:bg-slate-50/80">
                        <td className="px-3 py-2 font-medium text-slate-900 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="font-mono text-slate-400">{m.id}.</span>
                            <TeamCrest name={m.home} size="xs" />
                            <span>{m.home}</span>
                            <span className="text-slate-400">–</span>
                            <TeamCrest name={m.away} size="xs" />
                            <span>{m.away}</span>
                          </span>
                        </td>
                        <td className={`px-3 py-2 font-semibold ${roleCls}`}>
                          {role} ({picks.join('/')})
                        </td>
                        <td className="px-3 py-2 text-center font-mono font-semibold text-emerald-700">
                          {c1 > 0 ? c1 : '–'}
                        </td>
                        <td className="px-3 py-2 text-center font-mono font-semibold text-amber-600">
                          {cX > 0 ? cX : '–'}
                        </td>
                        <td className="px-3 py-2 text-center font-mono font-semibold text-blue-600">
                          {c2 > 0 ? c2 : '–'}
                        </td>
                        <td className="px-3 py-2 text-slate-600 max-w-xs truncate">
                          {evalData.formLabel}
                          {evalData.activeCh > 0 ? ` · ${evalData.ytText}` : ''}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <details className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs">
              <summary className="cursor-pointer font-semibold text-slate-800 select-none">
                Ham {cols.length} Kolon Listesini Göster / Gizle
              </summary>
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-56 overflow-y-auto font-mono tabular-nums">
                {cols.map((c, i) => (
                  <div
                    key={i}
                    className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 flex items-center justify-between"
                  >
                    <span className="text-slate-400">#{i + 1}</span>
                    <span className="text-slate-900 font-bold tracking-wider">{c.join('-')}</span>
                  </div>
                ))}
              </div>
            </details>
          </>
        ) : (
          <div className="py-8 text-center text-xs text-slate-500">
            Mevcut filtrelere uyan kolon bulunamadı. Sınırları genişletin veya “Sıfırla” butonuna basın.
          </div>
        )}
      </div>

      {/* Cross Comparison Matrix */}
      <div className="bg-white border border-slate-200/90 shadow-xs rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              Çapraz Kupon &amp; YouTube Kesişim Analizi
            </h3>
            <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
              Senin &amp; YZ Kesişimi: <strong className="text-emerald-700">{overlapCount} / {matches.length} Maç</strong>
            </p>
          </div>

          <button
            type="button"
            onClick={onApplyYtConsensus}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Users className="w-3 h-3 text-emerald-600" />
            <span>YouTube Ortak Görüşünü Yükle</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-3 py-2 font-semibold">Maç</th>
                <th className="px-2.5 py-2 text-center font-semibold text-slate-800">Senin</th>
                <th className="px-2.5 py-2 text-center font-semibold text-emerald-700">YZ</th>
                {ytChannels.map((ch) => (
                  <th key={ch.id} className="px-2.5 py-2 text-center font-medium text-slate-600 whitespace-nowrap">
                    {ch.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 tabular-nums font-mono">
              {matches.map((m) => {
                const myArr = userSelections[m.id] ?? [];
                const aiArr = aiCoupon.selections[m.id] ?? [];
                return (
                  <tr key={m.id} className="hover:bg-slate-50/80">
                    <td className="px-3 py-2 font-sans font-medium text-slate-900 whitespace-nowrap">
                      {m.id}. {m.home} – {m.away}
                    </td>
                    <td className="px-2.5 py-2 text-center font-bold text-slate-900">
                      {myArr.length > 0 ? myArr.join('/') : '–'}
                    </td>
                    <td className="px-2.5 py-2 text-center font-bold text-emerald-700">
                      {aiArr.length > 0 ? aiArr.join('/') : '–'}
                    </td>
                    {ytChannels.map((ch) => {
                      const arr = findChannelPickForMatch(ch, m);
                      return (
                        <td key={ch.id} className="px-2.5 py-2 text-center text-slate-600">
                          {arr.length > 0 ? arr.join('/') : '–'}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
