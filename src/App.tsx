import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Bot,
  CalendarDays,
  ListChecks,
  Sparkles,
  Ticket,
  Tv,
  Upload
} from 'lucide-react';
import { AiCouponTab } from './components/AiCouponTab';
import { BulletinTab } from './components/BulletinTab';
import { GeminiCouponTab } from './components/GeminiCouponTab';
import { HistoryTab } from './components/HistoryTab';
import { ImportBulletinModal, PackerModal } from './components/Modals';
import { PlayedTab } from './components/PlayedTab';
import { YoutubeTab } from './components/YoutubeTab';
import {
  createDefaultFilters,
  INITIAL_MATCHES,
  INITIAL_WEEK_NO,
  INITIAL_YOUTUBE_CHANNELS
} from './data/initialWeek21';
import { buildAiCoupon, selectAiProfile } from './engine/aiCoupon';
import {
  generateFilteredColumns,
  getBlendedWeights,
  getDefaultFavorite,
  PICK_OPTIONS
} from './engine/totoEngine';
import {
  AiCouponData,
  AiFilterProfile,
  BulletinMode,
  FilterConfig,
  FilterPreset,
  FormResult,
  GeminiCouponData,
  HistoryWeek,
  Last5Item,
  LiveMatchStatus,
  MatchItem,
  PickOption,
  PlayedCoupon,
  SystemMode,
  TabId,
  YouTubeChannel
} from './types/toto';

const STORAGE_KEYS = {
  weekNo: 'st_v3_week_no',
  matches: 'st_v3_matches',
  selections: 'st_v3_selections',
  customBanko: 'st_v3_custom_banko',
  filters: 'st_v3_filters',
  customGroup: 'st_v3_custom_group',
  presets: 'st_v3_presets',
  playedCoupons: 'st_v3_played_coupons',
  historyWeeks: 'st_v3_history_weeks',
  userNotes: 'st_v3_user_notes',
  ytChannels: 'st_v3_yt_channels',
  matchResults: 'st_v3_match_results',
  matchScores: 'st_v3_match_scores',
  aiCoupon: 'st_v3_ai_coupon',
  geminiCoupon: 'st_v3_gemini_coupon'
};

function isMatchWindowActive(
  matchList: MatchItem[],
  statuses: Record<number, LiveMatchStatus>
): boolean {
  const nowMs = Date.now();
  const trOffsetMs = 3 * 3600 * 1000;
  const trNow = new Date(nowMs + trOffsetMs);
  const year = trNow.getUTCFullYear();
  const trMonth = trNow.getUTCMonth();

  for (const m of matchList) {
    const st = statuses[m.id];
    if (st?.state === 'in') return true;
    if (st?.kickoffISO) {
      const kMs = Date.parse(st.kickoffISO);
      if (Number.isFinite(kMs) && nowMs >= kMs - 5 * 60 * 1000 && nowMs <= kMs + 145 * 60 * 1000) {
        return true;
      }
    }
    const dm = (m.date || '').match(/^(\d{2})\.(\d{2})\s+(\d{2}):(\d{2})/);
    if (dm) {
      const dd = parseInt(dm[1], 10);
      const mm = parseInt(dm[2], 10) - 1;
      const hh = parseInt(dm[3], 10);
      const min = parseInt(dm[4], 10);
      let mYear = year;
      if (mm === 0 && trMonth === 11) mYear = year + 1;
      else if (mm === 11 && trMonth === 0) mYear = year - 1;
      const kickoffTrMs = Date.UTC(mYear, mm, dd, hh, min);
      const nowTrMs = nowMs + trOffsetMs;
      if (nowTrMs >= kickoffTrMs - 5 * 60 * 1000 && nowTrMs <= kickoffTrMs + 145 * 60 * 1000) {
        return true;
      }
    }
  }
  return false;
}

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function saveJson<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

