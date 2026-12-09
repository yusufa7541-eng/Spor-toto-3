import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Layers,
  RefreshCw,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
  Zap
} from 'lucide-react';
import {
  evaluateTrapRisk,
  getBlendedWeights,
  getFavoriteOutcome,
  getMatchRiskTags,
  isSurprisePick,
  PICK_OPTIONS
} from '../engine/totoEngine';
import {
  BulletinMode,
  FilterConfig,
  FilterPreset,
  GeminiCouponData,
  GenerationResult,
  LiveMatchStatus,
  MatchItem,
  PickOption,
  PlayedCoupon,
  SystemMode,
  YouTubeChannel
} from '../types/toto';
import { copyToClipboard } from '../utils/clipboard';
import { MatchAnalysisPane } from './MatchAnalysisPane';
import { TeamCrest } from './TeamCrest';

interface BulletinTabProps {
  weekNo: number;
  matches: MatchItem[];
  selections: Record<number, PickOption[]>;
  expandedMatchIds: Set<number>;
  onToggleExpandMatch: (id: number) => void;
  onClearExpandedMatches: () => void;
  onTogglePick: (matchId: number, opt: PickOption) => void;
  onSetAllFavorites: () => void;
  onSetSmartValuePicks: () => void;
  onClearSelections: () => void;
  bulletinMode: BulletinMode;
  onChangeBulletinMode: (mode: BulletinMode) => void;
  matchResults: Record<number, PickOption | null>;
  matchScores: Record<number, string>;
  onSetMatchResult: (matchId: number, res: PickOption | null) => void;
  onSetMatchScore: (matchId: number, score: string) => void;
  onClearMatchResults: () => void;
  customBanko: Record<number, PickOption>;
  onToggleCustomBanko: (matchId: number, opt: PickOption) => void;
  userNotes: Record<number, string>;
  onUpdateNote: (matchId: number, note: string) => void;
  unitPrice: number;
  playedColumnCount?: number;
  playedCoupons?: PlayedCoupon[];
  liveStatuses?: Record<number, LiveMatchStatus>;
  liveWeekNo?: number;
  liveMatches?: MatchItem[];
  liveAllFinishedAtISO?: string | null;
  pendingNewWeekNo?: number | null;
  onForceSwitchLiveBulletin?: () => void;
  filters: FilterConfig;
  onChangeFilters: (next: FilterConfig) => void;
  onResetFilters: () => void;
  systemMode: SystemMode;
  onChangeSystemMode: (mode: SystemMode) => void;
  customGroupIds: Set<number>;
  onToggleCustomGroup: (matchId: number) => void;
  customPresets: FilterPreset[];
  onApplyPreset: (preset: FilterPreset) => void;
  onSavePreset: () => void;
  onDeletePreset: (id: string) => void;
  generation: GenerationResult;
  onRunGenerate: () => void;
  onSaveCoupon: (sourceName: string, cols: PickOption[][], isPlayed: boolean) => void;
  onOpenPacker: () => void;
  ytChannels: YouTubeChannel[];
  geminiCoupon?: GeminiCouponData | null;
  onUpdateSquadInfo: (
    matchId: number,
    patch: { missingHome: string; missingAway: string; lineupHome: string; lineupAway: string }
  ) => void;
  onRefreshMatchIntel: (match: MatchItem, forceGemini?: boolean) => void;
  refreshingMatchId: number | null;
  onSyncApiFootball: () => void;
  isSyncingApiFootball: boolean;
  isAdmin?: boolean;
  onShowToast: (msg: string) => void;
}

const BUILTIN_PRESETS: FilterPreset[] = [
  {
    id: 'low',
    name: 'Düşük Risk (1–3 Sürpriz)',
    totalSurpMin: 1,
    totalSurpMax: 3,
    drawMin: 0,
    drawMax: 2,
    upsetMin: 0,
    upsetMax: 1
  },
  {
    id: 'std',
    name: 'Dengeli (2–6 Sürpriz)',
    totalSurpMin: 2,
    totalSurpMax: 6,
    drawMin: 1,
    drawMax: 4,
    upsetMin: 0,
    upsetMax: 3
  },
  {
    id: 'high',
    name: 'Sürpriz Avcısı (4–8 Sürpriz)',
    totalSurpMin: 4,
    totalSurpMax: 8,
    drawMin: 2,
    drawMax: 5,
    upsetMin: 1,
    upsetMax: 4
  }
];

const SYSTEM_MODES: { id: SystemMode; label: string; desc: string }[] = [
  {
    id: 'exact',
    label: 'Tam Filtre',
    desc: 'Filtrelere uyan tüm kolonları olasılık sırasına göre listeler.'
  },
  {
    id: 'g14',
    label: '14 Garantili',
    desc: 'Filtrelenmiş havuz içinden her kolona en fazla 1 farkla 14 garantili indirgeme yapar.'
  },
  {
    id: 'g13',
    label: '13 Garantili',
    desc: 'Filtrelenmiş havuz içinde en az 13 bilen kolon garantisiyle maliyeti düşürür.'
  },
  {
    id: 'g12',
    label: '12 Garantili',
    desc: 'Geniş kapsamlı oyunlarda en az 12 bilen kolon garantisiyle minimum kolon üretir.'
  }
];

const TR_MONTH_SHORT = [
  'Oca',
  'Şub',
  'Mar',
  'Nis',
  'May',
  'Haz',
  'Tem',
  'Ağu',
  'Eyl',
  'Eki',
  'Kas',
  'Ara'
];

function formatNesineDateParts(dateStr: string): { dayLabel: string; timeLabel: string } {
  const s = (dateStr || '').trim();
  const ddMmTime = s.match(/^(\d{1,2})\.(\d{1,2})\s+(\d{1,2}:\d{2})$/);
  if (ddMmTime) {
    const day = parseInt(ddMmTime[1], 10);
    const monthIdx = parseInt(ddMmTime[2], 10) - 1;
    const monthLabel = TR_MONTH_SHORT[monthIdx] ?? ddMmTime[2];
    return { dayLabel: `${day} ${monthLabel}`, timeLabel: ddMmTime[3] };
  }
  const parts = s.split(/\s+/);
  if (parts.length >= 2) {
    return { dayLabel: parts.slice(0, -1).join(' '), timeLabel: parts[parts.length - 1] };
  }
  return { dayLabel: s || '–', timeLabel: '' };
}

function parseScoreLeader(scoreText: string, fallbackResult: PickOption | null): PickOption | null {
  const m = (scoreText || '').trim().match(/^(\d+)\s*[-:]\s*(\d+)$/);
  if (m) {
    const hg = parseInt(m[1], 10);
    const ag = parseInt(m[2], 10);
    if (Number.isFinite(hg) && Number.isFinite(ag)) {
      return hg > ag ? '1' : ag > hg ? '2' : 'X';
    }
  }
  return fallbackResult;
}

interface BulletinNumberInputProps {
  value: number;
  min: number;
  max: number;
  disabled?: boolean;
  onCommit: (val: number) => void;
  className?: string;
}

