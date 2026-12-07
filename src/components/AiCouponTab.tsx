import React, { useState } from 'react';
import { ArrowRight, CheckCircle2, Copy, Cpu, Users } from 'lucide-react';
import { evaluateColumnsPayout, getBlendedWeights } from '../engine/totoEngine';
import {
  AiCouponData,
  AiFilterProfile,
  MatchItem,
  PickOption,
  YouTubeChannel
} from '../types/toto';
import { TeamCrest } from './TeamCrest';

interface AiCouponTabProps {
  matches: MatchItem[];
  ytChannels: YouTubeChannel[];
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

const PROFILE_ORDER: AiFilterProfile[] = ['wide', 'medium', 'focused'];

export const AiCouponTab: React.FC<AiCouponTabProps> = ({
  matches,
  ytChannels,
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
  const [strategy, setStrategy] = useState<'balanced' | 'safe' | 'contrarian'>(
    aiCoupon.strategy || 'balanced'
  );
  const [aiCouponName, setAiCouponName] = useState('');
  const [bannerImgError, setBannerImgError] = useState(false);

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

  return (
    <div className="space-y-6">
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
        <div className="relative bg-gradient-to-r from-emerald-950/90 via-slate-900/80 to-emerald-900/60 p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1 max-w-xl">
            <div className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5" />
              <span>Akıllı Bütçe &amp; Olasılık Optimizasyonu</span>
            </div>
            <h2 className="text-lg font-bold text-white">
              Bütçe Hedefli 3 Farklı Yapay Zeka Kuponu
            </h2>
            <p className="text-xs text-slate-200 leading-relaxed">
              Halkoyu yüzdeleri, son 5 maç form puanları, sakatlık cezaları ve YouTube ortak görüşlerini birleştirerek geniş filtreli, ortalama ve az filtreli 3 ayrı kupon alternatifi üretir.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 bg-white/95 backdrop-blur-sm border border-white/60 rounded-xl p-3 shadow-sm">
            <div className="flex items-center gap-1.5">
              <label htmlFor="ai-min-tl" className="text-xs font-medium text-slate-600">
                Min TL:
              </label>
              <input
                id="ai-min-tl"
                type="number"
                min={10}
                step={10}
                value={minTL}
                onChange={(e) => setMinTL(Math.max(10, Number(e.target.value) || 100))}
                className="w-20 px-2 py-1.5 text-xs font-mono font-bold rounded-lg bg-slate-50 border border-slate-300 text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1.5">
              <label htmlFor="ai-max-tl" className="text-xs font-medium text-slate-600">
                Max TL:
              </label>
              <input
                id="ai-max-tl"
                type="number"
                min={20}
                step={10}
                value={maxTL}
                onChange={(e) => setMaxTL(Math.max(minTL, Number(e.target.value) || 400))}
                className="w-20 px-2 py-1.5 text-xs font-mono font-bold rounded-lg bg-slate-50 border border-slate-300 text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            <select
              aria-label="Kupon Stratejisi"
              value={strategy}
              onChange={(e) => setStrategy(e.target.value as 'balanced' | 'safe' | 'contrarian')}
              className="px-2.5 py-1.5 text-xs font-medium rounded-lg bg-slate-50 border border-slate-300 text-slate-900 focus:border-emerald-600 focus:outline-none"
            >
              <option value="balanced">Dengeli Dağılım</option>
              <option value="safe">Favori Odaklı</option>
              <option value="contrarian">Sürpriz Avcısı</option>
            </select>

            <button
              type="button"
              onClick={() => onGenerateAi(minTL, maxTL, strategy, activeProfile)}
              className="px-4 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
            >
              3 Kuponu Oluştur / Yenile
            </button>
          </div>
        </div>
      </div>

      {/* 3 AI Coupon Options Selector */}
      {aiCoupon.variants && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {PROFILE_ORDER.map((profileKey) => {
            const v = aiCoupon.variants?.[profileKey];
            if (!v) return null;
            const isActive = activeProfile === profileKey;
            const costTl = v.columns.length * (aiCoupon.unitPrice || unitPrice);
            const payout = evaluateColumnsPayout(matches, v.columns);
            return (
              <button
                key={profileKey}
                type="button"
                onClick={() => onSelectProfile(profileKey)}
                className={`text-left rounded-2xl p-4 border transition-all cursor-pointer space-y-2.5 ${
                  isActive
                    ? 'bg-emerald-50 border-emerald-500 shadow-sm ring-1 ring-emerald-500/30'
                    : 'bg-white border-slate-200 hover:border-slate-300 shadow-xs'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div
                      className={`text-xs font-bold ${
                        isActive ? 'text-emerald-800' : 'text-slate-900'
                      }`}
                    >
                      {v.title}
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                      {v.subtitle}
                    </p>
                  </div>
                  {isActive && (
                    <span className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold shrink-0">
                      Seçili
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80 text-[11px] tabular-nums">
                  <span className="font-mono font-semibold text-slate-800">
                    {v.stats.kapaliCount}K · {v.stats.cifteCount}Ç · {v.stats.bankoCount}B
                  </span>
                  <span className="font-mono font-bold text-emerald-700">
                    {v.columns.length} kolon · {costTl.toLocaleString('tr-TR')} TL
                  </span>
                </div>

                <div className="text-[10px] text-slate-600 flex flex-wrap items-center justify-between gap-1 tabular-nums">
                  <span className="font-semibold text-amber-700">{payout.label}</span>
                  <span>Halkoyu %{payout.avgPublicPct}</span>
                </div>

                <div className="text-[10px] text-slate-500 tabular-nums">
                  Havuz: {v.stats.rawCount.toLocaleString('tr-TR')} →{' '}
                  {v.stats.filteredCount.toLocaleString('tr-TR')} (%{v.stats.eliminatedPct} elendi)
                </div>
              </button>
            );
          })}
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

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={aiCouponName}
              onChange={(e) => setAiCouponName(e.target.value)}
              placeholder="Kupon adı (ör. YZ Kuponum)"
              aria-label="YZ kuponu kayıt adı"
              className="w-44 px-3 py-2 rounded-lg text-xs bg-slate-50 border border-slate-300 text-slate-900 placeholder-slate-400 focus:border-emerald-600 focus:outline-none"
            />
            <button
              type="button"
              onClick={onLoadAiToBulletin}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowRight className="w-3.5 h-3.5 text-emerald-600" />
              <span>Bültene Aktar</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const defaultLabel = activeVariant ? `YZ (${activeVariant.title.split('·')[0].trim()})` : 'YZ Kuponu';
                onSaveAiCoupon(aiCouponName.trim() || defaultLabel);
                if (cols.length > 0) setAiCouponName('');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Oynananlara Kaydet</span>
            </button>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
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
                    <th className="px-3 py-2.5 font-semibold">Maç</th>
                    <th className="px-3 py-2.5 font-semibold">Rol</th>
                    <th className="px-3 py-2.5 text-center font-mono text-emerald-700">1</th>
                    <th className="px-3 py-2.5 text-center font-mono text-amber-600">X</th>
                    <th className="px-3 py-2.5 text-center font-mono text-blue-600">2</th>
                    <th className="px-3 py-2.5 font-semibold">Karma Model Notu</th>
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
                    const evalData = getBlendedWeights(m, ytChannels);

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
            Yukarıdan bütçe aralığı seçip “3 Kuponu Oluştur / Yenile” butonuna basın.
          </div>
        )}
      </div>

      {/* Cross Comparison Matrix */}
      <div className="bg-white border border-slate-200/90 shadow-xs rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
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
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Users className="w-3.5 h-3.5 text-emerald-600" />
            <span>YouTube Ortak Görüşünü Bültene Yükle</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Maç</th>
                <th className="px-2.5 py-2.5 text-center font-semibold text-slate-800">Senin</th>
                <th className="px-2.5 py-2.5 text-center font-semibold text-emerald-700">YZ</th>
                {ytChannels.map((ch) => (
                  <th key={ch.id} className="px-2.5 py-2.5 text-center font-medium text-slate-600 whitespace-nowrap">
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
