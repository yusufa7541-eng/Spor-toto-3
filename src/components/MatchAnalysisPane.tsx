import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ExternalLink,
  Pencil,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  Users
} from 'lucide-react';
import { evaluateTrapRisk, getBlendedWeights } from '../engine/totoEngine';
import { FormResult, GeminiCouponData, MatchItem, YouTubeChannel } from '../types/toto';
import { TeamCrest } from './TeamCrest';

interface MatchAnalysisPaneProps {
  match: MatchItem;
  ytChannels: YouTubeChannel[];
  geminiCoupon?: GeminiCouponData | null;
  userNote: string;
  onUpdateNote: (matchId: number, note: string) => void;
  onUpdateSquadInfo?: (
    matchId: number,
    patch: { missingHome: string; missingAway: string; lineupHome: string; lineupAway: string }
  ) => void;
  onRefreshMatchIntel?: (match: MatchItem, forceGemini?: boolean) => void;
  isRefreshingIntel?: boolean;
  compact?: boolean;
  isAdmin?: boolean;
}

function FormSquare({ result, title }: { result: FormResult; title?: string }) {
  const styles =
    result === 'G'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : result === 'B'
        ? 'bg-amber-50 text-amber-700 border-amber-200'
        : 'bg-rose-50 text-rose-700 border-rose-200';
  return (
    <span
      title={title}
      className={`w-5 h-5 rounded border text-[10px] font-mono font-bold flex items-center justify-center ${styles}`}
    >
      {result}
    </span>
  );
}

const GENERIC_PLACEHOLDERS = [
  'maç haftası çarşamba/perşembe günü google aramasıyla doldurulur',
  'yeni hafta bülteni',
  'güncel maç önü kadrosu kontrol edilmeli',
  'maç önü eksikler takip edilmeli',
  'kadro durumu maç günü netleşecek',
  'resmi eksik listesi bekleniyor',
  'sakat/cezalı durumu kontrol edilmeli',
  'sakat/cezalı kontrolü',
  'kadro güncellemeleri izleniyor',
  'maç önü güncellemeler',
  'maç önü eksikler',
  'kadro kontrolü önerilir',
  'kadro durumu maç önü güncellenir'
];

function isGenericPlaceholder(txt?: string): boolean {
  if (!txt || !txt.trim()) return true;
  const low = txt.trim().toLowerCase();
  return GENERIC_PLACEHOLDERS.some((p) => low.includes(p));
}

function isNoisyOrPublicVoteNote(txt?: string): boolean {
  if (!txt || !txt.trim()) return true;
  if (isGenericPlaceholder(txt)) return true;
  const low = txt.trim().toLowerCase();
  if (
    low.includes('halkoyu') ||
    low.includes('halk oylama') ||
    low.includes('oynanma oran') ||
    low.includes('oy aldı') ||
    /%\s*\d+\s+(ile\s+favori|ile\s+önde|oynanma|halk)/i.test(low)
  ) {
    return true;
  }
  if (
    low.includes(' - ') &&
    (low.includes('haberi') ||
      low.includes('son dakika') ||
      low.includes('canlı izle') ||
      low.includes('saat kaçta') ||
      low.includes('hangi kanalda') ||
      low.includes('maçı ne zaman') ||
      low.includes(' | '))
  ) {
    return true;
  }
  return false;
}

function normTeamToken(name: string): string {
  return (name || '')
    .toLowerCase()
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[^a-z0-9]/g, '');
}

function findGeminiAnalysisForMatch(
  match: MatchItem,
  geminiCoupon?: GeminiCouponData | null
): { notes: string[]; fromGemini: boolean } {
  if (!geminiCoupon?.matches?.length) {
    return { notes: [], fromGemini: false };
  }
  const hNorm = normTeamToken(match.home);
  const aNorm = normTeamToken(match.away);
  let found = geminiCoupon.matches.find((gm) => {
    const gh = normTeamToken(gm.home);
    const ga = normTeamToken(gm.away);
    return (
      (gh && hNorm && (gh.includes(hNorm) || hNorm.includes(gh))) &&
      (ga && aNorm && (ga.includes(aNorm) || aNorm.includes(ga)))
    );
  });
  if (!found) {
    found = geminiCoupon.matches.find((gm) => gm.id === match.id);
  }
  if (!found) {
    return { notes: [], fromGemini: false };
  }
  const rawList =
    found.analysis && found.analysis.length > 0
      ? found.analysis
      : found.reason
        ? [found.reason]
        : [];
  const cleaned = rawList.filter((item) => !isNoisyOrPublicVoteNote(item));
  return {
    notes: cleaned.length > 0 ? cleaned : rawList.filter((x) => x.trim().length > 0),
    fromGemini: true
  };
}