const BulletinNumberInput: React.FC<BulletinNumberInputProps> = ({
  value,
  min,
  max,
  disabled = false,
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
      disabled={disabled}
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

export const BulletinTab: React.FC<BulletinTabProps> = ({
  weekNo,
  matches,
  selections,
  expandedMatchIds,
  onToggleExpandMatch,
  onClearExpandedMatches,
  onTogglePick,
  onSetAllFavorites,
  onSetSmartValuePicks,
  onClearSelections,
  bulletinMode,
  onChangeBulletinMode,
  matchResults,
  matchScores,
  onSetMatchResult,
  onSetMatchScore,
  onClearMatchResults,
  customBanko,
  onToggleCustomBanko,
  userNotes,
  onUpdateNote,
  unitPrice,
  playedColumnCount = 0,
  playedCoupons = [],
  liveStatuses = {},
  liveWeekNo,
  liveMatches,
  liveAllFinishedAtISO = null,
  pendingNewWeekNo = null,
  onForceSwitchLiveBulletin,
  filters,
  onChangeFilters,
  onResetFilters,
  systemMode,
  onChangeSystemMode,
  customGroupIds,
  onToggleCustomGroup,
  customPresets,
  onApplyPreset,
  onSavePreset,
  onDeletePreset,
  generation,
  onRunGenerate,
  onSaveCoupon,
  onOpenPacker,
  ytChannels,
  geminiCoupon = null,
  onUpdateSquadInfo,
  onRefreshMatchIntel,
  refreshingMatchId,
  onSyncApiFootball,
  isSyncingApiFootball,
  isAdmin = false,
  onShowToast
}) => {
  const [couponNameInput, setCouponNameInput] = useState('');
  const [filterImgError, setFilterImgError] = useState(false);
  const trCount = useMemo(() => matches.filter((m) => m.league === 'TR').length, [matches]);
  const euCount = useMemo(() => matches.filter((m) => m.league === 'EU').length, [matches]);

  const displayLiveWeekNo = liveWeekNo ?? weekNo;
  const displayLiveMatches = useMemo(
    () => (liveMatches && liveMatches.length === 15 ? liveMatches : matches),
    [liveMatches, matches]
  );

  const liveStats = useMemo(() => {
    let finishedCount = 0;
    for (const m of displayLiveMatches) {
      const st = liveStatuses[m.id];
      const res = matchResults[m.id];
      if (st?.state === 'post' || (Boolean(res) && st?.state !== 'in')) {
        finishedCount++;
      }
    }
    let hoursRemaining: number | null = null;
    if (finishedCount === 15 && liveAllFinishedAtISO) {
      const ms = Date.parse(liveAllFinishedAtISO);
      if (Number.isFinite(ms)) {
        const diff = 24 * 60 * 60 * 1000 - (Date.now() - ms);
        hoursRemaining = Math.max(0, Math.ceil(diff / (60 * 60 * 1000)));
      }
    }
    return { finishedCount, hoursRemaining };
  }, [displayLiveMatches, liveStatuses, matchResults, liveAllFinishedAtISO]);

  const playedDist = useMemo(() => {
    const liveSig = displayLiveMatches.map((m) => `${m.home}|${m.away}`).join(',');
    const realPlayed = playedCoupons.filter(
      (c) =>
        c.isPlayed &&
        (c.columns?.length ?? 0) > 0 &&
        (!c.fixtureSig || c.fixtureSig === liveSig)
    );
    const totalCols = realPlayed.reduce((acc, c) => acc + c.columns.length, 0);
    const byMatchId: Record<number, { '1': number; X: number; '2': number }> = {};
    displayLiveMatches.forEach((m, idx) => {
      let c1 = 0;
      let cX = 0;
      let c2 = 0;
      for (const cp of realPlayed) {
        for (const col of cp.columns) {
          const pick = col[idx];
          if (pick === '1') c1++;
          else if (pick === 'X') cX++;
          else if (pick === '2') c2++;
        }
      }
      byMatchId[m.id] = { '1': c1, X: cX, '2': c2 };
    });
    return { totalCols, couponCount: realPlayed.length, byMatchId };
  }, [playedCoupons, displayLiveMatches]);

  const stats = useMemo(() => {
    let selectedCount = 0;
    let banko = 0;
    let cifte = 0;
    let kapali = 0;
    let rawCols = 1;
    let partialCols = 1;

    matches.forEach((m) => {
      const len = (selections[m.id] ?? []).length;
      if (len > 0) {
        selectedCount++;
        partialCols *= len;
      }
      if (len === 1) banko++;
      else if (len === 2) cifte++;
      else if (len === 3) kapali++;
      rawCols *= len;
    });

    const activeCols =
      selectedCount === matches.length
        ? generation.columns.length
        : selectedCount > 0
          ? partialCols
          : 0;

    return {
      selectedCount,
      banko,
      cifte,
      kapali,
      rawCols,
      activeCols
    };
  }, [matches, selections, generation.columns.length]);

  const expandedMatches = useMemo(
    () => matches.filter((m) => expandedMatchIds.has(m.id)),
    [matches, expandedMatchIds]
  );

  const matchDistribution = useMemo(() => {
    return matches.map((m, i) => {
      let c1 = 0;
      let cX = 0;
      let c2 = 0;
      generation.columns.forEach((col) => {
        if (col[i] === '1') c1++;
        else if (col[i] === 'X') cX++;
        else c2++;
      });
      return { id: m.id, home: m.home, c1, cX, c2 };
    });
  }, [matches, generation.columns]);

  const poolRange = useMemo(() => {
    const cols = generation.columns;
    if (cols.length === 0) return null;
    let minSurp = 15;
    let maxSurp = 0;
    let minDraw = 15;
    let maxDraw = 0;
    let minUpset = 15;
    let maxUpset = 0;
    let minHome = 15;
    let maxHome = 0;
    let minAway = 15;
    let maxAway = 0;
    for (const col of cols) {
      let s = 0;
      let d = 0;
      let u = 0;
      let h = 0;
      let a = 0;
      for (let i = 0; i < matches.length; i++) {
        const o = col[i];
        const fav = getFavoriteOutcome(matches[i], customBanko);
        if (o !== fav) s++;
        if (o === 'X') d++;
        if (o !== 'X' && o !== fav) u++;
        if (o === '1') h++;
        if (o === '2') a++;
      }
      if (s < minSurp) minSurp = s;
      if (s > maxSurp) maxSurp = s;
      if (d < minDraw) minDraw = d;
      if (d > maxDraw) maxDraw = d;
      if (u < minUpset) minUpset = u;
      if (u > maxUpset) maxUpset = u;
      if (h < minHome) minHome = h;
      if (h > maxHome) maxHome = h;
      if (a < minAway) minAway = a;
      if (a > maxAway) maxAway = a;
    }
    return { minSurp, maxSurp, minDraw, maxDraw, minUpset, maxUpset, minHome, maxHome, minAway, maxAway };
  }, [generation.columns, matches, customBanko]);

  const hasTightAdvancedFilters = useMemo(() => {
    return (
      filters.trSurpMin > 0 ||
      filters.trSurpMax < trCount ||
      filters.trDrawMin > 0 ||
      filters.trDrawMax < trCount ||
      filters.euSurpMin > 0 ||
      filters.euSurpMax < euCount ||
      filters.euDrawMin > 0 ||
      filters.euDrawMax < euCount ||
      filters.customMin > 0 ||
      filters.customMax < 15
    );
  }, [filters, trCount, euCount]);

  const updateNum = (field: keyof FilterConfig, val: number) => {
    onChangeFilters({ ...filters, [field]: val });
  };

  const updatePair = (
    minKey: keyof FilterConfig,
    maxKey: keyof FilterConfig,
    which: 'min' | 'max',
    val: number
  ) => {
    const curMin = filters[minKey] as number;
    const curMax = filters[maxKey] as number;
    if (which === 'min') {
      onChangeFilters({
        ...filters,
        [minKey]: val,
        [maxKey]: Math.max(val, curMax)
      });
    } else {
      onChangeFilters({
        ...filters,
        [minKey]: Math.min(curMin, val),
        [maxKey]: val
      });
    }
  };

  const handleCopyColumns = () => {
    if (generation.columns.length === 0) {
      onShowToast('Kopyalanacak üretilmiş kolon bulunmuyor.');
      return;
    }
    const text = generation.columns.map((c, idx) => `${idx + 1}: ${c.join('-')}`).join('\n');
    void copyToClipboard(text).then((ok) => {
      onShowToast(
        ok
          ? `${generation.columns.length} kolon panoya kopyalandı.`
          : 'Pano kopyalama başarısız oldu.'
      );
    });
  };

  const payoutLevelCls =
    generation.payoutBand.level === 'low'
      ? 'text-emerald-700'
      : generation.payoutBand.level === 'balanced'
        ? 'text-amber-700'
        : generation.payoutBand.level === 'high'
          ? 'text-blue-700'
          : 'text-rose-700';

  return (
    <div className="space-y-6">
      {/* KPI Strip (Play Mode Only) */}
      {bulletinMode === 'play' && (
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white border border-slate-200/90 shadow-xs rounded-xl p-3.5">
          <div className="text-xs text-slate-500">Seçilen Maç</div>
          <div className="text-lg font-display font-bold text-slate-900 mt-1 tabular-nums">
            {stats.selectedCount} / {matches.length}
          </div>
        </div>

        <div className="bg-white border border-slate-200/90 shadow-xs rounded-xl p-3.5">
          <div className="text-xs text-slate-500">Dağılım (B · Ç · K)</div>
          <div className="text-base font-display font-bold text-slate-900 mt-1 tabular-nums">
            {stats.banko}B · {stats.cifte}Ç · {stats.kapali}K
          </div>
        </div>

        <div className="bg-white border border-slate-200/90 shadow-xs rounded-xl p-3.5">
          <div className="text-xs text-slate-500">Ham Kolon</div>
          <div className="text-lg font-mono font-bold text-slate-800 mt-1 tabular-nums">
            {stats.rawCols.toLocaleString('tr-TR')}
          </div>
        </div>

        <div className="bg-white border border-slate-200/90 shadow-xs rounded-xl p-3.5">
          <div className="text-xs text-slate-500">Filtreli Kolon</div>
          <div className="text-lg font-mono font-bold text-emerald-700 mt-1 tabular-nums">
            {generation.columns.length.toLocaleString('tr-TR')}
          </div>
        </div>

        <div className="bg-white border border-slate-200/90 shadow-xs rounded-xl p-3.5">
          <div className="text-xs text-slate-500">İkramiye Potansiyeli</div>
          <div
            className={`text-xs font-bold mt-1 leading-snug ${
              generation.columns.length > 0 ? payoutLevelCls : 'text-slate-400'
            }`}
          >
            {generation.columns.length > 0 ? generation.payoutBand.label : 'Kolon bekleniyor'}
          </div>
          {generation.columns.length > 0 && (
            <div className="text-[10px] text-slate-500 mt-0.5 tabular-nums">
              Halkoyu Ort. %{generation.payoutBand.avgPublicPct}
            </div>
          )}
        </div>

        <div className="bg-emerald-50 border border-emerald-200 shadow-xs rounded-xl p-3.5">
          <div className="text-xs text-emerald-800 font-medium">Toplam Tutar</div>
          <div className="text-lg font-mono font-bold text-emerald-700 mt-1 tabular-nums">
            {(stats.activeCols * unitPrice).toLocaleString('tr-TR')} TL
          </div>
        </div>
      </div>
      )}

      {/* Main Split-Pane (Play Mode) or Clean Full-Width List (Live Mode) */}
      <div
        className={
          bulletinMode === 'play'
            ? 'grid grid-cols-1 lg:grid-cols-12 gap-5 items-start'
            : 'grid grid-cols-1 gap-5 items-start'
        }
      >
        <div
          className={`${
            bulletinMode === 'play' ? 'lg:col-span-7' : 'w-full'
          } bg-white border border-slate-200/90 shadow-xs rounded-2xl overflow-hidden`}
        >
          {/* Toolbar Header */}
          <div className="px-3.5 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2.5">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                {bulletinMode === 'live'
                  ? `${displayLiveWeekNo}. Hafta Canlı Takip`
                  : `${weekNo}. Hafta Bülteni`}
              </h2>
              <p
                className={`${
                  bulletinMode === 'live' && pendingNewWeekNo !== null && pendingNewWeekNo !== undefined
                    ? 'block'
                    : 'hidden sm:block'
                } text-[11px] text-slate-500`}
              >
                {bulletinMode === 'live'
                  ? pendingNewWeekNo !== null && pendingNewWeekNo !== undefined
                    ? liveStats.finishedCount === 15 && liveStats.hoursRemaining !== null
                      ? `15/15 maç bitti · ${pendingNewWeekNo}. haftaya geçişe ~${liveStats.hoursRemaining} sa kaldı.`
                      : `Yeni bülten (${pendingNewWeekNo}. hafta) hazır · Tüm maçlar bitip +24 sa dolunca güncellenecek (${liveStats.finishedCount}/15 bitti).`
                    : playedDist.totalCols > 0
                      ? `Oynadım işaretli ${playedDist.totalCols} kolondaki sonuç dağılımı ve canlı skorlar.`
                      : 'Maç tarihleri, canlı skorlar ve oynadığınız kuponlardaki kolon dağılımı.'
                  : 'Satıra tıklayarak maç analizini sağ panelde inceleyin.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex p-0.5 rounded-lg bg-slate-200/70 border border-slate-200">
                <button
                  type="button"
                  onClick={() => onChangeBulletinMode('play')}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    bulletinMode === 'play'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Kupon Yapma
                </button>
                <button
                  type="button"
                  onClick={() => onChangeBulletinMode('live')}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    bulletinMode === 'live'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Canlı Takip
                </button>
              </div>

              {bulletinMode === 'play' ? (
                <>
                  <button
                    type="button"
                    onClick={onSetAllFavorites}
                    className="px-2 py-1 rounded-md text-[11px] font-medium bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Favoriler
                  </button>
                  <button
                    type="button"
                    onClick={onSetSmartValuePicks}
                    title="Model + YouTube ağırlıklı çifte/banko başlangıcı doldur"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3 text-emerald-600" />
                    <span>Karma</span>
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={onSyncApiFootball}
                      disabled={isSyncingApiFootball}
                      title="Çoklu kaynaktan 5+ maç oynayan sakat, cezalı ve muhtemel 11 verilerini tara"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-sky-50 hover:bg-sky-100 disabled:opacity-50 text-sky-800 border border-sky-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 text-sky-600 ${isSyncingApiFootball ? 'animate-spin' : ''}`} />
                      <span>{isSyncingApiFootball ? 'Taranıyor...' : 'Eksikleri Tara'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onClearSelections}
                    className="px-2 py-1 rounded-md text-[11px] font-medium bg-white hover:bg-rose-50 text-rose-600 border border-slate-200 hover:border-rose-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Temizle
                  </button>
                </>
              ) : (
                <>
                  {pendingNewWeekNo !== null && pendingNewWeekNo !== undefined && onForceSwitchLiveBulletin && (
                    <button
                      type="button"
                      onClick={onForceSwitchLiveBulletin}
                      title={`${pendingNewWeekNo}. hafta maçlarına hemen geç`}
                      className="px-2 py-1 rounded-md text-[11px] font-medium bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {pendingNewWeekNo}. Haftaya Geç
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onClearMatchResults}
                    className="px-2 py-1 rounded-md text-[11px] font-medium bg-white hover:bg-rose-50 text-rose-600 border border-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Skorları Sıfırla
                  </button>
                </>
              )}
            </div>
          </div>

          {/* 15 Match Rows with Club Crests */}
          <div className="divide-y divide-slate-200/80">
            {(bulletinMode === 'live' ? displayLiveMatches : matches).map((m) => {
              const sel = selections[m.id] ?? [];
              const isOpen = expandedMatchIds.has(m.id);
              const fav = getFavoriteOutcome(m, customBanko);
              const isCustomFav = !!customBanko[m.id];
              const evalData = getBlendedWeights(m, ytChannels, geminiCoupon);
              const trap = evaluateTrapRisk(m, evalData);
              const riskTags = getMatchRiskTags(m, evalData);
              const liveRes = matchResults[m.id] ?? null;
              const liveSt = liveStatuses[m.id];
              const matchPlayed = playedDist.byMatchId[m.id] ?? { '1': 0, X: 0, '2': 0 };

              const dateParts = formatNesineDateParts(m.date);

              if (bulletinMode === 'live') {
                const scoreText = matchScores[m.id] ?? '';
                const leader = parseScoreLeader(scoreText, liveRes);
                const statusLabel =
                  liveSt?.state === 'in'
                    ? liveSt.label || 'CANLI'
                    : liveSt?.state === 'post' || liveRes
                      ? liveSt?.label || 'MS'
                      : '';

                const homeCls =
                  leader === '1'
                    ? 'font-extrabold text-slate-950 bg-emerald-100/80 border border-emerald-300/90 px-1.5 py-0.5 rounded-md shadow-2xs'
                    : leader === '2'
                      ? 'font-medium text-slate-800'
                      : 'font-semibold text-slate-900';

                const awayCls =
                  leader === '2'
                    ? 'font-extrabold text-slate-950 bg-emerald-100/80 border border-emerald-300/90 px-1.5 py-0.5 rounded-md shadow-2xs'
                    : leader === '1'
                      ? 'font-medium text-slate-800'
                      : 'font-semibold text-slate-900';

                const scoreInputCls =
                  leader === '1' || leader === '2'
                    ? 'bg-emerald-50 border-emerald-400 text-emerald-950 focus:border-emerald-600'
                    : leader === 'X'
                      ? 'bg-amber-50 border-amber-300 text-amber-950 focus:border-amber-600'
                      : 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400 focus:border-emerald-600';

                return (
                  <div key={m.id} className="px-2.5 sm:px-3.5 py-2 hover:bg-slate-50/80 transition-colors">
                    <div className="flex items-stretch gap-2">
                      {/* Main Match Info + Vertically Aligned 3-Column Score Row */}
                      <div className="flex-1 min-w-0 space-y-1">
                        {/* Minimalist Micro Header: # + Date/Time + League + Status */}
                        <div className="flex items-center justify-between gap-2 text-[10px] leading-none">
                          <div className="inline-flex items-center gap-1.5 text-slate-500 tabular-nums">
                            <span className="font-mono font-bold text-slate-700">{m.id}.</span>
                            <span>
                              {dateParts.dayLabel}
                              {dateParts.timeLabel ? ` ${dateParts.timeLabel}` : ''}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="text-slate-400">
                              {m.league === 'TR' ? 'Süper Lig' : 'Avrupa'}
                            </span>
                          </div>
                          {statusLabel && (
                            <span
                              className={`px-1.5 py-0.5 rounded border text-[9.5px] font-mono font-bold tabular-nums whitespace-nowrap ${
                                liveSt?.state === 'in'
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                                  : 'bg-slate-100 text-slate-700 border-slate-200'
                              }`}
                            >
                              {statusLabel}
                            </span>
                          )}
                        </div>

                        {/* Vertically Aligned 3-Column Row: Home + Crest | Fixed Score | Crest + Away */}
                        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5 sm:gap-2">
                          <div className="flex items-center justify-end min-w-0">
                            <div
                              className={`inline-flex items-center justify-end gap-1.5 min-w-0 max-w-full text-[10px] sm:text-xs tracking-tight text-right transition-colors ${homeCls}`}
                            >
                              <span className="leading-tight break-words">{m.home}</span>
                              <TeamCrest name={m.home} size="sm" />
                            </div>
                          </div>

                          <div className="flex items-center justify-center shrink-0">
                            <input
                              type="text"
                              value={scoreText}
                              onChange={(e) => onSetMatchScore(m.id, e.target.value)}
                              placeholder="– : –"
                              aria-label={`${m.home} - ${m.away} skor`}
                              className={`w-11 sm:w-12 h-6 text-center text-[11px] font-mono font-extrabold border rounded-md focus:outline-none tabular-nums ${scoreInputCls}`}
                            />
                          </div>

                          <div className="flex items-center justify-start min-w-0">
                            <div
                              className={`inline-flex items-center justify-start gap-1.5 min-w-0 max-w-full text-[10px] sm:text-xs tracking-tight text-left transition-colors ${awayCls}`}
                            >
                              <TeamCrest name={m.away} size="sm" />
                              <span className="leading-tight break-words">{m.away}</span>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Right-Pinned Stacked Played Column Counts (compact, fixed width for score alignment, no extra card height) */}
                      <div
                        title="Oynadım işaretli kuponlarınızdaki kolon dağılımı (1 / X / 2)"
                        className="shrink-0 w-9 sm:w-10 border-l border-slate-200/80 pl-1.5 flex flex-col justify-center gap-0.5 text-[9px] font-mono leading-tight tabular-nums"
                      >
                        {PICK_OPTIONS.map((opt) => {
                          const cnt = matchPlayed[opt];
                          const isHit = leader === opt;
                          const cellCls =
                            cnt > 0
                              ? isHit
                                ? 'bg-slate-200/80 text-slate-950 font-bold'
                                : 'text-slate-800 font-semibold'
                              : isHit
                                ? 'bg-slate-100 text-slate-600 font-semibold'
                                : 'text-slate-400 font-normal';
                          return (
                            <div
                              key={opt}
                              className={`flex items-center justify-between gap-0.5 px-1 rounded-xs ${cellCls}`}
                            >
                              <span>{opt}</span>
                              <span>{cnt}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              }

              return (
                <div key={m.id} className={isOpen ? 'bg-emerald-50/45' : ''}>
                  <div className="px-2.5 sm:px-3.5 py-2 hover:bg-slate-50/90 transition-colors space-y-1.5">
                    {/* Minimalist Micro Header + Full-Width Team Names */}
                    <button
                      type="button"
                      onClick={() => onToggleExpandMatch(m.id)}
                      className="w-full text-left cursor-pointer group space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 text-[10px] leading-none">
                        <div className="inline-flex items-center gap-1.5 text-slate-500 tabular-nums">
                          <span
                            className={`font-mono font-bold transition-colors ${
                              isOpen ? 'text-emerald-700' : 'text-slate-700 group-hover:text-emerald-700'
                            }`}
                          >
                            {m.id}.
                          </span>
                          <span>
                            {dateParts.dayLabel}
                            {dateParts.timeLabel ? ` ${dateParts.timeLabel}` : ''}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span>{m.league === 'TR' ? 'Süper Lig' : 'Avrupa'}</span>
                          {riskTags.length > 0 && (
                            <span className="text-amber-700 font-medium hidden sm:inline">
                              · {riskTags[0]}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-nowrap items-center gap-1.5 min-w-0 w-full overflow-x-auto text-[10.5px] sm:text-xs font-semibold tracking-tight leading-none text-slate-900 group-hover:text-emerald-700 transition-colors whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 shrink-0">
                          <TeamCrest name={m.home} size="sm" />
                          <span>{m.home}</span>
                        </span>
                        <span className="text-slate-400 font-normal shrink-0">–</span>
                        <span className="inline-flex items-center gap-1 shrink-0">
                          <TeamCrest name={m.away} size="sm" />
                          <span>{m.away}</span>
                        </span>
                      </div>
                    </button>

                    {/* Bottom Row: Analizi Aç pinned to bottom-left of card, 1/X/2 in right corner with Banko directly underneath */}
                    <div className="flex items-end justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <button
                          type="button"
                          onClick={() => onToggleExpandMatch(m.id)}
                          className={`px-2 py-1 rounded border text-[10px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                            isOpen
                              ? 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                              : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                          }`}
                        >
                          {isOpen ? 'Analizi Kapat' : 'Analizi Aç'}
                        </button>
                        {trap.isTrap && (
                          <span
                            title={trap.reason}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-amber-300 bg-amber-50 text-[10px] font-bold text-amber-800 whitespace-nowrap shrink-0"
                          >
                            <AlertTriangle className="w-3 h-3 text-amber-600 shrink-0" />
                            <span>Tuzak Riski</span>
                          </span>
                        )}
                      </div>

                      <div className="flex flex-col items-end gap-1 shrink-0 ml-auto">
                        <div className="flex items-center gap-1">
                          {PICK_OPTIONS.map((opt) => {
                            const active = sel.includes(opt);
                            const activeCls =
                              opt === '1'
                                ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                                : opt === 'X'
                                  ? 'bg-amber-500 text-white border-amber-500 shadow-xs'
                                  : 'bg-blue-600 text-white border-blue-600 shadow-xs';
                            return (
                              <button
                                key={opt}
                                type="button"
                                onClick={() => onTogglePick(m.id, opt)}
                                className={`w-8 h-7 rounded border text-[10px] font-bold flex flex-col items-center justify-center leading-none transition-colors cursor-pointer ${
                                  active
                                    ? activeCls
                                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400 hover:bg-slate-100'
                                }`}
                              >
                                <span>{opt}</span>
                                <span className="text-[8px] font-mono font-normal opacity-85 tabular-nums">
                                  %{m.pct[opt]}
                                </span>
                              </button>
                            );
                          })}
                        </div>

                        <div className="inline-flex items-center gap-1">
                          <span className="text-[9px] font-medium text-slate-500 mr-0.5">Banko:</span>
                          {PICK_OPTIONS.map((bOpt) => {
                            const isB = fav === bOpt;
                            return (
                              <button
                                key={bOpt}
                                type="button"
                                onClick={() => onToggleCustomBanko(m.id, bOpt)}
                                title={`Banko: ${bOpt}`}
                                className={`w-5 h-5 rounded border text-[9px] font-mono font-bold transition-colors cursor-pointer ${
                                  isB
                                    ? isCustomFav
                                      ? 'bg-amber-500 text-white border-amber-500'
                                      : 'bg-emerald-600 text-white border-emerald-600'
                                    : 'bg-white text-slate-500 border-slate-200 hover:border-slate-400'
                                }`}
                              >
                                {bOpt}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Mobile inline analysis */}
                  {isOpen && (
                    <div className="lg:hidden px-4 py-4 bg-slate-50 border-t border-slate-200">
                      <MatchAnalysisPane
                        match={m}
                        ytChannels={ytChannels}
                        geminiCoupon={geminiCoupon}
                        userNote={userNotes[m.id] ?? ''}
                        onUpdateNote={onUpdateNote}
                        onUpdateSquadInfo={onUpdateSquadInfo}
                        onRefreshMatchIntel={onRefreshMatchIntel}
                        isRefreshingIntel={refreshingMatchId === m.id}
                        isAdmin={isAdmin}
                        compact
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Desktop Sticky Multi-Match Analysis Pane (Play mode only) */}
        {bulletinMode === 'play' && (
          <aside className="hidden lg:block lg:col-span-5 lg:sticky lg:top-20 space-y-4 max-h-[calc(100vh-8rem)] overflow-y-auto pr-1">
          {expandedMatches.length === 0 ? (
            <div className="bg-white border border-slate-200/90 shadow-xs rounded-2xl p-6 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-900">Açık maç analizi yok</p>
              <p className="text-xs text-slate-500">
                Soldaki bültenden bir veya birden fazla maça tıklayarak analizlerini yan yana inceleyebilirsiniz.
              </p>
            </div>
          ) : (
            <>
              {expandedMatches.length > 1 && (
                <div className="flex items-center justify-between px-1 text-xs text-slate-500">
                  <span>{expandedMatches.length} maç analizi açık</span>
                  <button
                    type="button"
                    onClick={onClearExpandedMatches}
                    className="text-rose-600 hover:text-rose-700 font-medium cursor-pointer"
                  >
                    Tümünü Kapat
                  </button>
                </div>
              )}
              {expandedMatches.map((m) => (
                <div
                  key={m.id}
                  className="bg-white border border-slate-200/90 shadow-xs rounded-2xl p-5 relative"
                >
                  <div className="flex justify-end mb-2">
                    <button
                      type="button"
                      onClick={() => onToggleExpandMatch(m.id)}
                      aria-label={`${m.home} - ${m.away} analizini kapat`}
                      className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 hover:bg-slate-200 transition-colors cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Kapat</span>
                    </button>
                  </div>
                  <MatchAnalysisPane
                    match={m}
                    ytChannels={ytChannels}
                    geminiCoupon={geminiCoupon}
                    userNote={userNotes[m.id] ?? ''}
                    onUpdateNote={onUpdateNote}
                    onUpdateSquadInfo={onUpdateSquadInfo}
                    onRefreshMatchIntel={onRefreshMatchIntel}
                    isRefreshingIntel={refreshingMatchId === m.id}
                    isAdmin={isAdmin}
                  />
                </div>
              ))}
            </>
          )}
          </aside>
        )}
      </div>

      {/* Filter & Guarantee Reduction Engine */}
      {bulletinMode === 'play' && (
        <section
          id="filter-console"
          className="bg-white border border-slate-200/90 shadow-xs rounded-2xl overflow-hidden"
        >
          <div className="relative overflow-hidden bg-emerald-900 border-b border-slate-200">
            {!filterImgError && (
              <img
                src="/src/assets/images/card_stadium_tunnel_1796651452400.webp"
                alt="Güneşli stat kalesi ve yeşil saha"
                referrerPolicy="no-referrer"
                onError={() => setFilterImgError(true)}
                className="absolute inset-0 w-full h-full object-cover opacity-55"
              />
            )}
            <div className="relative bg-gradient-to-r from-emerald-950/90 via-emerald-900/80 to-slate-900/70 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <SlidersHorizontal className="w-4 h-4 text-emerald-300 shrink-0" />
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-white">
                    Kupon Filtreleme &amp; Garantili İndirgeme
                  </h3>
                  <p className="text-xs text-emerald-100/90">
                    Dal-sınır (branch-and-bound) motoru gereksiz kombinasyonları anında eler ve olasılığa göre sıralar.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={onResetFilters}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white/95 hover:bg-white text-slate-800 border border-white/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Sıfırla</span>
                </button>
                <button
                  type="button"
                  onClick={onRunGenerate}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>Filtrele &amp; Üret</span>
                </button>
              </div>
            </div>
          </div>

          <div className="p-5 space-y-5">
            {/* Presets Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-200">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold text-slate-600 mr-1">Şablonlar:</span>
                {BUILTIN_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onApplyPreset(p)}
                    className="px-2 py-1 rounded-md text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {p.name}
                  </button>
                ))}
                {customPresets.map((cp) => (
                  <div
                    key={cp.id}
                    className="inline-flex items-center rounded-md bg-emerald-50 border border-emerald-200 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => onApplyPreset(cp)}
                      className="px-2 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      {cp.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeletePreset(cp.id)}
                      aria-label={`${cp.name} şablonunu sil`}
                      className="px-1.5 py-1 text-slate-500 hover:text-rose-600 hover:bg-emerald-100 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={onSavePreset}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Save className="w-3 h-3" />
                <span>Şablon Kaydet</span>
              </button>
            </div>

            {/* System Mode Bar */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[11px] font-semibold text-slate-600 mr-1.5">Sistem Modu:</span>
                {SYSTEM_MODES.map((sm) => (
                  <button
                    key={sm.id}
                    type="button"
                    onClick={() => onChangeSystemMode(sm.id)}
                    className={`px-2 py-1 rounded-md text-[11px] font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      systemMode === sm.id
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                    }`}
                  >
                    {sm.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-slate-600">
                {SYSTEM_MODES.find((s) => s.id === systemMode)?.desc}
              </p>
            </div>

            {/* Smart Column Filter (Budget Savings) */}
            <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl p-3.5 space-y-2.5 text-xs tabular-nums">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-bold text-emerald-950">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span>Akıllı Kolon Filtresi (Bütçe Tasarrufu)</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeFilters({ ...filters, drawMin: 1, drawMax: 3, totalSurpMax: 5 })
                    }
                    className="px-2 py-1 rounded-md text-[11px] font-semibold bg-white hover:bg-emerald-100 text-emerald-900 border border-emerald-300 transition-colors cursor-pointer"
                  >
                    Ekonomik (1–3 X · ≤5 S)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeFilters({ ...filters, drawMin: 1, drawMax: 4, totalSurpMax: 6 })
                    }
                    className="px-2 py-1 rounded-md text-[11px] font-semibold bg-white hover:bg-emerald-100 text-emerald-900 border border-emerald-300 transition-colors cursor-pointer"
                  >
                    Dengeli (1–4 X · ≤6 S)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeFilters({ ...filters, drawMin: 0, drawMax: 6, totalSurpMax: 9 })
                    }
                    className="px-2 py-1 rounded-md text-[11px] font-semibold bg-white hover:bg-emerald-100 text-emerald-900 border border-emerald-300 transition-colors cursor-pointer"
                  >
                    Geniş (0–6 X · ≤9 S)
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="bg-white border border-emerald-200/80 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-700">En Az Beraberlik (X)</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label="En az beraberliği azalt"
                      onClick={() => updatePair('drawMin', 'drawMax', 'min', Math.max(0, filters.drawMin - 1))}
                      className="w-6 h-6 rounded border border-slate-300 bg-slate-50 hover:bg-slate-100 font-bold text-slate-700 cursor-pointer"
                    >
                      -
                    </button>
                    <span className="w-7 text-center font-mono font-bold text-slate-900">
                      {filters.drawMin}
                    </span>
                    <button
                      type="button"
                      aria-label="En az beraberliği artır"
                      onClick={() => updatePair('drawMin', 'drawMax', 'min', Math.min(15, filters.drawMin + 1))}
                      className="w-6 h-6 rounded border border-slate-300 bg-slate-50 hover:bg-slate-100 font-bold text-slate-700 cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>

                <div className="bg-white border border-emerald-200/80 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-700">En Fazla Beraberlik (X)</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label="En fazla beraberliği azalt"
                      onClick={() => updatePair('drawMin', 'drawMax', 'max', Math.max(0, filters.drawMax - 1))}
                      className="w-6 h-6 rounded border border-slate-300 bg-slate-50 hover:bg-slate-100 font-bold text-slate-700 cursor-pointer"
                    >
                      -
                    </button>
                    <span className="w-7 text-center font-mono font-bold text-slate-900">
                      {filters.drawMax}
                    </span>
                    <button
                      type="button"
                      aria-label="En fazla beraberliği artır"
                      onClick={() => updatePair('drawMin', 'drawMax', 'max', Math.min(15, filters.drawMax + 1))}
                      className="w-6 h-6 rounded border border-slate-300 bg-slate-50 hover:bg-slate-100 font-bold text-slate-700 cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>

                <div className="bg-white border border-emerald-200/80 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-700">En Fazla Sürpriz</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label="En fazla sürprizi azalt"
                      onClick={() =>
                        updatePair('totalSurpMin', 'totalSurpMax', 'max', Math.max(0, filters.totalSurpMax - 1))
                      }
                      className="w-6 h-6 rounded border border-slate-300 bg-slate-50 hover:bg-slate-100 font-bold text-slate-700 cursor-pointer"
                    >
                      -
                    </button>
                    <span className="w-7 text-center font-mono font-bold text-slate-900">
                      {filters.totalSurpMax}
                    </span>
                    <button
                      type="button"
                      aria-label="En fazla sürprizi artır"
                      onClick={() =>
                        updatePair('totalSurpMin', 'totalSurpMax', 'max', Math.min(15, filters.totalSurpMax + 1))
                      }
                      className="w-6 h-6 rounded border border-slate-300 bg-slate-50 hover:bg-slate-100 font-bold text-slate-700 cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-emerald-900">
                <span>
                  Koşullara uymayan kolonlar elenerek yalnızca en olası kombinasyonlar tutulur.
                </span>
                {stats.selectedCount === matches.length && generation.rawTotal > 0 ? (
                  <span className="font-bold text-emerald-800">
                    Elenen: {Math.max(0, generation.rawTotal - generation.columns.length).toLocaleString('tr-TR')} kolon ·{' '}
                    {(
                      Math.max(0, generation.rawTotal - generation.columns.length) * unitPrice
                    ).toLocaleString('tr-TR')}{' '}
                    TL tasarruf
                  </span>
                ) : (
                  <span className="text-emerald-700">15 maç seçildiğinde anlık tasarruf hesaplanır</span>
                )}
              </div>
            </div>

            {/* Core Filter Parameters (2-column simplified layout) */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Group 1: Global 15-match distribution */}
              <div className="bg-slate-50/80 border border-slate-200 rounded-xl p-4 space-y-2.5 text-xs">
                <h4 className="font-semibold text-slate-900 pb-2 border-b border-slate-200">
                  15 Maç Genel Dağılım
                </h4>
                {(
                  [
                    ['Toplam Sürpriz (X + Ters)', 'totalSurpMin', 'totalSurpMax', 15],
                    ['Beraberlik (X) Sayısı', 'drawMin', 'drawMax', 15],
                    ['Ters (Sert) Sürpriz', 'upsetMin', 'upsetMax', 15],
                    ['Toplam Ev Sahibi (1)', 'homeMin', 'homeMax', 15],
                    ['Toplam Deplasman (2)', 'awayMin', 'awayMax', 15]
                  ] as [string, keyof FilterConfig, keyof FilterConfig, number][]
                ).map(([label, minK, maxK, maxBound]) => (
                  <div key={minK} className="flex items-center justify-between gap-2">
                    <span className="text-slate-700">{label}</span>
                    <div className="flex items-center gap-1.5 tabular-nums">
                      <BulletinNumberInput
                        min={0}
                        max={maxBound}
                        value={filters[minK] as number}
                        onCommit={(val) => updatePair(minK, maxK, 'min', val)}
                        className="w-12 px-1.5 py-1 text-center font-mono bg-white border border-slate-300 rounded text-slate-900 focus:border-emerald-600 focus:outline-none"
                      />
                      <span className="text-slate-400">–</span>
                      <BulletinNumberInput
                        min={0}
                        max={maxBound}
                        value={filters[maxK] as number}
                        onCommit={(val) => updatePair(minK, maxK, 'max', val)}
                        className="w-12 px-1.5 py-1 text-center font-mono bg-white border border-slate-300 rounded text-slate-900 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                  </div>
                ))}
              </div>

              {/* Group 2: Streak Limits & Played Column Exclusion */}
              <div className="bg-slate-50/80 border border-slate-200 rounded-xl p-4 space-y-2.5 text-xs">
                <h4 className="font-semibold text-slate-900 pb-2 border-b border-slate-200">
                  Ardışık Limit &amp; Hariç Tutma
                </h4>
                {(
                  [
                    ['Maks. Art Arda (1)', 'maxSeq1'],
                    ['Maks. Art Arda (X)', 'maxSeqX'],
                    ['Maks. Art Arda (2)', 'maxSeq2']
                  ] as [string, keyof FilterConfig][]
                ).map(([label, key]) => (
                  <div key={key} className="flex items-center justify-between gap-2">
                    <span className="text-slate-700">{label}</span>
                    <BulletinNumberInput
                      min={1}
                      max={15}
                      value={filters[key] as number}
                      onCommit={(val) => updateNum(key, val)}
                      className="w-14 px-1.5 py-1 text-center font-mono bg-white border border-slate-300 rounded text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                ))}

                <div className="pt-2 border-t border-slate-200 space-y-2">
                  <label className="flex items-center gap-2 text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={filters.seqExcludeBanko}
                      onChange={(e) =>
                        onChangeFilters({ ...filters, seqExcludeBanko: e.target.checked })
                      }
                      className="rounded border-slate-300 accent-emerald-600"
                    />
                    <span>Bankolar ardışığa dahil değil</span>
                  </label>

                  <label className="flex items-center justify-between gap-2 text-slate-700 cursor-pointer select-none">
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={Boolean(filters.excludePlayedColumns)}
                        onChange={(e) =>
                          onChangeFilters({ ...filters, excludePlayedColumns: e.target.checked })
                        }
                        className="rounded border-slate-300 accent-emerald-600"
                      />
                      <span>Oynadığım kuponlardaki kolonları hariç tut</span>
                    </span>
                    <span className="text-[11px] font-mono text-slate-500 tabular-nums shrink-0">
                      ({playedColumnCount} kolon)
                    </span>
                  </label>
                </div>
              </div>
            </div>

            {/* Advanced Filters Accordion (League Distribution & Custom Group) */}
            <details className="bg-slate-50/70 border border-slate-200 rounded-xl p-3.5 text-xs">
              <summary className="cursor-pointer font-semibold text-slate-800 select-none flex flex-wrap items-center gap-2">
                <span>Gelişmiş Filtreler (Lig Dağılımı &amp; Özel Grup)</span>
                {hasTightAdvancedFilters && (
                  <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-bold">
                    Aktif Sınır Var
                  </span>
                )}
              </summary>
              <div className="mt-3 pt-3 border-t border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* League Bounds */}
                <div className="space-y-2.5">
                  <h4 className="font-semibold text-slate-900">
                    Lig Bazlı Dağılım (TR: {trCount} · EU: {euCount})
                  </h4>
                  {(
                    [
                      [`TR (${trCount} Maç) Sürpriz`, 'trSurpMin', 'trSurpMax', trCount],
                      [`TR (${trCount} Maç) Beraberlik`, 'trDrawMin', 'trDrawMax', trCount],
                      [`Avrupa (${euCount} Maç) Sürpriz`, 'euSurpMin', 'euSurpMax', euCount],
                      [`Avrupa (${euCount} Maç) Beraberlik`, 'euDrawMin', 'euDrawMax', euCount]
                    ] as [string, keyof FilterConfig, keyof FilterConfig, number][]
                  ).map(([label, minK, maxK, bound]) => (
                    <div key={minK} className="flex items-center justify-between gap-2">
                      <span className={bound === 0 ? 'text-slate-400' : 'text-slate-700'}>{label}</span>
                      <div className="flex items-center gap-1.5 tabular-nums">
                        <BulletinNumberInput
                          min={0}
                          max={bound}
                          disabled={bound === 0}
                          value={filters[minK] as number}
                          onCommit={(val) => updatePair(minK, maxK, 'min', val)}
                          className="w-12 px-1.5 py-1 text-center font-mono bg-white border border-slate-300 rounded text-slate-900 disabled:opacity-40 focus:border-emerald-600 focus:outline-none"
                        />
                        <span className="text-slate-400">–</span>
                        <BulletinNumberInput
                          min={0}
                          max={bound}
                          disabled={bound === 0}
                          value={filters[maxK] as number}
                          onCommit={(val) => updatePair(minK, maxK, 'max', val)}
                          className="w-12 px-1.5 py-1 text-center font-mono bg-white border border-slate-300 rounded text-slate-900 disabled:opacity-40 focus:border-emerald-600 focus:outline-none"
                        />
                      </div>
                    </div>
                  ))}
                </div>

                {/* Custom Group */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="font-semibold text-slate-900">Özel Grup Sürpriz (1..15)</h4>
                    <div className="flex items-center gap-1">
                      <BulletinNumberInput
                        min={0}
                        max={15}
                        value={filters.customMin}
                        onCommit={(val) => updatePair('customMin', 'customMax', 'min', val)}
                        className="w-11 px-1 py-0.5 text-center font-mono bg-white border border-slate-300 rounded text-slate-900"
                      />
                      <span className="text-slate-400">–</span>
                      <BulletinNumberInput
                        min={0}
                        max={15}
                        value={filters.customMax}
                        onCommit={(val) => updatePair('customMin', 'customMax', 'max', val)}
                        className="w-11 px-1 py-0.5 text-center font-mono bg-white border border-slate-300 rounded text-slate-900"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {matches.map((m) => {
                      const active = customGroupIds.has(m.id);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => onToggleCustomGroup(m.id)}
                          className={`w-7 h-7 rounded text-[11px] font-mono font-bold border transition-colors cursor-pointer ${
                            active
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'bg-white text-slate-600 border-slate-300 hover:border-slate-500'
                          }`}
                        >
                          {m.id}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </details>

            {/* Generated Columns Output */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <h4 className="text-sm font-bold text-slate-900">Üretilen Kolonlar</h4>
                  <p className="text-xs text-slate-600 tabular-nums">
                    {stats.selectedCount < 15
                      ? `Filtrelerin maliyete etki etmesi için kalan ${15 - stats.selectedCount} maçı da seçin (${stats.selectedCount}/15 seçili).`
                      : generation.columns.length > 0
                        ? `Ham ${generation.rawTotal.toLocaleString('tr-TR')} → Filtreli ${generation.filteredBeforeReduce.toLocaleString('tr-TR')} → Sonuç ${generation.columns.length.toLocaleString('tr-TR')} kolon (${(generation.columns.length * unitPrice).toLocaleString('tr-TR')} TL) · ${generation.durationMs} ms`
                        : `Ham ${generation.rawTotal.toLocaleString('tr-TR')} kolondan mevcut filtrelere uyan kolon kalmadı.`}
                  </p>
                  {stats.selectedCount === 15 && poolRange && (
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      Kalan Havuzda Gerçekleşen Aralık: Sürpriz{' '}
                      <strong className="font-mono text-slate-700">
                        {poolRange.minSurp}–{poolRange.maxSurp}
                      </strong>{' '}
                      · Beraberlik{' '}
                      <strong className="font-mono text-slate-700">
                        {poolRange.minDraw}–{poolRange.maxDraw}
                      </strong>{' '}
                      · Ters{' '}
                      <strong className="font-mono text-slate-700">
                        {poolRange.minUpset}–{poolRange.maxUpset}
                      </strong>
                      {generation.filteredBeforeReduce === generation.rawTotal &&
                        generation.rawTotal > 1 && (
                          <span className="text-amber-700 font-medium">
                            {' '}
                            · Tüm ham kolonlar sınırlardan geçiyor (maliyeti düşürmek için üst sınırı{' '}
                            {poolRange.maxSurp} veya {poolRange.maxDraw} altına çekin)
                          </span>
                        )}
                    </div>
                  )}
                  {generation.columns.length > 0 && (
                    <div className="text-xs text-slate-700 flex flex-wrap items-center gap-2 pt-0.5 tabular-nums">
                      <span>
                        Sürpriz Endeksi: <strong className="font-mono">{generation.surpriseIndex}/100</strong>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Ort. {generation.avgSurprise} sürpriz/kolon</span>
                      <span aria-hidden="true">·</span>
                      <span className={`font-semibold ${payoutLevelCls}`}>
                        {generation.payoutBand.label} (Halkoyu %{generation.payoutBand.avgPublicPct})
                      </span>
                      {systemMode !== 'exact' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-emerald-700 font-medium">
                            Havuz Kapsaması: %{generation.coveragePct}
                          </span>
                        </>
                      )}
                      {generation.truncated && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-700">En yüksek olasılıklı 25.000 kolon işlendi</span>
                        </>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="text"
                    value={couponNameInput}
                    onChange={(e) => setCouponNameInput(e.target.value)}
                    placeholder="Kupon adı"
                    aria-label="Kaydedilecek kupon adı"
                    className="w-36 px-2.5 py-1.5 rounded-lg text-[11px] bg-white border border-slate-300 text-slate-900 placeholder-slate-400 focus:border-emerald-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      onSaveCoupon(couponNameInput.trim() || 'Oynanan Kupon', generation.columns, true);
                      if (generation.columns.length > 0) setCouponNameInput('');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3 h-3" />
                    <span>Gerçekten Oynadım</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onSaveCoupon(couponNameInput.trim() || 'Taslak Kupon', generation.columns, false);
                      if (generation.columns.length > 0) setCouponNameInput('');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Save className="w-3 h-3" />
                    <span>Taslak Kaydet</span>
                  </button>
                  <button
                    type="button"
                    onClick={onOpenPacker}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Layers className="w-3 h-3" />
                    <span>Siteye Kolay Giriş</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyColumns}
                    className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                    <span>Kopyala</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-3 max-h-60 overflow-y-auto space-y-1.5 text-xs font-mono">
                  {generation.columns.length === 0 ? (
                    <div className="text-slate-500 py-8 text-center font-sans">
                      {stats.selectedCount < 15
                        ? '15 maçın tamamı için en az 1 tercih seçtiğinizde kolonlar otomatik üretilir.'
                        : 'Bu filtre sınırlarına uyan kolon bulunamadı. Sürpriz veya beraberlik aralığını genişletin.'}
                    </div>
                  ) : (
                    generation.columns.slice(0, 120).map((col, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200/80 tabular-nums"
                      >
                        <span className="text-slate-500 w-10">#{idx + 1}</span>
                        <span className="tracking-widest font-bold text-slate-900">
                          {col.join(' - ')}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          {col.filter((o, i) => isSurprisePick(matches[i], o, customBanko)).length}S
                        </span>
                      </div>
                    ))
                  )}
                </div>

                <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-3 max-h-60 overflow-y-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="py-1.5 font-medium">Maç</th>
                        <th className="py-1.5 text-center font-mono text-emerald-700">1</th>
                        <th className="py-1.5 text-center font-mono text-amber-600">X</th>
                        <th className="py-1.5 text-center font-mono text-blue-600">2</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/70 tabular-nums font-mono">
                      {matchDistribution.map((row) => (
                        <tr key={row.id}>
                          <td className="py-1.5 font-sans font-medium text-slate-800 truncate max-w-[140px]">
                            {row.id}. {row.home}
                          </td>
                          <td className="py-1.5 text-center text-emerald-700 font-semibold">{row.c1}</td>
                          <td className="py-1.5 text-center text-amber-600 font-semibold">{row.cX}</td>
                          <td className="py-1.5 text-center text-blue-600 font-semibold">{row.c2}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Compact Floating Live Coupon Cost Dock */}
      {bulletinMode === 'play' && (
        <div
          role="region"
          aria-label="Anlık Kupon Bedeli Özeti"
          className="fixed bottom-15 md:bottom-3 left-3 right-3 md:left-auto md:right-5 z-30 bg-white/95 backdrop-blur-md border border-slate-200 rounded-xl shadow-lg px-3.5 py-2 flex items-center justify-between gap-3 tabular-nums"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex items-baseline gap-1.5">
              <span className="text-[11px] text-slate-500">Bedel:</span>
              <span
                className={`text-sm font-mono font-bold ${
                  stats.selectedCount === matches.length && generation.columns.length === 0
                    ? 'text-amber-600'
                    : 'text-emerald-700'
                }`}
              >
                {(stats.activeCols * unitPrice).toLocaleString('tr-TR')} TL
              </span>
            </div>

            <span className="text-slate-300">·</span>

            <div className="text-[11px] text-slate-700 truncate">
              {stats.selectedCount < matches.length ? (
                <span>
                  <strong className="font-mono text-slate-900">
                    {stats.activeCols.toLocaleString('tr-TR')}
                  </strong>{' '}
                  olası ({stats.selectedCount}/{matches.length})
                </span>
              ) : (
                <span>
                  <strong className="font-mono text-emerald-700">
                    {generation.columns.length.toLocaleString('tr-TR')}
                  </strong>{' '}
                  kolon
                  <span className="hidden sm:inline text-slate-500">
                    {' '}
                    (Ham {stats.rawCols.toLocaleString('tr-TR')})
                  </span>
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                document.getElementById('filter-console')?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 transition-colors cursor-pointer"
            >
              Filtre
            </button>
            <button
              type="button"
              disabled={generation.columns.length === 0}
              onClick={() =>
                onSaveCoupon(couponNameInput.trim() || 'Oynanan Kupon', generation.columns, true)
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white transition-colors cursor-pointer"
            >
              <CheckCircle2 className="w-3 h-3" />
              <span>Kaydet</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
