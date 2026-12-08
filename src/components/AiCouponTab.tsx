import React, { useState } from 'react';
import { ArrowRight, CheckCircle2, Copy, Cpu, Users } from 'lucide-react';
import { evaluateColumnsPayout, getBlendedWeights } from '../engine/totoEngine';
import {
  AiCouponData,
  AiFilterProfile,
  GeminiCouponData,
  MatchItem,
  PickOption,
  YouTubeChannel
} from '../types/toto';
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
  onLoadAiToBulletin: () => void;
  onSaveAiCoupon: (customName: string) => void;
  onApplyYtConsensus: () => void;
  onShowToast: (msg: string) => void;
}

const FILTER_PROFILES: AiFilterProfile[] = ['wide', 'medium', 'focused'];
const GUARANTEE_PROFILES: AiFilterProfile[] = ['g14', 'g13', 'g12'];

export const AiCouponTab: React.FC<AiCouponTabProps> = ({
  matches,
  ytChannels,
  geminiCoupon = null,
  userSelections,
  aiCoupon,
  unitPrice,
  onGenerateAi,
  onSelectProfile,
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

  const commitRange = (rawMin = minInput, rawMax = maxInput) => {
    const parsedMin = parseInt(rawMin, 10);
    const parsedMax = parseInt(rawMax, 10);
    const nextMin = Math.max(unitPrice || 10, Number.isFinite(parsedMin) && parsedMin > 0 ? parsedMin : minTL);
    const nextMax = Math.max(nextMin, Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : maxTL);
    setMinTL(nextMin);
    setMaxTL(nextMax);
    setMinInput(String(nextMin));
    setMaxInput(String(nextMax));
    return { nextMin, nextMax };
  };

  const activeProfile: AiFilterProfile = aiCoupon.activeProfile || 'wide';
  const activeVariant = aiCoupon.variants?.[activeProfile];
  const cols = aiCoupon.columns;

  const handleCopy = () => {
    if (cols.length === 0) {
      onShowToast('Önce bütçeye uygun YZ kuponu oluşturun.');
      return;
    }
    const text = cols.map((c, i) => `${i + 1}: ${c.join('-')}`).join('\n');
    navigator.clipboard?.writeText(text).then(() => {
      onShowToast(`${cols.length} adet YZ kolonu panoya kopyalandı.`);
    });
  };

  const overlapCount = matches.filter((m) => {
    const my = userSelections[m.id] ?? [];
    const ai = aiCoupon.selections[m.id] ?? [];
    return my.length > 0 && my.some((o) => ai.includes(o));
  }).length;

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
        onClick={() => onSelectProfile(profileKey)}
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
            {payout.label.split('·')[0].trim()}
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
            src="/src/assets/images/card_tactics_board_1796651451435.jpg"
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
              Model ağırlığı: <strong className="text-emerald-300">%40 Gemini</strong> · <strong className="text-white">%20 Halkoyu</strong> · <strong className="text-white">%20 YouTube</strong> · <strong className="text-white">%15 5 Maç Form</strong> · <strong className="text-white">%5 Sakatlık</strong>
              {!geminiCoupon && (
                <span className="text-amber-300"> (Gemini kuponu üretildiğinde otomatik devreye girer)</span>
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
              onChange={(e) => setStrategy(e.target.value as 'balanced' | 'safe' | 'contrarian')}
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
            <div className="grid grid-cols-3 gap-2">
              {FILTER_PROFILES.map((k) => renderVariantButton(k))}
            </div>
          </div>

          <div className="bg-white border border-slate-200/90 rounded-2xl p-3 space-y-2 shadow-2xs">
            <div className="text-[11px] font-bold text-slate-700 px-0.5">
              Garantili Sistem Kuponları (Ayrı Üretim)
            </div>
            <div className="grid grid-cols-3 gap-2">
              {GUARANTEE_PROFILES.map((k) => renderVariantButton(k))}
            </div>
          </div>
        </div>
      )}

      {/* Generated AI Coupon Breakdown */}
      <div className="bg-white border border-slate-200/90 shadow-xs rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
          <div className="space-y-1">
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              {activeVariant ? `${activeVariant.title} — Maç Dağılımı` : 'Önerilen YZ Kuponu & Maç Dağılımı'}
            </h3>
            <p className="text-xs text-slate-600 tabular-nums">
              {cols.length > 0
                ? `${cols.length} kolon · ${(cols.length * (aiCoupon.unitPrice || unitPrice)).toLocaleString('tr-TR')} TL · Kolon başına ${aiCoupon.unitPrice || unitPrice} TL`
                : 'Henüz YZ kuponu üretilmedi.'}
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
            Yukarıdan bütçe aralığı seçip “Kuponları Oluştur” butonuna basın.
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
                      const arr = ch.picks[m.id] ?? [];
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