export const MatchAnalysisPane: React.FC<MatchAnalysisPaneProps> = ({
  match,
  ytChannels,
  geminiCoupon = null,
  userNote,
  onUpdateNote,
  onUpdateSquadInfo,
  onRefreshMatchIntel,
  isRefreshingIntel = false,
  compact = false,
  isAdmin = false
}) => {
  const evalData = getBlendedWeights(match, ytChannels, geminiCoupon);
  const trapRisk = evaluateTrapRisk(match, evalData);
  const sofaQuery = encodeURIComponent(`${match.home} ${match.away}`);
  const cleanMissingHome = isGenericPlaceholder(match.missing?.home) ? '' : (match.missing?.home ?? '');
  const cleanMissingAway = isGenericPlaceholder(match.missing?.away) ? '' : (match.missing?.away ?? '');
  const cleanLineupHome = match.lineups?.home?.trim() ?? '';
  const cleanLineupAway = match.lineups?.away?.trim() ?? '';
  const hasAnySquadInfo = Boolean(cleanMissingHome || cleanMissingAway || cleanLineupHome || cleanLineupAway);

  const [isEditingSquad, setIsEditingSquad] = useState(false);
  const [missingHomeDraft, setMissingHomeDraft] = useState(cleanMissingHome);
  const [missingAwayDraft, setMissingAwayDraft] = useState(cleanMissingAway);
  const [lineupHomeDraft, setLineupHomeDraft] = useState(cleanLineupHome);
  const [lineupAwayDraft, setLineupAwayDraft] = useState(cleanLineupAway);

  useEffect(() => {
    setMissingHomeDraft(isGenericPlaceholder(match.missing?.home) ? '' : (match.missing?.home ?? ''));
    setMissingAwayDraft(isGenericPlaceholder(match.missing?.away) ? '' : (match.missing?.away ?? ''));
    setLineupHomeDraft(match.lineups?.home?.trim() ?? '');
    setLineupAwayDraft(match.lineups?.away?.trim() ?? '');
  }, [match.id, match.missing?.home, match.missing?.away, match.lineups?.home, match.lineups?.away]);

  const handleSaveSquad = () => {
    onUpdateSquadInfo?.(match.id, {
      missingHome: missingHomeDraft.trim(),
      missingAway: missingAwayDraft.trim(),
      lineupHome: lineupHomeDraft.trim(),
      lineupAway: lineupAwayDraft.trim()
    });
    setIsEditingSquad(false);
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="space-y-3 pb-3 border-b border-slate-200">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="font-mono font-bold text-emerald-700">#{match.id}</span>
            <span aria-hidden="true">·</span>
            <span>{match.league === 'TR' ? 'Süper Lig' : 'Avrupa Kupaları'}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{match.date}</span>
          </div>

          <a
            href={`https://www.sofascore.com/tr/arama?q=${sofaQuery}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
          >
            <span>Sofascore</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>

        <div className="flex items-center gap-2.5">
          <TeamCrest name={match.home} size={compact ? 'md' : 'lg'} />
          <div className="min-w-0 flex-1">
            <h3 className="text-sm sm:text-base font-bold text-slate-900 leading-snug break-words">
              {match.home} – {match.away}
            </h3>
            {(match.standings.home || match.standings.away) && (
              <p className="text-xs text-slate-500 truncate mt-0.5">
                {match.standings.home || 'Ev sahibi'} · {match.standings.away || 'Deplasman'}
              </p>
            )}
          </div>
          <TeamCrest name={match.away} size={compact ? 'md' : 'lg'} />
        </div>
      </div>

      {/* Probability Comparison Bar: Public % vs Blended Model */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-800 flex items-center gap-1.5">
            <TrendingUp className="w-3.5 h-3.5 text-emerald-600" />
            Halkoyu vs. Model Ağırlığı
          </span>
          <span className="text-[11px] text-slate-500 tabular-nums">
            {geminiCoupon ? 'Gemini + ' : ''}
            {evalData.activeCh > 0 ? `${evalData.activeCh} YouTube kanalı dahil` : 'Halkoyu + Form + Sakatlık'}
          </span>
        </div>

        {/* Public % bar */}
        <div className="space-y-1">
          <div className="flex justify-between text-[11px] text-slate-600 tabular-nums">
            <span>Halkoyu</span>
            <span className="font-mono">
              1: %{match.pct['1']} · X: %{match.pct.X} · 2: %{match.pct['2']}
            </span>
          </div>
          <div className="h-2 rounded-full overflow-hidden flex bg-slate-200">
            <div style={{ width: `${match.pct['1']}%` }} className="bg-emerald-600" />
            <div style={{ width: `${match.pct.X}%` }} className="bg-amber-500" />
            <div style={{ width: `${match.pct['2']}%` }} className="bg-blue-600" />
          </div>
        </div>

        {/* Blended model % bar */}
        <div className="space-y-1">
          <div className="flex justify-between text-[11px] text-slate-700 tabular-nums">
            <span>Karma Model (%40 Gemini · %20 Halk · %20 YT · %15 Form · %5 Sakatlık)</span>
            <span className="font-mono font-semibold text-emerald-700">
              1: %{evalData.weights['1']} · X: %{evalData.weights.X} · 2: %{evalData.weights['2']}
            </span>
          </div>
          <div className="h-2 rounded-full overflow-hidden flex bg-slate-200">
            <div style={{ width: `${evalData.weights['1']}%` }} className="bg-emerald-500" />
            <div style={{ width: `${evalData.weights.X}%` }} className="bg-amber-400" />
            <div style={{ width: `${evalData.weights['2']}%` }} className="bg-blue-500" />
          </div>
        </div>

        {trapRisk.isTrap && (
          <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>{trapRisk.reason}</span>
          </p>
        )}

        {evalData.valuePick && (
          <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
            Değer Sinyali: Karma model <strong>{evalData.valuePick}</strong> seçeneğini halkoyuna göre daha güçlü görüyor.
          </p>
        )}
      </div>

      {/* Form, Missing Players & Probable Lineups */}
      <div className="space-y-2.5 pt-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-slate-800 flex flex-wrap items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>Kadro, Muhtemel 11 &amp; Sakat / Cezalılar</span>
            {match.intelUpdatedAt && (
              <span className="text-[11px] font-medium text-emerald-700 tabular-nums">
                · {new Date(match.intelUpdatedAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })} güncel
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {isAdmin && onRefreshMatchIntel && (
              <>
                <button
                  type="button"
                  onClick={() => onRefreshMatchIntel(match, false)}
                  disabled={isRefreshingIntel}
                  title="Çoklu kaynaktan kadro ve eksikleri yenile"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 border border-slate-200 transition-colors cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${isRefreshingIntel ? 'animate-spin text-emerald-600' : ''}`} />
                  <span>{isRefreshingIntel ? 'Taranıyor' : 'Yenile'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onRefreshMatchIntel(match, true)}
                  disabled={isRefreshingIntel}
                  title="Gemini ile bu maçın sakatlık, kadro ve maç yorumunu güncelle"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 text-emerald-800 border border-emerald-200 transition-colors cursor-pointer"
                >
                  <Sparkles className="w-3 h-3 text-emerald-600" />
                  <span>Gemini Tara</span>
                </button>
              </>
            )}
            {onUpdateSquadInfo && (
              <button
                type="button"
                onClick={() => (isEditingSquad ? handleSaveSquad() : setIsEditingSquad(true))}
                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 transition-colors cursor-pointer"
              >
                {isEditingSquad ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-600" />
                    <span>Kaydet</span>
                  </>
                ) : (
                  <>
                    <Pencil className="w-3 h-3" />
                    <span>Düzenle</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900 truncate">{match.home}</span>
              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                {evalData.homeScore}/100
              </span>
            </div>
            <div className="flex items-center gap-1">
              {(match.form?.home?.length ? match.form.home : (['G', 'B', 'G', 'M', 'B'] as FormResult[])).map(
                (r, i) => (
                  <FormSquare key={i} result={r} title={match.last5?.home?.[i]?.text} />
                )
              )}
            </div>
            {isEditingSquad ? (
              <div className="space-y-1.5 pt-1">
                <input
                  type="text"
                  value={missingHomeDraft}
                  onChange={(e) => setMissingHomeDraft(e.target.value)}
                  placeholder="Sakat / cezalılar..."
                  aria-label={`${match.home} sakat ve cezalılar`}
                  className="w-full text-[11px] bg-white border border-slate-300 rounded px-2 py-1 text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
                <input
                  type="text"
                  value={lineupHomeDraft}
                  onChange={(e) => setLineupHomeDraft(e.target.value)}
                  placeholder="Muhtemel 11 / kadro notu..."
                  aria-label={`${match.home} muhtemel kadro`}
                  className="w-full text-[11px] bg-white border border-slate-300 rounded px-2 py-1 text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </div>
            ) : (
              <div className="space-y-1.5 pt-1">
                {cleanMissingHome && (
                  <p className="text-[11px] text-slate-700 leading-relaxed flex items-start gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      <strong className="text-amber-800">Eksik:</strong> {cleanMissingHome}
                    </span>
                  </p>
                )}
                {cleanLineupHome && (
                  <p className="text-[11px] text-slate-700 leading-relaxed">
                    <strong className="text-emerald-700">Kadro:</strong> {cleanLineupHome}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900 truncate">{match.away}</span>
              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                {evalData.awayScore}/100
              </span>
            </div>
            <div className="flex items-center gap-1">
              {(match.form?.away?.length ? match.form.away : (['B', 'M', 'G', 'B', 'G'] as FormResult[])).map(
                (r, i) => (
                  <FormSquare key={i} result={r} title={match.last5?.away?.[i]?.text} />
                )
              )}
            </div>
            {isEditingSquad ? (
              <div className="space-y-1.5 pt-1">
                <input
                  type="text"
                  value={missingAwayDraft}
                  onChange={(e) => setMissingAwayDraft(e.target.value)}
                  placeholder="Sakat / cezalılar..."
                  aria-label={`${match.away} sakat ve cezalılar`}
                  className="w-full text-[11px] bg-white border border-slate-300 rounded px-2 py-1 text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
                <input
                  type="text"
                  value={lineupAwayDraft}
                  onChange={(e) => setLineupAwayDraft(e.target.value)}
                  placeholder="Muhtemel 11 / kadro notu..."
                  aria-label={`${match.away} muhtemel kadro`}
                  className="w-full text-[11px] bg-white border border-slate-300 rounded px-2 py-1 text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </div>
            ) : (
              <div className="space-y-1.5 pt-1">
                {cleanMissingAway && (
                  <p className="text-[11px] text-slate-700 leading-relaxed flex items-start gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      <strong className="text-amber-800">Eksik:</strong> {cleanMissingAway}
                    </span>
                  </p>
                )}
                {cleanLineupAway && (
                  <p className="text-[11px] text-slate-700 leading-relaxed">
                    <strong className="text-emerald-700">Kadro:</strong> {cleanLineupAway}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        {!isEditingSquad && !hasAnySquadInfo && (
          <p className="text-[11px] text-slate-500">
            Kadro ve sakatlık verileri yetkili “Verileri Güncelle” işlemiyle yüklenir; dilerseniz “Düzenle” ile elle girebilirsiniz.
          </p>
        )}
      </div>

      {/* Gemini Match Analysis & Tactical Highlights (no news headlines or public-vote repetition) */}
      {(() => {
        const geminiRes = findGeminiAnalysisForMatch(match, geminiCoupon);
        const fallbackRaw =
          match.highlights && match.highlights.length > 0 ? match.highlights : [match.note];
        const fallbackClean = fallbackRaw.filter((h): h is string => !isNoisyOrPublicVoteNote(h));
        const cleanNotes = geminiRes.notes.length > 0 ? geminiRes.notes : fallbackClean;
        const isGemini = geminiRes.fromGemini && geminiRes.notes.length > 0;

        if (cleanNotes.length === 0 && !evalData.ytText) return null;
        return (
          <div className="space-y-2 pt-2 border-t border-slate-200">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">
                {isGemini ? 'Gemini Maç Analizi' : 'Maç Analizi & Öne Çıkanlar'}
              </span>
              {isGemini && (
                <span className="text-[10px] font-semibold text-emerald-700">
                  Gemini Kuponu ile güncel
                </span>
              )}
            </div>
            {cleanNotes.length > 0 ? (
              <ul className="space-y-1.5 text-xs text-slate-700 leading-relaxed">
                {cleanNotes.map((h, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="font-mono text-[11px] font-semibold text-emerald-700 mt-0.5">
                      0{idx + 1}.
                    </span>
                    <span>{h}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[11px] text-slate-500">
                Gemini Kuponu oluşturulduğunda bu maçın güncel Gemini analizi otomatik eklenir.
              </p>
            )}
            {evalData.ytText && (
              <p className="text-xs text-slate-500 pt-1">
                YouTube Görüşleri: <span className="text-slate-800 font-medium">{evalData.ytText}</span>
              </p>
            )}
          </div>
        );
      })()}

      {/* User Personal Note */}
      <div className="pt-2 border-t border-slate-200">
        <label htmlFor={`note-${match.id}`} className="block text-[11px] font-medium text-slate-600 mb-1.5">
          Kişisel Maç Notu
        </label>
        <input
          id={`note-${match.id}`}
          type="text"
          value={userNote}
          onChange={(e) => onUpdateNote(match.id, e.target.value)}
          placeholder="Bu maç için kendi notunuzu yazın..."
          className="w-full text-xs bg-slate-50 border border-slate-200 focus:bg-white focus:border-emerald-600 focus:outline-none rounded-lg px-3 py-2 text-slate-900 placeholder-slate-400 transition-colors"
        />
      </div>
    </div>
  );
};