const NAV_ITEMS: { id: TabId; label: string; mobileLabel: string; icon: React.ReactNode }[] = [
  { id: 'bulletin', label: 'Bülten & Filtre', mobileLabel: 'Bülten', icon: <ListChecks className="w-4 h-4" /> },
  { id: 'ai', label: 'YZ Kupon', mobileLabel: 'YZ', icon: <Bot className="w-4 h-4" /> },
  { id: 'gemini', label: 'Gemini Kuponu', mobileLabel: 'Gemini', icon: <Sparkles className="w-4 h-4" /> },
  { id: 'youtube', label: 'YouTube', mobileLabel: 'YouTube', icon: <Tv className="w-4 h-4" /> },
  { id: 'played', label: 'Oynadıklarım', mobileLabel: 'Kuponlar', icon: <Ticket className="w-4 h-4" /> },
  { id: 'history', label: 'Geçmiş & Kasa', mobileLabel: 'Geçmiş', icon: <Archive className="w-4 h-4" /> }
];

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('bulletin');
  const [weekNo, setWeekNo] = useState<number>(() => loadJson(STORAGE_KEYS.weekNo, INITIAL_WEEK_NO));
  const [matches, setMatches] = useState<MatchItem[]>(() =>
    loadJson(STORAGE_KEYS.matches, INITIAL_MATCHES)
  );
  const matchesRef = useRef(matches);
  useEffect(() => {
    matchesRef.current = matches;
  }, [matches]);
  const [selections, setSelections] = useState<Record<number, PickOption[]>>(() =>
    loadJson(STORAGE_KEYS.selections, {})
  );
  const [expandedMatchIds, setExpandedMatchIds] = useState<Set<number>>(() => new Set([1]));
  const [bulletinMode, setBulletinMode] = useState<BulletinMode>('play');
  const [matchResults, setMatchResults] = useState<Record<number, PickOption | null>>(() =>
    loadJson(STORAGE_KEYS.matchResults, {})
  );
  const [matchScores, setMatchScores] = useState<Record<number, string>>(() =>
    loadJson(STORAGE_KEYS.matchScores, {})
  );
  const [customBanko, setCustomBanko] = useState<Record<number, PickOption>>(() =>
    loadJson(STORAGE_KEYS.customBanko, {})
  );
  const [userNotes, setUserNotes] = useState<Record<number, string>>(() =>
    loadJson(STORAGE_KEYS.userNotes, {})
  );
  const unitPrice = 10;
  const [liveStatuses, setLiveStatuses] = useState<Record<number, LiveMatchStatus>>({});
  const [lastLiveSyncISO, setLastLiveSyncISO] = useState<string | null>(null);
  const [hasLiveMatch, setHasLiveMatch] = useState(false);
  const [filters, setFilters] = useState<FilterConfig>(() =>
    loadJson(STORAGE_KEYS.filters, createDefaultFilters(INITIAL_MATCHES))
  );
  const [systemMode, setSystemMode] = useState<SystemMode>('exact');
  const [customGroupIds, setCustomGroupIds] = useState<Set<number>>(() => {
    const arr = loadJson<number[]>(STORAGE_KEYS.customGroup, [4, 8, 9, 10]);
    return new Set(arr);
  });
  const [customPresets, setCustomPresets] = useState<FilterPreset[]>(() =>
    loadJson(STORAGE_KEYS.presets, [])
  );
  const [ytChannels, setYtChannels] = useState<YouTubeChannel[]>(() =>
    loadJson(STORAGE_KEYS.ytChannels, INITIAL_YOUTUBE_CHANNELS)
  );
  const [playedCoupons, setPlayedCoupons] = useState<PlayedCoupon[]>(() =>
    loadJson(STORAGE_KEYS.playedCoupons, [])
  );
  const [activePlayedCouponId, setActivePlayedCouponId] = useState<string>('all_played');
  const [historyWeeks, setHistoryWeeks] = useState<HistoryWeek[]>(() =>
    loadJson(STORAGE_KEYS.historyWeeks, [])
  );
  const [aiCoupon, setAiCoupon] = useState<AiCouponData>(() =>
    loadJson(STORAGE_KEYS.aiCoupon, {
      selections: {},
      columns: [],
      unitPrice: 10,
      minTL: 300,
      maxTL: 400,
      strategy: 'balanced'
    })
  );
  const [geminiCoupon, setGeminiCoupon] = useState<GeminiCouponData | null>(() =>
    loadJson<GeminiCouponData | null>(STORAGE_KEYS.geminiCoupon, null)
  );

  // Modals & UI feedback
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [heroImgError, setHeroImgError] = useState(false);
  const [packerState, setPackerState] = useState<{
    open: boolean;
    couponId: string;
    couponName: string;
    columns: PickOption[][];
    unitPrice: number;
  }>({
    open: false,
    couponId: 'current',
    couponName: '',
    columns: [],
    unitPrice: 10
  });

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 3200);
    return () => clearTimeout(t);
  }, [toastMsg]);

  // Persist slices cleanly
  useEffect(() => saveJson(STORAGE_KEYS.weekNo, weekNo), [weekNo]);
  useEffect(() => saveJson(STORAGE_KEYS.matches, matches), [matches]);
  useEffect(() => saveJson(STORAGE_KEYS.selections, selections), [selections]);
  useEffect(() => saveJson(STORAGE_KEYS.customBanko, customBanko), [customBanko]);
  useEffect(() => saveJson(STORAGE_KEYS.filters, filters), [filters]);
  useEffect(() => saveJson(STORAGE_KEYS.customGroup, Array.from(customGroupIds)), [customGroupIds]);
  useEffect(() => saveJson(STORAGE_KEYS.presets, customPresets), [customPresets]);
  useEffect(() => saveJson(STORAGE_KEYS.playedCoupons, playedCoupons), [playedCoupons]);
  useEffect(() => saveJson(STORAGE_KEYS.historyWeeks, historyWeeks), [historyWeeks]);
  useEffect(() => saveJson(STORAGE_KEYS.userNotes, userNotes), [userNotes]);
  useEffect(() => saveJson(STORAGE_KEYS.ytChannels, ytChannels), [ytChannels]);
  useEffect(() => saveJson(STORAGE_KEYS.matchResults, matchResults), [matchResults]);
  useEffect(() => saveJson(STORAGE_KEYS.matchScores, matchScores), [matchScores]);
  useEffect(() => saveJson(STORAGE_KEYS.aiCoupon, aiCoupon), [aiCoupon]);
  useEffect(() => saveJson(STORAGE_KEYS.geminiCoupon, geminiCoupon), [geminiCoupon]);

  const excludedColumnKeys = useMemo(() => {
    const set = new Set<string>();
    playedCoupons.forEach((cp) => {
      if (!cp.isPlayed) return;
      cp.columns.forEach((col) => set.add(col.join('')));
    });
    return set;
  }, [playedCoupons]);

  // Live, pure branch-and-bound calculation (no stale state, no noisy toasts)
  const generation = useMemo(() => {
    return generateFilteredColumns({
      matches,
      selections,
      filters,
      customBanko,
      customGroupIds,
      systemMode,
      ytChannels,
      geminiCoupon,
      excludedColumnKeys
    });
  }, [
    matches,
    selections,
    filters,
    customBanko,
    customGroupIds,
    systemMode,
    ytChannels,
    geminiCoupon,
    excludedColumnKeys
  ]);

  // Compute AI coupon (with all 3 filter options & applied filters) on initial load if empty or missing metadata
  useEffect(() => {
    if (
      (aiCoupon.columns.length === 0 ||
        !aiCoupon.stats ||
        !aiCoupon.variants ||
        !aiCoupon.variants.g14 ||
        !aiCoupon.variants.g13 ||
        !aiCoupon.variants.g12 ||
        !aiCoupon.appliedFilters ||
        !aiCoupon.systemMode) &&
      matches.length === 15
    ) {
      const generated = buildAiCoupon({
        matches,
        ytChannels,
        geminiCoupon,
        unitPrice,
        minTL: aiCoupon.minTL || 300,
        maxTL: aiCoupon.maxTL || 400,
        strategy: aiCoupon.strategy || 'balanced',
        preferredProfile: aiCoupon.activeProfile || 'wide'
      });
      setAiCoupon(generated);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep AI coupon synced with latest Gemini coupon picks (40% Gemini weighting)
  const geminiPicksSignature = useMemo(() => {
    if (!geminiCoupon) return '';
    return geminiCoupon.matches
      .map((m) => `${m.id}:${m.home}|${m.away}:${(geminiCoupon.selections[m.id] ?? m.picks).join('')}`)
      .join(';');
  }, [geminiCoupon]);

  const prevGeminiSigRef = useRef<string | null>(null);
  useEffect(() => {
    if (prevGeminiSigRef.current === null) {
      prevGeminiSigRef.current = geminiPicksSignature;
      return;
    }
    if (prevGeminiSigRef.current === geminiPicksSignature) return;
    prevGeminiSigRef.current = geminiPicksSignature;

    if (matches.length === 15) {
      const synced = buildAiCoupon({
        matches,
        ytChannels,
        geminiCoupon,
        unitPrice,
        minTL: aiCoupon.minTL || 300,
        maxTL: aiCoupon.maxTL || 400,
        strategy: aiCoupon.strategy || 'balanced',
        preferredProfile: aiCoupon.activeProfile || 'wide'
      });
      setAiCoupon(synced);
    }
  }, [
    geminiPicksSignature,
    matches,
    ytChannels,
    geminiCoupon,
    unitPrice,
    aiCoupon.minTL,
    aiCoupon.maxTL,
    aiCoupon.strategy,
    aiCoupon.activeProfile
  ]);

  // Handlers
  const handleTogglePick = useCallback((matchId: number, opt: PickOption) => {
    setSelections((prev) => {
      const current = prev[matchId] ?? [];
      const exists = current.includes(opt);
      const nextArr = exists
        ? current.filter((x) => x !== opt)
        : PICK_OPTIONS.filter((o) => o === opt || current.includes(o));
      return { ...prev, [matchId]: nextArr };
    });
  }, []);

  const handleSetAllFavorites = useCallback(() => {
    const next: Record<number, PickOption[]> = {};
    matches.forEach((m) => {
      next[m.id] = [getDefaultFavorite(m)];
    });
    setSelections(next);
    showToast('Tüm maçlar için halkoyu favorileri seçildi.');
  }, [matches, showToast]);

  const handleSetSmartValuePicks = useCallback(() => {
    const next: Record<number, PickOption[]> = {};
    const scored = matches.map((m) => {
      const bw = getBlendedWeights(m, ytChannels, geminiCoupon);
      const sorted = (
        [
          ['1', bw.weights['1']],
          ['X', bw.weights.X],
          ['2', bw.weights['2']]
        ] as [PickOption, number][]
      ).sort((a, b) => b[1] - a[1]);
      return { id: m.id, sorted, margin: sorted[0][1] - sorted[1][1] };
    });

    const byUncertainty = [...scored].sort((a, b) => a.margin - b.margin);
    const closedSet = new Set(byUncertainty.slice(0, 1).map((x) => x.id));
    const doubleSet = new Set(byUncertainty.slice(1, 6).map((x) => x.id));

    scored.forEach((item) => {
      if (closedSet.has(item.id)) {
        next[item.id] = ['1', 'X', '2'];
      } else if (doubleSet.has(item.id)) {
        next[item.id] = PICK_OPTIONS.filter(
          (o) => o === item.sorted[0][0] || o === item.sorted[1][0]
        );
      } else {
        next[item.id] = [item.sorted[0][0]];
      }
    });

    setSelections(next);
    showToast('Karma model ağırlığına göre 1 kapalı + 5 çifte + 9 banko dolduruldu.');
  }, [matches, ytChannels, geminiCoupon, showToast]);

  const handleClearSelections = useCallback(() => {
    setSelections({});
    showToast('Tüm kupon tercihleri temizlendi.');
  }, [showToast]);

  const handleToggleCustomBanko = useCallback((matchId: number, opt: PickOption) => {
    setCustomBanko((prev) => {
      const m = matches.find((x) => x.id === matchId);
      const def = m ? getDefaultFavorite(m) : '1';
      if (opt === def) {
        const copy = { ...prev };
        delete copy[matchId];
        return copy;
      }
      return { ...prev, [matchId]: opt };
    });
  }, [matches]);

  const handleApplyPreset = useCallback(
    (preset: FilterPreset) => {
      setFilters((prev) => ({
        ...prev,
        totalSurpMin: preset.totalSurpMin,
        totalSurpMax: preset.totalSurpMax,
        drawMin: preset.drawMin,
        drawMax: preset.drawMax,
        upsetMin: preset.upsetMin,
        upsetMax: preset.upsetMax
      }));
      showToast(`"${preset.name}" şablonu uygulandı.`);
    },
    [showToast]
  );

  const handleSavePreset = useCallback(() => {
    const newPreset: FilterPreset = {
      id: `pr_${Date.now()}`,
      name: `Özel (${filters.totalSurpMin}–${filters.totalSurpMax} Sürpriz)`,
      totalSurpMin: filters.totalSurpMin,
      totalSurpMax: filters.totalSurpMax,
      drawMin: filters.drawMin,
      drawMax: filters.drawMax,
      upsetMin: filters.upsetMin,
      upsetMax: filters.upsetMax
    };
    setCustomPresets((prev) => [...prev, newPreset]);
    showToast('Mevcut filtre aralığı şablon olarak kaydedildi.');
  }, [filters, showToast]);

  const handleRunGenerate = useCallback(() => {
    const missing = matches.find((m) => (selections[m.id] ?? []).length === 0);
    if (missing) {
      showToast(`Önce ${missing.id}. maç (${missing.home} – ${missing.away}) için tercih yapın.`);
      return;
    }
    showToast(
      `${generation.columns.length.toLocaleString('tr-TR')} adet kolon ${generation.durationMs} ms içinde hazırlandı.`
    );
  }, [matches, selections, generation, showToast]);

  const handleSaveCoupon = useCallback(
    (sourceName: string, cols: PickOption[][], isPlayed: boolean) => {
      if (!cols || cols.length === 0) {
        showToast('Kaydedilecek kolon bulunamadı. Önce 15 maçı seçip filtreleyin.');
        return;
      }
      const cleanName = sourceName.trim() || (isPlayed ? 'Oynanan Kupon' : 'Taslak Kupon');
      const now = new Date();
      const id = `cp_${Date.now()}`;
      const newCoupon: PlayedCoupon = {
        id,
        name: `${cleanName} (${cols.length} Kolon · ${(cols.length * unitPrice).toLocaleString('tr-TR')} TL)`,
        createdAt: now.toLocaleString('tr-TR'),
        createdAtISO: now.toISOString(),
        unitPrice,
        isPlayed,
        columns: cols.map((c) => [...c])
      };
      setPlayedCoupons((prev) => [newCoupon, ...prev]);
      setActivePlayedCouponId(id);
      showToast(
        isPlayed
          ? `"${cleanName}" oynanan kuponlara kaydedildi.`
          : `"${cleanName}" taslak olarak kaydedildi.`
      );
    },
    [unitPrice, showToast]
  );

  const handleGenerateAi = useCallback(
    (
      minTL: number,
      maxTL: number,
      strategy: 'balanced' | 'safe' | 'contrarian',
      preferredProfile?: AiFilterProfile
    ) => {
      const nextAi = buildAiCoupon({
        matches,
        ytChannels,
        geminiCoupon,
        unitPrice,
        minTL,
        maxTL,
        strategy,
        preferredProfile: preferredProfile || aiCoupon.activeProfile || 'wide'
      });
      setAiCoupon(nextAi);
      showToast(
        `YZ 3 filtreli + 3 garantili kupon hazırladı (seçili: ${nextAi.columns.length} kolon · ${(nextAi.columns.length * unitPrice).toLocaleString('tr-TR')} TL).`
      );
    },
    [matches, ytChannels, geminiCoupon, unitPrice, aiCoupon.activeProfile, showToast]
  );

  const handleSelectAiProfile = useCallback(
    (profile: AiFilterProfile) => {
      setAiCoupon((prev) => selectAiProfile(prev, profile));
    },
    []
  );

  const handleLoadAiToBulletin = useCallback(() => {
    if (Object.keys(aiCoupon.selections).length === 0) {
      showToast('Önce YZ kuponunu oluşturun.');
      return;
    }
    const activeVariant = aiCoupon.activeProfile ? aiCoupon.variants?.[aiCoupon.activeProfile] : undefined;
    const filtersToApply = aiCoupon.appliedFilters ?? activeVariant?.appliedFilters;
    const groupToApply = aiCoupon.customGroupIds ?? activeVariant?.customGroupIds;
    const modeToApply = aiCoupon.systemMode ?? activeVariant?.systemMode ?? 'exact';

    setSelections(aiCoupon.selections);
    if (filtersToApply) {
      setFilters({ ...filtersToApply });
    }
    if (groupToApply) {
      setCustomGroupIds(new Set(groupToApply));
    }
    setCustomBanko({});
    setSystemMode(modeToApply);
    setActiveTab('bulletin');
    showToast('YZ tercihleri, filtreleri ve sistem modu bültene aktarıldı.');
  }, [
    aiCoupon.selections,
    aiCoupon.activeProfile,
    aiCoupon.variants,
    aiCoupon.appliedFilters,
    aiCoupon.systemMode,
    aiCoupon.customGroupIds,
    showToast
  ]);

  const handleApplyYtConsensus = useCallback(() => {
    const next: Record<number, PickOption[]> = {};
    matches.forEach((m) => {
      const counts: Record<PickOption, number> = { '1': 0, X: 0, '2': 0 };
      let voters = 0;
      ytChannels.forEach((ch) => {
        const arr = ch.picks[m.id] ?? [];
        if (arr.length > 0) {
          voters++;
          arr.forEach((o) => {
            counts[o]++;
          });
        }
      });

      if (voters === 0) {
        next[m.id] = [getDefaultFavorite(m)];
      } else {
        const sorted = PICK_OPTIONS.map((o) => [o, counts[o]] as [PickOption, number]).sort(
          (a, b) => b[1] - a[1]
        );
        const picks = sorted.filter((x) => x[1] > 0).slice(0, 2).map((x) => x[0]);
        next[m.id] = picks.length > 0 ? picks : [getDefaultFavorite(m)];
      }
    });
    setSelections(next);
    setActiveTab('bulletin');
    showToast('YouTube kanallarının ortak görüşü bültene yüklendi.');
  }, [matches, ytChannels, showToast]);

  const handleDedupeCoupons = useCallback(
    (onlyPlayed: boolean) => {
      const seen = new Set<string>();
      let removed = 0;
      let savedTl = 0;

      setPlayedCoupons((prev) => {
        // Keep oldest coupons intact, deduplicate newer ones in reverse scan
        const copy = [...prev];
        for (let i = copy.length - 1; i >= 0; i--) {
          const cp = copy[i];
          if (onlyPlayed && !cp.isPlayed) continue;
          const uniqueCols: PickOption[][] = [];
          cp.columns.forEach((col) => {
            const key = col.join('');
            if (seen.has(key)) {
              removed++;
              savedTl += cp.unitPrice || 10;
            } else {
              seen.add(key);
              uniqueCols.push(col);
            }
          });
          if (uniqueCols.length !== cp.columns.length) {
            const baseLabel = cp.name.replace(/\s*\(.*?\)\s*$/, '');
            copy[i] = {
              ...cp,
              columns: uniqueCols,
              name: `${baseLabel} (${uniqueCols.length} Kolon · ${(uniqueCols.length * (cp.unitPrice || 10)).toLocaleString('tr-TR')} TL)`
            };
          }
        }
        return copy.filter((cp) => cp.columns.length > 0);
      });

      showToast(
        removed > 0
          ? `${removed} adet çakışan kolon temizlendi (${savedTl.toLocaleString('tr-TR')} TL tasarruf).`
          : 'Çakışan kolon bulunmadı, tüm kolonlar benzersiz.'
      );
    },
    [showToast]
  );

  const handleArchiveWeek = useCallback(
    (cols: PickOption[][], uPrice: number, isPlayed: boolean) => {
      const playedMatches = matches.filter((m) => !!matchResults[m.id]).length;
      if (playedMatches === 0) {
        showToast('Arşivlemek için önce Canlı Takip modundan en az bir maç sonucu girin.');
        return;
      }
      if (!cols || cols.length === 0) {
        showToast('Arşivlenecek kolon bulunamadı.');
        return;
      }

      let bestHit = 0;
      const colSummaries = cols.map((col) => {
        let hits = 0;
        for (let i = 0; i < matches.length; i++) {
          if (matchResults[matches[i].id] && col[i] === matchResults[matches[i].id]) hits++;
        }
        if (hits > bestHit) bestHit = hits;
        return { col: col.join('-'), hits };
      });

      const now = new Date();
      const entry: HistoryWeek = {
        id: `wk_${Date.now()}`,
        title: `${weekNo}. Hafta Kuponu (${now.toLocaleDateString('tr-TR')})`,
        createdAtISO: now.toISOString(),
        playedMatches,
        totalColumns: cols.length,
        costTl: cols.length * uPrice,
        wonTl: 0,
        isPlayed,
        bestHit,
        summary15: colSummaries.filter((x) => x.hits === 15).length,
        summary14: colSummaries.filter((x) => x.hits === 14).length,
        summary13: colSummaries.filter((x) => x.hits === 13).length,
        summary12: colSummaries.filter((x) => x.hits === 12).length,
        topColumns: colSummaries.sort((a, b) => b.hits - a.hits).slice(0, 10)
      };

      setHistoryWeeks((prev) => [entry, ...prev]);
      setActiveTab('history');
      showToast('Hafta geçmiş arşive eklendi.');
    },
    [matches, matchResults, weekNo, showToast]
  );

  const warmupRetryRef = useRef<number | null>(null);
  const warmupCountRef = useRef(0);

  const applyAutoData = useCallback(async () => {
    try {
      const res = await fetch('/api/auto-data');
      if (!res.ok) return;
      const payload = await res.json();
      const data = payload?.bulletin;
      const intelItems: Array<{
        id: number;
        missingHome?: string;
        missingAway?: string;
        lineupHome?: string;
        lineupAway?: string;
        highlight?: string;
        formHome?: FormResult[];
        formAway?: FormResult[];
        last5Home?: Last5Item[];
        last5Away?: Last5Item[];
        standingsHome?: string;
        standingsAway?: string;
        sources?: { title: string; uri: string }[];
        provider?: 'multi-source' | 'gemini-search' | 'fallback';
      }> = Array.isArray(payload?.intel?.items) ? payload.intel.items : [];
      const intelStamp: string | undefined = payload?.intel?.updatedAtISO || undefined;

      const intelMap = new Map(intelItems.map((it) => [it.id, it]));

      if (data && Array.isArray(data.matches) && data.matches.length === 15) {
        const nextMatches: MatchItem[] = data.matches.map((srv: Partial<MatchItem>, idx: number) => {
          const base = INITIAL_MATCHES[idx];
          const id = srv.id ?? idx + 1;
          const intel = intelMap.get(id);
          const srvMissingHome =
            srv.missing?.home && !srv.missing.home.toLowerCase().includes('google aramasıyla doldurulur')
              ? srv.missing.home
              : '';
          const srvMissingAway =
            srv.missing?.away && !srv.missing.away.toLowerCase().includes('google aramasıyla doldurulur')
              ? srv.missing.away
              : '';
          const baseHighlights =
            srv.highlights && srv.highlights.length > 0 ? srv.highlights : base?.highlights ?? [];
          const nextHighlights = baseHighlights;

          const srvStandings =
            srv.standings && (srv.standings.home || srv.standings.away)
              ? srv.standings
              : base?.standings ?? { home: '', away: '' };
          const standings = {
            home: intel?.standingsHome || srvStandings.home || '',
            away: intel?.standingsAway || srvStandings.away || ''
          };

          const srvForm =
            srv.form && (srv.form.home?.length || srv.form.away?.length)
              ? srv.form
              : base?.form ?? { home: [], away: [] };
          const form = {
            home: intel?.formHome?.length ? intel.formHome : srvForm.home,
            away: intel?.formAway?.length ? intel.formAway : srvForm.away
          };

          const baseLast5 =
            srv.last5 && Object.keys(srv.last5).length > 0 ? srv.last5 : base?.last5;
          const last5 =
            intel?.last5Home?.length || intel?.last5Away?.length
              ? {
                  home: intel?.last5Home?.length ? intel.last5Home : baseLast5?.home,
                  away: intel?.last5Away?.length ? intel.last5Away : baseLast5?.away
                }
              : baseLast5;

          return {
            id,
            league: (srv.league === 'TR' || srv.league === 'EU' ? srv.league : base?.league) ?? 'EU',
            date: srv.date || base?.date || '',
            home: srv.home || base?.home || '',
            away: srv.away || base?.away || '',
            pct: srv.pct || base?.pct || { '1': 40, X: 30, '2': 30 },
            standings,
            form,
            last5,
            highlights: nextHighlights,
            missing: {
              home: intel?.missingHome || srvMissingHome,
              away: intel?.missingAway || srvMissingAway
            },
            lineups:
              intel?.lineupHome || intel?.lineupAway
                ? { home: intel.lineupHome || '', away: intel.lineupAway || '' }
                : undefined,
            intelUpdatedAt: intelStamp,
            intelSources: intel?.sources,
            intelProvider: intel?.provider,
            note: srv.note && srv.note !== 'Yeni hafta bülteni.' ? srv.note : base?.note ?? '',
            live_score: srv.live_score,
            live_result: srv.live_result
          };
        });

        setMatches((prev) => {
          const oldKey = prev.map((m) => `${m.home}|${m.away}`).join(',');
          const newKey = nextMatches.map((m) => `${m.home}|${m.away}`).join(',');
          if (oldKey !== newKey) {
            return nextMatches;
          }
          return nextMatches.map((nm, i) => {
            const oldM = prev[i];
            if (!oldM) return nm;
            const keepLocalIntel =
              oldM.intelUpdatedAt && (!intelStamp || oldM.intelUpdatedAt >= intelStamp);
            return keepLocalIntel
              ? {
                  ...nm,
                  missing: oldM.missing,
                  lineups: oldM.lineups,
                  highlights: oldM.highlights,
                  intelUpdatedAt: oldM.intelUpdatedAt,
                  intelSources: oldM.intelSources,
                  intelProvider: oldM.intelProvider
                }
              : nm;
          });
        });

        const oldKey = matchesRef.current.map((m) => `${m.home}|${m.away}`).join(',');
        const newKey = nextMatches.map((m) => `${m.home}|${m.away}`).join(',');
        if (oldKey === newKey) {
          const resUpdates: Record<number, PickOption | null> = {};
          const scoreUpdates: Record<number, string> = {};
          nextMatches.forEach((m) => {
            if (m.live_result) resUpdates[m.id] = m.live_result;
            if (m.live_score) scoreUpdates[m.id] = m.live_score;
          });
          if (Object.keys(resUpdates).length > 0) {
            setMatchResults((prev) => ({ ...prev, ...resUpdates }));
          }
          if (Object.keys(scoreUpdates).length > 0) {
            setMatchScores((prev) => ({ ...prev, ...scoreUpdates }));
          }
        } else {
          setSelections({});
          setMatchResults({});
          setMatchScores({});
          setFilters(createDefaultFilters(nextMatches));
        }

        if (data.week) setWeekNo(data.week);
      }

      if (Array.isArray(data?.youtube_channels) && data.youtube_channels.length > 0) {
        setYtChannels(
          data.youtube_channels.map((ch: Partial<YouTubeChannel>, i: number) => ({
            id: ch.id ?? i + 1,
            name: ch.name ?? `Kanal ${i + 1}`,
            handle: ch.handle,
            url: ch.url ?? '',
            videoUrl: ch.videoUrl || ch.url || '',
            summary: ch.summary ?? '',
            picks: ch.picks ?? {},
            comments: ch.comments ?? {},
            video_id: ch.video_id
          }))
        );
      }

      // If server just started warming up intel cache, poll once more in 5s
      if (payload?.intel?.pending && intelItems.length === 0 && warmupCountRef.current < 5) {
        warmupCountRef.current += 1;
        if (warmupRetryRef.current) window.clearTimeout(warmupRetryRef.current);
        warmupRetryRef.current = window.setTimeout(() => {
          void applyAutoData();
        }, 5000);
      } else if (intelItems.length > 0) {
        warmupCountRef.current = 0;
      }
    } catch {
      // Keep local data silently if automatic background sync fails
    }
  }, []);

  const liveInFlightRef = useRef(false);

  const syncLiveScores = useCallback(async () => {
    if (liveInFlightRef.current || matchesRef.current.length === 0) return;
    liveInFlightRef.current = true;
    try {
      const res = await fetch('/api/live-scores', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          matches: matchesRef.current.map((m) => ({
            id: m.id,
            home: m.home,
            away: m.away,
            date: m.date,
            league: m.league
          }))
        })
      });
      if (!res.ok) return;
      const payload = (await res.json()) as {
        items?: Array<{
          id: number;
          score: string;
          result: PickOption | null;
          state: 'pre' | 'in' | 'post';
          statusLabel: string;
          kickoffISO?: string;
        }>;
        hasLive?: boolean;
        updatedAtISO?: string;
      };
      if (!Array.isArray(payload.items)) return;

      const statusNext: Record<number, LiveMatchStatus> = {};
      const resultPatch: Record<number, PickOption | null> = {};
      const scorePatch: Record<number, string> = {};

      for (const it of payload.items) {
        statusNext[it.id] = {
          state: it.state,
          label: it.statusLabel || '',
          kickoffISO: it.kickoffISO
        };
        if (it.state === 'in' || it.state === 'post') {
          if (it.result) resultPatch[it.id] = it.result;
          if (it.score) scorePatch[it.id] = it.score;
        }
      }

      setLiveStatuses(statusNext);
      if (Object.keys(resultPatch).length > 0) {
        setMatchResults((prev) => ({ ...prev, ...resultPatch }));
      }
      if (Object.keys(scorePatch).length > 0) {
        setMatchScores((prev) => ({ ...prev, ...scorePatch }));
      }
      setHasLiveMatch(Boolean(payload.hasLive));
      setLastLiveSyncISO(payload.updatedAtISO || new Date().toISOString());
    } catch {
      // keep existing live scores silently on transient network failures
    } finally {
      liveInFlightRef.current = false;
    }
  }, []);

  // Automatic scheduled bulletin & intel sync on load and every 15 minutes
  useEffect(() => {
    void applyAutoData();
    const timer = setInterval(() => {
      void applyAutoData();
    }, 15 * 60 * 1000);
    return () => {
      clearInterval(timer);
      if (warmupRetryRef.current) window.clearTimeout(warmupRetryRef.current);
    };
  }, [applyAutoData]);

  // Automatic live score polling: 30s during active match hours / live games, 3m when idle
  const inLiveWindow = useMemo(
    () => hasLiveMatch || isMatchWindowActive(matches, liveStatuses),
    [hasLiveMatch, matches, liveStatuses]
  );

  useEffect(() => {
    void syncLiveScores();
  }, [syncLiveScores, activeTab, bulletinMode]);

  useEffect(() => {
    const intervalMs = inLiveWindow ? 30_000 : 180_000;
    const timer = setInterval(() => {
      void syncLiveScores();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [syncLiveScores, inLiveWindow]);

  const handleUpdateSquadInfo = useCallback(
    (
      matchId: number,
      patch: { missingHome: string; missingAway: string; lineupHome: string; lineupAway: string }
    ) => {
      setMatches((prev) =>
        prev.map((m) =>
          m.id === matchId
            ? {
                ...m,
                missing: {
                  home: patch.missingHome,
                  away: patch.missingAway
                },
                lineups: {
                  home: patch.lineupHome,
                  away: patch.lineupAway
                },
                intelUpdatedAt: new Date().toISOString()
              }
            : m
        )
      );
      showToast('Kadro ve sakatlık bilgisi güncellendi.');
    },
    [showToast]
  );

  const [refreshingMatchId, setRefreshingMatchId] = useState<number | null>(null);

  const handleRefreshMatchIntel = useCallback(
    async (match: MatchItem) => {
      setRefreshingMatchId(match.id);
      try {
        const res = await fetch('/api/intel/refresh-match', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: match.id,
            home: match.home,
            away: match.away,
            date: match.date,
            league: match.league
          })
        });
        if (!res.ok) {
          showToast('Maç sakatlık verisi yenilenemedi.');
          return;
        }
        const payload = (await res.json()) as {
          item?: {
            missingHome?: string;
            missingAway?: string;
            lineupHome?: string;
            lineupAway?: string;
            formHome?: FormResult[];
            formAway?: FormResult[];
            last5Home?: Last5Item[];
            last5Away?: Last5Item[];
            standingsHome?: string;
            standingsAway?: string;
            sources?: { title: string; uri: string }[];
            provider?: 'multi-source' | 'gemini-search' | 'fallback';
          };
          updatedAtISO?: string;
          warning?: string;
        };
        const item = payload?.item;
        if (!item) return;

        setMatches((prev) =>
          prev.map((m) =>
            m.id === match.id
              ? {
                  ...m,
                  missing: {
                    home: item.missingHome !== undefined ? item.missingHome : m.missing.home,
                    away: item.missingAway !== undefined ? item.missingAway : m.missing.away
                  },
                  lineups:
                    item.lineupHome || item.lineupAway
                      ? {
                          home: item.lineupHome || m.lineups?.home || '',
                          away: item.lineupAway || m.lineups?.away || ''
                        }
                      : m.lineups,
                  form: {
                    home: item.formHome?.length ? item.formHome : m.form.home,
                    away: item.formAway?.length ? item.formAway : m.form.away
                  },
                  last5:
                    item.last5Home?.length || item.last5Away?.length
                      ? {
                          home: item.last5Home?.length ? item.last5Home : m.last5?.home,
                          away: item.last5Away?.length ? item.last5Away : m.last5?.away
                        }
                      : m.last5,
                  standings: {
                    home: item.standingsHome || m.standings.home,
                    away: item.standingsAway || m.standings.away
                  },
                  intelUpdatedAt: payload.updatedAtISO || new Date().toISOString(),
                  intelSources: item.sources,
                  intelProvider: item.provider
                }
              : m
          )
        );
        if (payload.warning) {
          showToast(payload.warning);
        } else {
          showToast(`${match.home} – ${match.away} kadro ve eksik verileri güncellendi.`);
        }
      } catch {
        showToast('Maç verisi yenilenirken bağlantı hatası oluştu.');
      } finally {
        setRefreshingMatchId((curr) => (curr === match.id ? null : curr));
      }
    },
    [showToast]
  );

  const [isSyncingApiFootball, setIsSyncingApiFootball] = useState(false);

  const handleSyncApiFootballBulletin = useCallback(async () => {
    setIsSyncingApiFootball(true);
    try {
      const res = await fetch('/api/intel/scan-injuries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          matches: matchesRef.current.map((m) => ({
            id: m.id,
            home: m.home,
            away: m.away,
            date: m.date,
            league: m.league
          }))
        })
      });
      const payload = (await res.json()) as {
        message?: string;
        error?: string;
        updatedAtISO?: string;
        items?: Array<{
          id: number;
          missingHome?: string;
          missingAway?: string;
          lineupHome?: string;
          lineupAway?: string;
          formHome?: FormResult[];
          formAway?: FormResult[];
          last5Home?: Last5Item[];
          last5Away?: Last5Item[];
          standingsHome?: string;
          standingsAway?: string;
          sources?: { title: string; uri: string }[];
          provider?: 'multi-source' | 'gemini-search' | 'fallback';
        }>;
      };
      if (!res.ok) {
        showToast(payload?.error || 'Sakatlık taraması başarısız oldu.');
        return;
      }
      if (Array.isArray(payload.items) && payload.items.length > 0) {
        const intelMap = new Map(payload.items.map((it) => [it.id, it]));
        const stamp = payload.updatedAtISO || new Date().toISOString();
        setMatches((prev) =>
          prev.map((m) => {
            const it = intelMap.get(m.id);
            if (!it) return m;
            return {
              ...m,
              missing: {
                home: it.missingHome !== undefined ? it.missingHome : m.missing.home,
                away: it.missingAway !== undefined ? it.missingAway : m.missing.away
              },
              lineups:
                it.lineupHome || it.lineupAway
                  ? {
                      home: it.lineupHome || m.lineups?.home || '',
                      away: it.lineupAway || m.lineups?.away || ''
                    }
                  : m.lineups,
              form: {
                home: it.formHome?.length ? it.formHome : m.form.home,
                away: it.formAway?.length ? it.formAway : m.form.away
              },
              last5:
                it.last5Home?.length || it.last5Away?.length
                  ? {
                      home: it.last5Home?.length ? it.last5Home : m.last5?.home,
                      away: it.last5Away?.length ? it.last5Away : m.last5?.away
                    }
                  : m.last5,
              standings: {
                home: it.standingsHome || m.standings.home,
                away: it.standingsAway || m.standings.away
              },
              intelUpdatedAt: stamp,
              intelSources: it.sources,
              intelProvider: it.provider
            };
          })
        );
      }
      showToast(payload.message || 'Web sakatlık taraması tamamlandı.');
    } catch {
      showToast('Web sakatlık taraması sırasında bağlantı hatası oluştu.');
    } finally {
      setIsSyncingApiFootball(false);
    }
  }, [showToast]);

  const dateSpan = useMemo(() => {
    const ds = matches
      .map((m) => (m.date || '').slice(0, 5))
      .filter((d) => /^\d\d\.\d\d$/.test(d))
      .sort((a, b) => (a.slice(3) + a.slice(0, 2) < b.slice(3) + b.slice(0, 2) ? -1 : 1));
    return ds.length > 0 ? `${ds[0]} – ${ds[ds.length - 1]}` : 'Hafta Programı';
  }, [matches]);

  return (
    <div
      className={`min-h-screen bg-[#f4f7f5] text-slate-900 ${
        activeTab === 'bulletin' && bulletinMode === 'play'
          ? 'pb-28 md:pb-16'
          : 'pb-20 md:pb-10'
      }`}
    >
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200/90 shadow-xs">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('bulletin');
            }}
            className="text-lg font-display font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Spor Toto <span className="text-emerald-600">Analiz</span>
          </a>

          {/* Zone 2: Concise Single-line Nav Links */}
          <nav className="hidden md:flex items-center gap-4 lg:gap-5" aria-label="Ana Menü">
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`py-5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'text-emerald-700 font-semibold border-emerald-600'
                      : 'text-slate-600 border-transparent hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 Primary CTA Action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => {
                handleGenerateAi(aiCoupon.minTL || 300, aiCoupon.maxTL || 400, aiCoupon.strategy || 'balanced');
                setActiveTab('ai');
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Bot className="w-3.5 h-3.5" />
              <span>YZ Kuponu Hazırla</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main id="top" className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Vibrant Daylight Matchday Hero Banner */}
        <section className="relative rounded-2xl border border-emerald-200/80 overflow-hidden bg-emerald-900 shadow-sm">
          {!heroImgError && (
            <img
              src="/src/assets/images/hero_sunny_stadium_1796651451260.jpg"
              alt="Güneşli modern futbol stadyumu ve yeşil saha"
              referrerPolicy="no-referrer"
              onError={() => setHeroImgError(true)}
              className="absolute inset-0 w-full h-full object-cover opacity-80"
            />
          )}
          <div className="relative bg-gradient-to-r from-emerald-950/90 via-slate-900/75 to-emerald-900/40 px-5 py-6 sm:px-7 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="text-xs text-emerald-200 font-medium flex items-center gap-2 tabular-nums">
                <CalendarDays className="w-3.5 h-3.5 text-emerald-300" />
                <span>{weekNo}. Hafta</span>
                <span aria-hidden="true">·</span>
                <span>{dateSpan}</span>
                <span aria-hidden="true">·</span>
                <span>Kolon Bedeli: {unitPrice} TL</span>
              </div>
              <h1 className="text-xl sm:text-2xl font-display font-bold text-white text-balance">
                15 Maçlık Program, Garantili İndirgeme ve Kupon Takibi
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-white hover:bg-emerald-50 text-slate-900 border border-white/50 shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-emerald-600" />
                <span>Bülten Yükle</span>
              </button>
            </div>
          </div>
        </section>

        {/* Active Tab View */}
        {activeTab === 'bulletin' && (
          <BulletinTab
            weekNo={weekNo}
            matches={matches}
            selections={selections}
            expandedMatchIds={expandedMatchIds}
            onToggleExpandMatch={(id) =>
              setExpandedMatchIds((prev) => {
                const next = new Set(prev);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              })
            }
            onClearExpandedMatches={() => setExpandedMatchIds(new Set())}
            onTogglePick={handleTogglePick}
            onSetAllFavorites={handleSetAllFavorites}
            onSetSmartValuePicks={handleSetSmartValuePicks}
            onClearSelections={handleClearSelections}
            bulletinMode={bulletinMode}
            onChangeBulletinMode={setBulletinMode}
            matchResults={matchResults}
            matchScores={matchScores}
            onSetMatchResult={(id, res) => setMatchResults((p) => ({ ...p, [id]: res }))}
            onSetMatchScore={(id, sc) => setMatchScores((p) => ({ ...p, [id]: sc }))}
            onClearMatchResults={() => {
              setMatchResults({});
              setMatchScores({});
              showToast('Canlı skor ve maç sonuçları sıfırlandı.');
            }}
            customBanko={customBanko}
            onToggleCustomBanko={handleToggleCustomBanko}
            userNotes={userNotes}
            onUpdateNote={(id, txt) => setUserNotes((p) => ({ ...p, [id]: txt }))}
            unitPrice={unitPrice}
            playedColumnCount={excludedColumnKeys.size}
            liveStatuses={liveStatuses}
            filters={filters}
            onChangeFilters={setFilters}
            onResetFilters={() => {
              setFilters(createDefaultFilters(matches));
              showToast('Filtre sınırları sıfırlandı.');
            }}
            systemMode={systemMode}
            onChangeSystemMode={setSystemMode}
            customGroupIds={customGroupIds}
            onToggleCustomGroup={(id) =>
              setCustomGroupIds((prev) => {
                const next = new Set(prev);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              })
            }
            customPresets={customPresets}
            onApplyPreset={handleApplyPreset}
            onSavePreset={handleSavePreset}
            onDeletePreset={(id) =>
              setCustomPresets((prev) => prev.filter((x) => x.id !== id))
            }
            generation={generation}
            onRunGenerate={handleRunGenerate}
            onSaveCoupon={handleSaveCoupon}
            onOpenPacker={() => {
              if (generation.columns.length === 0) {
                showToast('Önce bültenden kolon üretin.');
                return;
              }
              setPackerState({
                open: true,
                couponId: 'current',
                couponName: `Aktif Bülten (${generation.columns.length} Kolon)`,
                columns: generation.columns,
                unitPrice
              });
            }}
            ytChannels={ytChannels}
            geminiCoupon={geminiCoupon}
            onUpdateSquadInfo={handleUpdateSquadInfo}
            onRefreshMatchIntel={handleRefreshMatchIntel}
            refreshingMatchId={refreshingMatchId}
            onSyncApiFootball={handleSyncApiFootballBulletin}
            isSyncingApiFootball={isSyncingApiFootball}
            onShowToast={showToast}
          />
        )}

        {activeTab === 'ai' && (
          <AiCouponTab
            matches={matches}
            ytChannels={ytChannels}
            geminiCoupon={geminiCoupon}
            userSelections={selections}
            aiCoupon={aiCoupon}
            unitPrice={unitPrice}
            onGenerateAi={handleGenerateAi}
            onSelectProfile={handleSelectAiProfile}
            onLoadAiToBulletin={handleLoadAiToBulletin}
            onSaveAiCoupon={(customName) => {
              const activeLabel =
                aiCoupon.activeProfile && aiCoupon.variants?.[aiCoupon.activeProfile]
                  ? ` (${aiCoupon.variants[aiCoupon.activeProfile].title.split('·')[0].trim()})`
                  : '';
              handleSaveCoupon(customName || `YZ Kuponu${activeLabel}`, aiCoupon.columns, true);
            }}
            onApplyYtConsensus={handleApplyYtConsensus}
            onShowToast={showToast}
          />
        )}

        {activeTab === 'gemini' && (
          <GeminiCouponTab
            currentMatches={matches}
            ytChannels={ytChannels}
            geminiCoupon={geminiCoupon}
            unitPrice={unitPrice}
            onUpdateGeminiCoupon={(nextGem) => {
              setGeminiCoupon(nextGem);
              if (nextGem?.matches?.length === 15) {
                setMatches((prev) =>
                  prev.map((m, idx) => {
                    const gm =
                      nextGem.matches.find((g) => g.id === m.id) || nextGem.matches[idx];
                    if (!gm) return m;
                    const gAnalysis =
                      gm.analysis && gm.analysis.length > 0
                        ? gm.analysis
                        : gm.reason
                          ? [gm.reason]
                          : m.highlights;
                    return {
                      ...m,
                      highlights: gAnalysis,
                      note: gm.reason || m.note
                    };
                  })
                );
              }
            }}
            onSaveToPool={(name, cols) => handleSaveCoupon(name, cols, true)}
            onLoadToBulletin={({ matches: gMatches, selections: gSel, filters: gFilters, systemMode: gMode }) => {
              const oldKey = matches.map((m) => `${m.home}|${m.away}`).join(',');
              const newKey = gMatches.map((m) => `${m.home}|${m.away}`).join(',');
              if (oldKey !== newKey && gMatches.length === 15) {
                setMatches(gMatches);
                setMatchResults({});
                setMatchScores({});
              } else if (gMatches.length === 15) {
                setMatches((prev) =>
                  prev.map((m, idx) => {
                    const gm = gMatches[idx];
                    if (!gm) return m;
                    return {
                      ...m,
                      highlights: gm.highlights?.length ? gm.highlights : m.highlights,
                      note: gm.note || m.note
                    };
                  })
                );
              }
              setSelections(gSel);
              setFilters(gFilters);
              setCustomBanko({});
              setSystemMode(gMode);
              setActiveTab('bulletin');
              showToast('Gemini kuponu, maç analizleri ve filtreleri bültene aktarıldı.');
            }}
            onShowToast={showToast}
          />
        )}

        {activeTab === 'youtube' && (
          <YoutubeTab
            weekNo={weekNo}
            matches={matches}
            ytChannels={ytChannels}
            onToggleYtPick={(chId, mId, opt) =>
              setYtChannels((prev) =>
                prev.map((ch) => {
                  if (ch.id !== chId) return ch;
                  const arr = ch.picks[mId] ?? [];
                  const nextArr = arr.includes(opt)
                    ? arr.filter((x) => x !== opt)
                    : PICK_OPTIONS.filter((o) => o === opt || arr.includes(o));
                  return { ...ch, picks: { ...ch.picks, [mId]: nextArr } };
                })
              )
            }
            onUpdateYtUrl={(chId, url) =>
              setYtChannels((prev) =>
                prev.map((ch) => (ch.id === chId ? { ...ch, videoUrl: url } : ch))
              )
            }
            onUpdateYtComment={(chId, mId, comment) =>
              setYtChannels((prev) =>
                prev.map((ch) =>
                  ch.id === chId
                    ? { ...ch, comments: { ...ch.comments, [mId]: comment } }
                    : ch
                )
              )
            }
            onLoadChannelToBulletin={(chId) => {
              const ch = ytChannels.find((c) => c.id === chId);
              if (!ch) return;
              const next: Record<number, PickOption[]> = {};
              matches.forEach((m) => {
                const picks = ch.picks[m.id] ?? [];
                next[m.id] = picks.length > 0 ? [...picks] : [getDefaultFavorite(m)];
              });
              setSelections(next);
              setActiveTab('bulletin');
              showToast(`${ch.name} tercihleri bültene yüklendi.`);
            }}
          />
        )}

        {activeTab === 'played' && (
          <PlayedTab
            matches={matches}
            matchResults={matchResults}
            matchScores={matchScores}
            liveStatuses={liveStatuses}
            lastLiveSyncISO={lastLiveSyncISO}
            hasLiveMatch={hasLiveMatch}
            playedCoupons={playedCoupons}
            activeCouponId={activePlayedCouponId}
            onSelectCouponId={setActivePlayedCouponId}
            generatedColumns={generation.columns}
            onToggleStatus={(id) => {
              setPlayedCoupons((prev) =>
                prev.map((c) => (c.id === id ? { ...c, isPlayed: !c.isPlayed } : c))
              );
              showToast('Kupon durumu güncellendi.');
            }}
            onRenameCoupon={(id, nextTitle) => {
              const clean = nextTitle.trim();
              if (!clean) return;
              setPlayedCoupons((prev) =>
                prev.map((c) => {
                  if (c.id !== id) return c;
                  const meta = `(${c.columns.length} Kolon · ${(c.columns.length * (c.unitPrice || 10)).toLocaleString('tr-TR')} TL)`;
                  return { ...c, name: `${clean} ${meta}` };
                })
              );
              showToast(`Kupon "${clean}" olarak yeniden adlandırıldı.`);
            }}
            onDedupeCoupons={handleDedupeCoupons}
            onDeleteCoupon={(id) => {
              setPlayedCoupons((prev) => prev.filter((c) => c.id !== id));
              if (activePlayedCouponId === id) setActivePlayedCouponId('current');
              showToast('Kupon silindi.');
            }}
            onOpenPacker={(couponId, couponName, columns, uPrice) =>
              setPackerState({
                open: true,
                couponId,
                couponName,
                columns,
                unitPrice: uPrice
              })
            }
            onArchiveWeek={handleArchiveWeek}
          />
        )}

        {activeTab === 'history' && (
          <HistoryTab
            historyWeeks={historyWeeks}
            onUpdateWonTl={(id, wonTl) =>
              setHistoryWeeks((prev) =>
                prev.map((w) => (w.id === id ? { ...w, wonTl } : w))
              )
            }
            onDeleteWeek={(id) => {
              setHistoryWeeks((prev) => prev.filter((w) => w.id !== id));
              showToast('Arşiv kaydı silindi.');
            }}
            onClearHistory={() => {
              setHistoryWeeks([]);
              showToast('Geçmiş hafta arşivi temizlendi.');
            }}
          />
        )}
      </main>

      {/* Mobile Bottom Navigation (<= 15% height) */}
      <nav
        aria-label="Mobil Menü"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 h-14 bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-6"
      >
        {NAV_ITEMS.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                active ? 'text-emerald-700 font-semibold' : 'text-slate-500'
              }`}
            >
              {item.icon}
              <span>{item.mobileLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* Toast Notification */}
      {toastMsg && (
        <div
          role="status"
          className="fixed bottom-28 md:bottom-16 right-4 z-50 bg-slate-900 border border-slate-800 text-white text-xs font-medium px-4 py-3 rounded-xl shadow-xl max-w-sm"
        >
          {toastMsg}
        </div>
      )}

      {/* Modals */}
      <PackerModal
        isOpen={packerState.open}
        onClose={() => setPackerState((p) => ({ ...p, open: false }))}
        couponId={packerState.couponId}
        couponName={packerState.couponName}
        columns={packerState.columns}
        unitPrice={packerState.unitPrice}
        matches={matches}
      />

      <ImportBulletinModal
        isOpen={importOpen}
        onClose={() => setImportOpen(false)}
        currentWeek={weekNo}
        onImport={(newMatches, wk) => {
          setMatches(newMatches);
          setWeekNo(wk);
          setSelections({});
          setMatchResults({});
          setMatchScores({});
          setFilters(createDefaultFilters(newMatches));
          showToast(`${wk}. hafta için yeni 15 maçlık bülten yüklendi.`);
        }}
      />
    </div>
  );
}
