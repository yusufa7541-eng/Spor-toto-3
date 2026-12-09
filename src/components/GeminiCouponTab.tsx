import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileText,
  Filter,
  Loader2,
  Lock,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Unlock,
  Wand2
} from 'lucide-react';
import { createDefaultFilters } from '../data/defaultBulletin';
import {
  evaluateTrapRisk,
  generateFilteredColumns,
  getBlendedWeights,
  getDefaultFavorite,
  PICK_OPTIONS
} from '../engine/totoEngine';
import {
  FilterConfig,
  GeminiCouponData,
  GeminiGroundingSource,
  GeminiStrategy,
  MatchItem,
  PickOption,
  SystemMode,
  YouTubeChannel
} from '../types/toto';
import { apiFetch } from '../utils/api';
import { copyToClipboard } from '../utils/clipboard';
import { TeamCrest } from './TeamCrest';

interface GeminiCouponTabProps {
  currentMatches: MatchItem[];
  ytChannels: YouTubeChannel[];
  geminiCoupon: GeminiCouponData | null;
  unitPrice: number;
  onUpdateGeminiCoupon: (data: GeminiCouponData | null) => void;
  onSaveToPool: (name: string, columns: PickOption[][]) => void;
  onLoadToBulletin: (data: {
    matches: MatchItem[];
    selections: Record<number, PickOption[]>;
    filters: FilterConfig;
    systemMode: SystemMode;
  }) => void;
  onShowToast: (msg: string) => void;
  lastManualUpdateISO?: string | null;
  isUpdatingData?: boolean;
  onManualUpdateData?: () => void;
  isAdmin?: boolean;
  onRequestAdminLogin?: () => void;
}

const BUDGET_PRESETS: { label: string; min: number; max: number }[] = [
  { label: '160 TL', min: 160, max: 160 },
  { label: '240 TL', min: 240, max: 240 },
  { label: '320 TL', min: 320, max: 320 },
  { label: '360 TL', min: 360, max: 360 },
  { label: '480 TL', min: 480, max: 480 },
  { label: '300–400 TL', min: 300, max: 400 }
];

const STRATEGY_OPTIONS: { id: GeminiStrategy; label: string; desc: string }[] = [
  { id: 'balanced', label: 'İdeal Dengeli', desc: 'Güçlü bankolar + kritik noktalarda çifte şans' },
  { id: 'safe', label: 'Banko Ağırlıklı', desc: 'Yüksek favorilere güven, minimum risk' },
  { id: 'contrarian', label: 'Sürpriz / Yüksek İkramiye', desc: 'Değerli beraberlik ve ters sonuç odaklı' }
];

const SYSTEM_MODES: { id: SystemMode; label: string }[] = [
  { id: 'exact', label: 'Tam Filtre' },
  { id: 'g14', label: '14 Garantili' },
  { id: 'g13', label: '13 Garantili' },
  { id: 'g12', label: '12 Garantili' }
];

const PICK_LABELS: Record<PickOption, string> = {
  '1': '1',
  X: '0',
  '2': '2'
};

function createBalancedGeminiFilters(matches: MatchItem[]): FilterConfig {
  const base = createDefaultFilters(matches);
  return {
    ...base,
    totalSurpMin: 0,
    totalSurpMax: 8,
    drawMin: 0,
    drawMax: 4,
    upsetMin: 0,
    upsetMax: 5,
    homeMin: 1,
    homeMax: 13,
    awayMin: 0,
    awayMax: 10,
    trSurpMin: 0,
    euSurpMin: 0,
    maxSeq1: 5,
    maxSeqX: 2,
    maxSeq2: 4,
    seqExcludeBanko: true
  };
}

function createOpenGeminiFilters(matches: MatchItem[]): FilterConfig {
  const base = createDefaultFilters(matches);
  return {
    ...base,
    totalSurpMin: 0,
    totalSurpMax: 15,
    drawMin: 0,
    drawMax: 15,
    upsetMin: 0,
    upsetMax: 15,
    homeMin: 0,
    homeMax: 15,
    awayMin: 0,
    awayMax: 15,
    trSurpMin: 0,
    euSurpMin: 0,
    maxSeq1: 15,
    maxSeqX: 15,
    maxSeq2: 15,
    seqExcludeBanko: true
  };
}

interface ComboOption {
  id: string;
  doubles: number;
  triples: number;
  bankos: number;
  rawCols: number;
  rawCostTL: number;
  mode: 'exact' | 'filtered';
}

function calibrateFiltersToBudget(
  matches: MatchItem[],
  selections: Record<number, PickOption[]>,
  initialFilters: FilterConfig,
  systemMode: SystemMode,
  ytChannels: YouTubeChannel[],
  minTL: number,
  maxTL: number,
  unitPrice: number
): { filters: FilterConfig; columnsCount: number } {
  const minCols = Math.max(1, Math.floor(minTL / unitPrice));
  const maxCols = Math.max(minCols, Math.floor(maxTL / unitPrice));
  let candidate = { ...initialFilters };
  let res = generateFilteredColumns({
    matches,
    selections,
    filters: candidate,
    customBanko: {},
    customGroupIds: new Set<number>(),
    systemMode,
    ytChannels
  });

  for (let step = 0; step < 24; step++) {
    if (res.columns.length >= minCols && res.columns.length <= maxCols) break;

    let nextCand: FilterConfig | null = null;
    if (res.columns.length > maxCols) {
      let actMaxDraw = 0;
      let actMaxSurp = 0;
      let actMaxUpset = 0;
      for (const col of res.columns) {
        let d = 0;
        let s = 0;
        let u = 0;
        for (let i = 0; i < matches.length; i++) {
          const o = col[i];
          const fav = getDefaultFavorite(matches[i]);
          if (o === 'X') d++;
          if (o !== fav) s++;
          if (o !== 'X' && o !== fav) u++;
        }
        if (d > actMaxDraw) actMaxDraw = d;
        if (s > actMaxSurp) actMaxSurp = s;
        if (u > actMaxUpset) actMaxUpset = u;
      }

      const targetDrawMax = Math.min(candidate.drawMax - 1, Math.max(0, actMaxDraw - 1));
      const targetSurpMax = Math.min(candidate.totalSurpMax - 1, Math.max(0, actMaxSurp - 1));
      const targetUpsetMax = Math.min(candidate.upsetMax - 1, Math.max(0, actMaxUpset - 1));

      if (targetDrawMax >= Math.max(candidate.drawMin, 2) && targetDrawMax < candidate.drawMax) {
        nextCand = { ...candidate, drawMax: targetDrawMax };
      } else if (
        targetUpsetMax >= Math.max(candidate.upsetMin, 1) &&
        targetUpsetMax < candidate.upsetMax
      ) {
        nextCand = { ...candidate, upsetMax: targetUpsetMax };
      } else if (
        targetSurpMax >= Math.max(candidate.totalSurpMin + 1, 2) &&
        targetSurpMax < candidate.totalSurpMax
      ) {
        nextCand = { ...candidate, totalSurpMax: targetSurpMax };
      } else if (candidate.maxSeqX > 1) {
        nextCand = { ...candidate, maxSeqX: candidate.maxSeqX - 1 };
      } else if (candidate.maxSeq1 > 4) {
        nextCand = { ...candidate, maxSeq1: candidate.maxSeq1 - 1 };
      } else if (candidate.homeMax > candidate.homeMin + 2) {
        nextCand = { ...candidate, homeMax: candidate.homeMax - 1 };
      } else if (candidate.awayMax > candidate.awayMin + 2) {
        nextCand = { ...candidate, awayMax: candidate.awayMax - 1 };
      } else if (candidate.maxSeq2 > 3) {
        nextCand = { ...candidate, maxSeq2: candidate.maxSeq2 - 1 };
      } else if (candidate.drawMax > Math.max(candidate.drawMin, 1)) {
        nextCand = { ...candidate, drawMax: candidate.drawMax - 1 };
      }
    } else {
      if (candidate.totalSurpMax < 15) {
        nextCand = { ...candidate, totalSurpMax: candidate.totalSurpMax + 1 };
      } else if (candidate.totalSurpMin > 0) {
        nextCand = { ...candidate, totalSurpMin: candidate.totalSurpMin - 1 };
      } else if (candidate.drawMax < 15) {
        nextCand = { ...candidate, drawMax: candidate.drawMax + 1 };
      } else if (candidate.drawMin > 0) {
        nextCand = { ...candidate, drawMin: candidate.drawMin - 1 };
      } else if (candidate.upsetMax < 15) {
        nextCand = { ...candidate, upsetMax: candidate.upsetMax + 1 };
      } else if (candidate.maxSeq1 < 15) {
        nextCand = { ...candidate, maxSeq1: candidate.maxSeq1 + 1 };
      } else if (candidate.homeMax < 15) {
        nextCand = { ...candidate, homeMax: candidate.homeMax + 1 };
      } else if (candidate.awayMax < 15) {
        nextCand = { ...candidate, awayMax: candidate.awayMax + 1 };
      }
    }

    if (!nextCand) break;
    const nextRes = generateFilteredColumns({
      matches,
      selections,
      filters: nextCand,
      customBanko: {},
      customGroupIds: new Set<number>(),
      systemMode,
      ytChannels
    });
    if (nextRes.columns.length > 0) {
      candidate = nextCand;
      res = nextRes;
    } else {
      break;
    }
  }

  return { filters: candidate, columnsCount: res.columns.length };
}

interface GeminiBoundInputProps {
  value: number;
  min: number;
  max: number;
  ariaLabel: string;
  onCommit: (val: number) => void;
  className?: string;
}

const GeminiBoundInput: React.FC<GeminiBoundInputProps> = ({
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

export const GeminiCouponTab: React.FC<GeminiCouponTabProps> = ({
  currentMatches,
  ytChannels,
  geminiCoupon,
  unitPrice,
  onUpdateGeminiCoupon,
  onSaveToPool,
  onLoadToBulletin,
  onShowToast,
  lastManualUpdateISO = null,
  isUpdatingData = false,
  onManualUpdateData,
  isAdmin = true,
  onRequestAdminLogin
}) => {
  const [minTL, setMinTL] = useState<number>(geminiCoupon?.minTL || 300);
  const [maxTL, setMaxTL] = useState<number>(geminiCoupon?.maxTL || 400);
  const [minInput, setMinInput] = useState<string>(String(geminiCoupon?.minTL || 300));
  const [maxInput, setMaxInput] = useState<string>(String(geminiCoupon?.maxTL || 400));
  const [strategy, setStrategy] = useState<GeminiStrategy>(geminiCoupon?.strategy || 'balanced');
  const [systemMode, setSystemMode] = useState<SystemMode>(geminiCoupon?.systemMode || 'exact');
  const [selectedComboKey, setSelectedComboKey] = useState<string>(() => {
    if (
      geminiCoupon?.targetComboMode &&
      geminiCoupon.targetComboMode !== 'auto' &&
      typeof geminiCoupon.targetDoubles === 'number'
    ) {
      return `${geminiCoupon.targetComboMode}:${geminiCoupon.targetDoubles}:${geminiCoupon.targetTriples ?? 0}`;
    }
    return 'auto';
  });
  const [filters, setFilters] = useState<FilterConfig>(
    () => geminiCoupon?.filters || createBalancedGeminiFilters(currentMatches)
  );
  const [lockedIds, setLockedIds] = useState<Set<number>>(
    () => new Set(geminiCoupon?.lockedIds || [])
  );
  const [preSelections, setPreSelections] = useState<Record<number, PickOption[]>>({});
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(true);
  const [couponName, setCouponName] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [manualBulletinText, setManualBulletinText] = useState('');
  const [manualBoxOpen, setManualBoxOpen] = useState(false);
  const manualBoxRef = useRef<HTMLDivElement | null>(null);

  const currentMatchesSig = useMemo(
    () => currentMatches.map((m) => `${m.home}|${m.away}`).join(','),
    [currentMatches]
  );

  useEffect(() => {
    if (!geminiCoupon) {
      setFilters(createBalancedGeminiFilters(currentMatches));
      setPreSelections({});
      setLockedIds(new Set());
    }
  }, [currentMatchesSig, geminiCoupon, currentMatches]);

  const commitBudgetInputs = (rawMin = minInput, rawMax = maxInput) => {
    const parsedMin = parseInt(rawMin, 10);
    const parsedMax = parseInt(rawMax, 10);
    const nextMin = Math.max(
      unitPrice,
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
    if (geminiCoupon && (geminiCoupon.minTL !== nextMin || geminiCoupon.maxTL !== nextMax)) {
      onUpdateGeminiCoupon({ ...geminiCoupon, minTL: nextMin, maxTL: nextMax });
    }
    return { nextMin, nextMax };
  };

  const liveMinTL = useMemo(() => {
    const n = parseInt(minInput, 10);
    return Number.isFinite(n) && n >= unitPrice ? n : minTL;
  }, [minInput, minTL, unitPrice]);

  const liveMaxTL = useMemo(() => {
    const n = parseInt(maxInput, 10);
    const candidate = Number.isFinite(n) && n >= unitPrice ? n : maxTL;
    return Math.max(liveMinTL, candidate);
  }, [maxInput, maxTL, liveMinTL, unitPrice]);

  const availableCombos = useMemo(() => {
    const minCols = Math.max(1, Math.floor(liveMinTL / unitPrice));
    const maxCols = Math.max(minCols, Math.floor(liveMaxTL / unitPrice));
    const exactCombos: ComboOption[] = [];
    const filteredCombos: ComboOption[] = [];

    for (let k = 0; k <= 15; k++) {
      for (let c = 0; c <= 15 - k; c++) {
        const rawCols = Math.pow(2, c) * Math.pow(3, k);
        if (rawCols > 4374) continue;
        const rawCostTL = rawCols * unitPrice;
        const bankos = 15 - c - k;
        if (rawCols >= minCols && rawCols <= maxCols) {
          exactCombos.push({
            id: `exact:${c}:${k}`,
            doubles: c,
            triples: k,
            bankos,
            rawCols,
            rawCostTL,
            mode: 'exact'
          });
        } else if (
          rawCols > maxCols &&
          rawCols <= Math.min(4374, Math.max(maxCols * 8, minCols + 160)) &&
          c + k <= 9
        ) {
          filteredCombos.push({
            id: `filtered:${c}:${k}`,
            doubles: c,
            triples: k,
            bankos,
            rawCols,
            rawCostTL,
            mode: 'filtered'
          });
        }
      }
    }

    exactCombos.sort((a, b) => a.rawCols - b.rawCols || a.triples - b.triples);
    filteredCombos.sort((a, b) => a.rawCols - b.rawCols || a.triples - b.triples);

    return {
      exact: exactCombos,
      filtered: filteredCombos.slice(0, 8)
    };
  }, [liveMinTL, liveMaxTL, unitPrice]);

  const selectedCombo = useMemo(() => {
    if (selectedComboKey === 'auto') return null;
    return (
      availableCombos.exact.find((x) => x.id === selectedComboKey) ||
      availableCombos.filtered.find((x) => x.id === selectedComboKey) ||
      null
    );
  }, [selectedComboKey, availableCombos]);

  const activeSelections = geminiCoupon?.selections ?? preSelections;

  const engineMatches: MatchItem[] = useMemo(() => {
    if (!geminiCoupon?.matches || geminiCoupon.matches.length !== 15) {
      return currentMatches;
    }
    return geminiCoupon.matches.map((gm) => ({
      id: gm.id,
      league: gm.league,
      date: gm.date,
      home: gm.home,
      away: gm.away,
      pct: gm.pct,
      standings: { home: gm.league === 'TR' ? 'Süper Lig' : 'Avrupa / Diğer', away: '' },
      form: { home: ['G', 'B', 'G', 'B', 'M'], away: ['B', 'G', 'M', 'G', 'B'] },
      highlights: gm.analysis && gm.analysis.length > 0 ? gm.analysis : [gm.reason],
      missing: { home: '', away: '' },
      note: gm.reason
    }));
  }, [geminiCoupon, currentMatches]);

  const generation = useMemo(() => {
    if (!geminiCoupon || geminiCoupon.matches.length !== 15) return null;
    return generateFilteredColumns({
      matches: engineMatches,
      selections: geminiCoupon.selections,
      filters,
      customBanko: {},
      customGroupIds: new Set<number>(),
      systemMode,
      ytChannels
    });
  }, [geminiCoupon, engineMatches, filters, systemMode, ytChannels]);

  const handleToggleMatchPick = (matchId: number, opt: PickOption) => {
    if (!isAdmin) {
      onShowToast('Vitrin kuponu misafir modunda salt okunurdur. Düzenlemek için Bültene Aktar kullanın.');
      return;
    }
    if (geminiCoupon) {
      const current = geminiCoupon.selections[matchId] ?? [];
      const exists = current.includes(opt);
      if (exists && current.length <= 1) {
        onShowToast('Her maçta en az 1 tercih seçili olmalıdır.');
        return;
      }
      const nextPicks = exists
        ? current.filter((x) => x !== opt)
        : PICK_OPTIONS.filter((o) => o === opt || current.includes(o));

      const nextStatus: 'Banko' | 'Çifte' | 'Kapalı' =
        nextPicks.length === 1 ? 'Banko' : nextPicks.length === 2 ? 'Çifte' : 'Kapalı';

      onUpdateGeminiCoupon({
        ...geminiCoupon,
        selections: { ...geminiCoupon.selections, [matchId]: nextPicks },
        matches: geminiCoupon.matches.map((m) =>
          m.id === matchId ? { ...m, picks: nextPicks, status: nextStatus } : m
        ),
        filters,
        systemMode,
        lockedIds: Array.from(lockedIds)
      });
    } else {
      setPreSelections((prev) => {
        const current = prev[matchId] ?? [];
        const exists = current.includes(opt);
        const nextPicks = exists
          ? current.filter((x) => x !== opt)
          : PICK_OPTIONS.filter((o) => o === opt || current.includes(o));
        if (nextPicks.length === 0) {
          const copy = { ...prev };
          delete copy[matchId];
          setLockedIds((l) => {
            const nextL = new Set(l);
            nextL.delete(matchId);
            return nextL;
          });
          return copy;
        }
        setLockedIds((l) => new Set(l).add(matchId));
        return { ...prev, [matchId]: nextPicks };
      });
    }
  };

  const handleToggleLock = (matchId: number) => {
    if (!isAdmin) {
      onShowToast('Maç kilitleme ve yeni Gemini üretimi yalnızca Yetkili modunda aktiftir.');
      return;
    }
    setLockedIds((prev) => {
      const next = new Set(prev);
      if (next.has(matchId)) {
        next.delete(matchId);
      } else {
        const curPicks = activeSelections[matchId] ?? [];
        if (curPicks.length === 0) {
          onShowToast('Kilitlemek için önce bu maçta en az bir tercih (1 / 0 / 2) seçin.');
          return prev;
        }
        next.add(matchId);
      }
      if (geminiCoupon) {
        onUpdateGeminiCoupon({
          ...geminiCoupon,
          lockedIds: Array.from(next)
        });
      }
      return next;
    });
  };

  const handleUpdateFilter = (patch: Partial<FilterConfig>) => {
    const next = { ...filters, ...patch };
    setFilters(next);
    if (geminiCoupon) {
      onUpdateGeminiCoupon({ ...geminiCoupon, filters: next });
    }
  };

  const handleUpdatePair = (
    minKey: keyof FilterConfig,
    maxKey: keyof FilterConfig,
    which: 'min' | 'max',
    val: number
  ) => {
    const curMin = filters[minKey] as number;
    const curMax = filters[maxKey] as number;
    if (which === 'min') {
      handleUpdateFilter({
        [minKey]: val,
        [maxKey]: Math.max(val, curMax)
      } as Partial<FilterConfig>);
    } else {
      handleUpdateFilter({
        [minKey]: Math.min(curMin, val),
        [maxKey]: val
      } as Partial<FilterConfig>);
    }
  };

  const handleChangeSystemMode = (mode: SystemMode) => {
    setSystemMode(mode);
    if (geminiCoupon) {
      onUpdateGeminiCoupon({ ...geminiCoupon, systemMode: mode });
    }
  };

  const handleResetFilters = () => {
    const clean = createBalancedGeminiFilters(engineMatches);
    setFilters(clean);
    setSystemMode('exact');
    if (geminiCoupon) {
      onUpdateGeminiCoupon({ ...geminiCoupon, filters: clean, systemMode: 'exact' });
    }
    onShowToast('Gemini menüsü filtre sınırları sıfırlandı.');
  };

  const handleFitBudgetFilters = () => {
    if (!geminiCoupon) return;
    const { nextMin, nextMax } = commitBudgetInputs();
    const { filters: nextFilters, columnsCount } = calibrateFiltersToBudget(
      engineMatches,
      geminiCoupon.selections,
      filters,
      systemMode,
      ytChannels,
      nextMin,
      nextMax,
      unitPrice
    );

    setFilters(nextFilters);
    onUpdateGeminiCoupon({ ...geminiCoupon, minTL: nextMin, maxTL: nextMax, filters: nextFilters });
    onShowToast(
      `Filtreler kalibre edildi: ${columnsCount} kolon (${(columnsCount * unitPrice).toLocaleString('tr-TR')} TL).`
    );
  };

  const handleGenerateWithGemini = async (forceRefresh = false, useManualBulletin = false) => {
    if (!isAdmin) {
      onRequestAdminLogin?.();
      onShowToast('Canlı Gemini kupon üretimi yalnızca Yetkili modunda aktiftir.');
      return;
    }
    const trimmedManual = manualBulletinText.trim();
    if (useManualBulletin && trimmedManual.length < 20) {
      onShowToast("Lütfen önce Nesine'den kopyaladığınız 15 maçlık bülten metnini yapıştırın.");
      return;
    }

    const { nextMin, nextMax } = commitBudgetInputs();
    const activeCombo = selectedCombo;

    if (activeCombo) {
      let lockedDoubles = 0;
      let lockedTriples = 0;
      let lockedBankos = 0;
      lockedIds.forEach((id) => {
        const len = (activeSelections[id] ?? []).length;
        if (len === 1) lockedBankos++;
        else if (len === 2) lockedDoubles++;
        else if (len === 3) lockedTriples++;
      });
      if (
        lockedTriples > activeCombo.triples ||
        lockedDoubles > activeCombo.doubles ||
        lockedBankos > activeCombo.bankos
      ) {
        onShowToast(
          `Kilitli maçlarınız (${lockedDoubles}Ç/${lockedTriples}K/${lockedBankos}B) seçilen ${activeCombo.doubles}Ç/${activeCombo.triples}K sistemiyle çakışıyor; kilitler korunup kalan maçlar uyarlanacak.`
        );
      }
    }

    setIsLoading(true);
    setErrorMsg(null);
    try {
      const todayStr = new Date().toLocaleDateString('tr-TR');
      const lockedPicks: Record<number, PickOption[]> = {};
      lockedIds.forEach((id) => {
        const p = activeSelections[id];
        if (p && p.length > 0) lockedPicks[id] = p;
      });

      const compactCurrentMatches = !useManualBulletin && currentMatches.length === 15
        ? currentMatches.map((m) => ({
            id: m.id,
            home: m.home,
            away: m.away,
            league: m.league,
            date: m.date
          }))
        : undefined;

      let res: Response;
      try {
        res = await apiFetch('/api/gemini/coupon', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            minTL: nextMin,
            maxTL: nextMax,
            unitPrice,
            strategy,
            clientDate: todayStr,
            lockedPicks,
            targetDoubles: activeCombo ? activeCombo.doubles : null,
            targetTriples: activeCombo ? activeCombo.triples : null,
            forceRefresh: useManualBulletin ? true : forceRefresh,
            manualBulletinText: useManualBulletin ? trimmedManual : undefined,
            currentMatches: compactCurrentMatches,
            filterSummary: {
              systemMode,
              totalSurpMin: filters.totalSurpMin,
              totalSurpMax: filters.totalSurpMax,
              drawMin: filters.drawMin,
              drawMax: filters.drawMax,
              upsetMin: filters.upsetMin,
              upsetMax: filters.upsetMax,
              maxSeq1: filters.maxSeq1,
              maxSeqX: filters.maxSeqX,
              maxSeq2: filters.maxSeq2
            }
          })
        });
      } catch {
        const msg = 'Sunucuya erişilemedi. Bağlantınızı kontrol edip tekrar deneyin.';
        setErrorMsg(msg);
        onShowToast(msg);
        return;
      }

      const rawBody = await res.text();
      let payload: {
        error?: string;
        weekTitle?: string;
        strategySummary?: string;
        searchDateLabel?: string;
        generatedAtISO?: string;
        modelUsed?: string;
        fromCache?: boolean;
        cachedAtISO?: string;
        matches?: GeminiCouponData['matches'];
        groundingSources?: GeminiGroundingSource[];
      } = {};
      try {
        payload = rawBody ? (JSON.parse(rawBody) as typeof payload) : {};
      } catch {
        const msg = `Sunucudan beklenmeyen yanıt alındı (HTTP ${res.status}). Lütfen tekrar deneyin.`;
        setErrorMsg(msg);
        onShowToast(msg);
        return;
      }

      if (!res.ok || !payload.matches || payload.matches.length !== 15) {
        const msg = payload?.error || `Gemini güncel kupon oluşturulamadı (HTTP ${res.status}).`;
        if (!useManualBulletin && (res.status === 429 || msg.includes('429') || msg.toLowerCase().includes('kota'))) {
          setManualBoxOpen(true);
        }
        setErrorMsg(msg);
        onShowToast(msg);
        return;
      }

      const nextSelections: Record<number, PickOption[]> = {};
      payload.matches.forEach((m) => {
        nextSelections[m.id] = m.picks;
      });

      const nextEngineMatches: MatchItem[] = payload.matches.map((gm, idx) => {
        const base = !useManualBulletin ? currentMatches.find((m) => m.id === gm.id) ?? currentMatches[idx] : undefined;
        return {
          id: gm.id,
          league: gm.league,
          date: gm.date,
          home: gm.home,
          away: gm.away,
          pct: gm.pct,
          standings: base?.standings ?? { home: gm.league === 'TR' ? 'Süper Lig' : 'Avrupa / Diğer', away: '' },
          form: base?.form ?? { home: ['G', 'B', 'G', 'B', 'M'], away: ['B', 'G', 'M', 'G', 'B'] },
          last5: base?.last5,
          highlights: gm.analysis && gm.analysis.length > 0 ? gm.analysis : [gm.reason],
          missing: base?.missing ?? { home: '', away: '' },
          lineups: base?.lineups,
          note: gm.reason
        };
      });

      let appliedFilters = filters;
      let appliedSystemMode = systemMode;

      if (activeCombo?.mode === 'exact') {
        appliedFilters = createOpenGeminiFilters(nextEngineMatches);
        appliedSystemMode = 'exact';
        setFilters(appliedFilters);
        setSystemMode('exact');
      } else if (activeCombo?.mode === 'filtered') {
        appliedSystemMode = 'exact';
        const calibrated = calibrateFiltersToBudget(
          nextEngineMatches,
          nextSelections,
          createBalancedGeminiFilters(nextEngineMatches),
          'exact',
          ytChannels,
          nextMin,
          nextMax,
          unitPrice
        );
        appliedFilters = calibrated.filters;
        setFilters(appliedFilters);
        setSystemMode('exact');
      } else {
        const probe = generateFilteredColumns({
          matches: nextEngineMatches,
          selections: nextSelections,
          filters,
          customBanko: {},
          customGroupIds: new Set<number>(),
          systemMode,
          ytChannels
        });
        if (probe.columns.length === 0) {
          const calibrated = calibrateFiltersToBudget(
            nextEngineMatches,
            nextSelections,
            createBalancedGeminiFilters(nextEngineMatches),
            systemMode,
            ytChannels,
            nextMin,
            nextMax,
            unitPrice
          );
          appliedFilters = calibrated.filters;
          setFilters(appliedFilters);
        }
      }

      const nextData: GeminiCouponData = {
        weekTitle: payload.weekTitle || `Güncel Spor Toto Bülteni (${todayStr})`,
        strategySummary: payload.strategySummary || '',
        searchDateLabel: useManualBulletin ? 'Manuel' : payload.searchDateLabel || todayStr,
        generatedAtISO: payload.generatedAtISO || new Date().toISOString(),
        minTL: nextMin,
        maxTL: nextMax,
        unitPrice,
        strategy,
        systemMode: appliedSystemMode,
        targetDoubles: activeCombo ? activeCombo.doubles : null,
        targetTriples: activeCombo ? activeCombo.triples : null,
        targetComboMode: activeCombo ? activeCombo.mode : 'auto',
        isManual: useManualBulletin,
        matches: payload.matches,
        selections: nextSelections,
        lockedIds: Array.from(lockedIds),
        filters: appliedFilters,
        groundingSources: payload.groundingSources || [],
        modelUsed: payload.modelUsed,
        fromCache: Boolean(payload.fromCache),
        cachedAtISO: payload.cachedAtISO
      };

      onUpdateGeminiCoupon(nextData);
      const cacheTag = payload.fromCache ? ' (Önbellekten · 0 kota)' : '';
      onShowToast(
        activeCombo
          ? `Gemini ${activeCombo.doubles} Çifte · ${activeCombo.triples} Kapalı · ${activeCombo.bankos} Banko kuponunu hazırladı${cacheTag}.`
          : `Gemini güncel 15 maçlık kuponu hazırladı${cacheTag}.`
      );
    } catch {
      const msg = 'Kupon verisi işlenirken beklenmeyen bir hata oluştu.';
      setErrorMsg(msg);
      onShowToast(msg);
    } finally {
      setIsLoading(false);
    }
  };

  const cols = generation?.columns ?? [];
  const totalCostTL = cols.length * unitPrice;
  const inBudget = cols.length > 0 && totalCostTL >= minTL && totalCostTL <= maxTL;

  const roleCounts = useMemo(() => {
    if (!geminiCoupon) return { b: 0, c: 0, k: 0 };
    let b = 0;
    let c = 0;
    let k = 0;
    geminiCoupon.matches.forEach((m) => {
      const len = (geminiCoupon.selections[m.id] ?? m.picks).length;
      if (len === 1) b++;
      else if (len === 2) c++;
      else k++;
    });
    return { b, c, k };
  }, [geminiCoupon]);

  const handleCopyCoupon = () => {
    if (!geminiCoupon || cols.length === 0) {
      onShowToast('Kopyalanacak kolon bulunamadı.');
      return;
    }
    const header = `${geminiCoupon.weekTitle} (${cols.length} Kolon · ${totalCostTL.toLocaleString('tr-TR')} TL)`;
    const matchLines = geminiCoupon.matches.map((m) => {
      const picks = (geminiCoupon.selections[m.id] ?? m.picks).map((p) => PICK_LABELS[p]).join('/');
      return `${m.id}. ${m.home} - ${m.away} => ${picks} (${m.status})`;
    });
    const colLines = cols.slice(0, 100).map((col, idx) => `#${idx + 1}: ${col.map((p) => PICK_LABELS[p]).join('-')}`);
    const fullText = [header, '', ...matchLines, '', 'Kolonlar:', ...colLines].join('\n');
    void copyToClipboard(fullText).then((ok) => {
      onShowToast(
        ok
          ? `${cols.length} kolonlu Gemini kuponu panoya kopyalandı.`
          : 'Pano kopyalama başarısız oldu.'
      );
    });
  };

  const handleTransferToPool = () => {
    if (!geminiCoupon || cols.length === 0) {
      onShowToast('Aktarılacak geçerli kolon bulunamadı.');
      return;
    }
    const label = couponName.trim() || `Gemini Kuponu (${geminiCoupon.searchDateLabel})`;
    onSaveToPool(label, cols);
    setCouponName('');
  };

  const handleTransferToBulletin = () => {
    if (!geminiCoupon) return;
    onLoadToBulletin({
      matches: engineMatches,
      selections: geminiCoupon.selections,
      filters,
      systemMode
    });
  };

  const todayDisplay = useMemo(() => new Date().toLocaleDateString('tr-TR'), []);
  const targetColRange = `${Math.max(1, Math.floor(liveMinTL / unitPrice))}–${Math.max(1, Math.floor(liveMaxTL / unitPrice))} kolon`;

  return (
    <div className="space-y-5">
      {/* Control & Filter Panel */}
      <section className="bg-white border border-slate-200/90 rounded-2xl shadow-xs overflow-hidden">
        <div className="bg-gradient-to-r from-emerald-950 via-slate-900 to-emerald-900 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-emerald-300 tabular-nums">
              <Sparkles className="w-3.5 h-3.5" />
              <span>{geminiCoupon?.modelUsed || 'gemini-3.8-flash'} · Kayıtlı Bülten &amp; Kadro Analizi (Web Aramasız)</span>
              {lastManualUpdateISO && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-emerald-100/90">
                    Son Güncelleme:{' '}
                    {new Date(lastManualUpdateISO).toLocaleString('tr-TR', {
                      day: '2-digit',
                      month: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit'
                    })}
                  </span>
                </>
              )}
            </div>
            <h2 className="text-base sm:text-lg font-display font-bold text-white">
              {isAdmin
                ? 'Gemini Canlı Analiz & Kupon Filtreleme'
                : 'Haftanın Vitrin YZ Kuponu (Salt Okunur · Kota Harcamaz)'}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isAdmin ? (
              <>
                {onManualUpdateData && (
                  <button
                    type="button"
                    disabled={isUpdatingData || isLoading}
                    onClick={onManualUpdateData}
                    title="Sportotobul bültenini, oranları ve kadro/sakatlık analizlerini şimdi güncelle"
                    className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 disabled:opacity-50 text-white border border-white/25 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {isUpdatingData ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RotateCcw className="w-3.5 h-3.5" />
                    )}
                    <span>{isUpdatingData ? 'Güncelleniyor...' : 'Verileri Güncelle'}</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() => void handleGenerateWithGemini(false)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 shadow-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Kupon Hazırlanıyor...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" />
                      <span>Kupon Yap / Oluştur</span>
                    </>
                  )}
                </button>

                {geminiCoupon && (
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={() => void handleGenerateWithGemini(true)}
                    title="Önbelleği atlayıp mevcut bültenden yeni tekil Gemini kuponu üretir"
                    className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-[11px] font-semibold bg-white/10 hover:bg-white/20 disabled:opacity-50 text-emerald-100 border border-emerald-400/30 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Yeniden Oluştur</span>
                  </button>
                )}
              </>
            ) : (
              onRequestAdminLogin && (
                <button
                  type="button"
                  onClick={onRequestAdminLogin}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-bold bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>Yeni Üretim İçin Yetkili Girişi</span>
                </button>
              )
            )}
          </div>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 flex flex-wrap items-start justify-between gap-2.5"
            >
              <div className="flex items-start gap-2.5 flex-1 min-w-[220px]">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-bold">Gemini Kupon Üretimi Başarısız</div>
                  <div>{errorMsg}</div>
                </div>
              </div>
              {!manualBoxOpen && currentMatches.length !== 15 && (
                <button
                  type="button"
                  onClick={() => {
                    setManualBoxOpen(true);
                    manualBoxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }}
                  className="px-3 py-1.5 rounded-lg text-[11px] font-bold bg-white hover:bg-red-100 text-red-800 border border-red-300 shrink-0 cursor-pointer"
                >
                  Bülteni Manuel Yapıştır
                </button>
              )}
            </div>
          )}

          {!isAdmin && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-950 flex flex-wrap items-center justify-between gap-2">
              <span>
                <strong>Sıfır Kotalı Vitrin Görünümü:</strong> Yetkili tarafından veritabanına
                kaydedilmiş haftalık Gemini kuponu ve maç yorumları salt okunur gösterilir.
                İsterseniz Bültene Aktar veya Kopyala butonlarını kullanabilirsiniz.
              </span>
            </div>
          )}

          {/* Row 1: Budget Range & Presets + Strategy */}
          {isAdmin && (
            <>
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* Budget Selection */}
            <div className="xl:col-span-6 space-y-2.5 bg-slate-50/80 border border-slate-200/90 rounded-xl p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800">
                  Bütçe Aralığı (1 Kolon = {unitPrice} TL)
                </span>
                <span className="text-[11px] font-mono font-semibold text-emerald-700 tabular-nums">
                  Hedef: {targetColRange}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5">
                  <label htmlFor="gem-min-tl" className="text-[11px] font-medium text-slate-600">
                    Min TL
                  </label>
                  <input
                    id="gem-min-tl"
                    type="text"
                    inputMode="numeric"
                    value={minInput}
                    onChange={(e) => {
                      const clean = e.target.value.replace(/[^\d]/g, '');
                      setMinInput(clean);
                    }}
                    onBlur={() => commitBudgetInputs()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitBudgetInputs();
                    }}
                    placeholder="300"
                    className="w-20 px-2 py-1 text-xs font-mono font-bold rounded-lg bg-white border border-slate-300 text-slate-900 focus:border-emerald-600 focus:outline-none tabular-nums"
                  />
                </div>

                <div className="flex items-center gap-1.5">
                  <label htmlFor="gem-max-tl" className="text-[11px] font-medium text-slate-600">
                    Max TL
                  </label>
                  <input
                    id="gem-max-tl"
                    type="text"
                    inputMode="numeric"
                    value={maxInput}
                    onChange={(e) => {
                      const clean = e.target.value.replace(/[^\d]/g, '');
                      setMaxInput(clean);
                    }}
                    onBlur={() => commitBudgetInputs()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitBudgetInputs();
                    }}
                    placeholder="400"
                    className="w-20 px-2 py-1 text-xs font-mono font-bold rounded-lg bg-white border border-slate-300 text-slate-900 focus:border-emerald-600 focus:outline-none tabular-nums"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {BUDGET_PRESETS.map((p) => {
                    const active = liveMinTL === p.min && liveMaxTL === p.max;
                    return (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => {
                          setMinTL(p.min);
                          setMaxTL(p.max);
                          setMinInput(String(p.min));
                          setMaxInput(String(p.max));
                          if (geminiCoupon) {
                            onUpdateGeminiCoupon({ ...geminiCoupon, minTL: p.min, maxTL: p.max });
                          }
                        }}
                        className={`px-2 py-1 rounded-md text-[11px] font-mono font-semibold border transition-colors cursor-pointer tabular-nums ${
                          active
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                            : 'bg-white text-slate-700 border-slate-300 hover:border-emerald-400'
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Strategy / Risk Filter */}
            <div className="xl:col-span-6 space-y-2.5 bg-slate-50/80 border border-slate-200/90 rounded-xl p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800">Strateji / Risk Filtresi</span>
                <span className="text-[11px] text-slate-500">
                  {lockedIds.size > 0 ? `${lockedIds.size} kilitli maç aktif` : 'Kilitli maç yok'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {STRATEGY_OPTIONS.map((opt) => {
                  const active = strategy === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setStrategy(opt.id);
                        if (geminiCoupon) {
                          onUpdateGeminiCoupon({ ...geminiCoupon, strategy: opt.id });
                        }
                      }}
                      title={opt.desc}
                      className={`px-2.5 py-2 rounded-lg text-left border transition-all cursor-pointer ${
                        active
                          ? 'bg-emerald-50 border-emerald-600 text-emerald-900 ring-1 ring-emerald-500/30'
                          : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-[11px] font-bold leading-tight">{opt.label}</div>
                      <div className="text-[10px] text-slate-500 mt-0.5 line-clamp-1">{opt.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Combination Selector: Valid (Çifte, Kapalı) structures within entered price range */}
          <div className="bg-slate-50/80 border border-slate-200/90 rounded-xl p-3.5 space-y-2.5 tabular-nums">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-800">
                {liveMinTL.toLocaleString('tr-TR')}–{liveMaxTL.toLocaleString('tr-TR')} TL Aralığında
                Seçilebilir Kupon Sistemleri (Çifte &amp; Kapalı)
              </div>
              <span className="text-[11px] text-slate-500">
                {selectedCombo
                  ? `Seçili: ${selectedCombo.doubles} Çifte · ${selectedCombo.triples} Kapalı · ${selectedCombo.bankos} Banko`
                  : 'Otomatik: Gemini bütçeye göre belirler'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedComboKey('auto')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer ${
                  !selectedCombo
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:border-slate-400'
                }`}
              >
                Otomatik (Gemini Seçsin)
              </button>

              {availableCombos.exact.map((combo) => {
                const active = selectedCombo?.id === combo.id;
                return (
                  <button
                    key={combo.id}
                    type="button"
                    onClick={() => setSelectedComboKey(combo.id)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-semibold border transition-colors cursor-pointer ${
                      active
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                        : 'bg-white text-slate-800 border-emerald-200 hover:border-emerald-500 hover:bg-emerald-50/60'
                    }`}
                  >
                    {combo.doubles} Çifte · {combo.triples} Kapalı · {combo.bankos} Banko (
                    {combo.rawCols}k · {combo.rawCostTL.toLocaleString('tr-TR')}₺)
                  </button>
                );
              })}
            </div>

            {availableCombos.filtered.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-200/70">
                <span className="text-[10px] font-semibold text-amber-800 mr-1">
                  Filtreli Geniş Sistemler:
                </span>
                {availableCombos.filtered.map((combo) => {
                  const active = selectedCombo?.id === combo.id;
                  return (
                    <button
                      key={combo.id}
                      type="button"
                      onClick={() => setSelectedComboKey(combo.id)}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold border transition-colors cursor-pointer ${
                        active
                          ? 'bg-amber-600 text-white border-amber-600 shadow-2xs'
                          : 'bg-white text-slate-700 border-amber-200 hover:border-amber-500 hover:bg-amber-50/60'
                      }`}
                    >
                      {combo.doubles}Ç · {combo.triples}K ({combo.rawCostTL.toLocaleString('tr-TR')}₺{' '}
                      → {liveMinTL}–{liveMaxTL}₺)
                    </button>
                  );
                })}
              </div>
            )}

            {availableCombos.exact.length === 0 && (
              <div className="text-[11px] text-amber-700">
                Bu fiyat aralığında tam çarpanlı (2ⁿ × 3ᵐ) ham sistem yok; yukarıdaki filtreli geniş
                sistemlerden birini seçebilir veya aralığı genişletebilirsiniz.
              </div>
            )}
          </div>
            </>
          )}

          {/* Row 2: Live Interactive Filter Controls */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="bg-slate-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200">
              <button
                type="button"
                onClick={() => setFilterDrawerOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800 cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-600" />
                <span>Filtre ve Garantili Sistem Kontrolleri</span>
                <span className="text-[11px] font-normal text-slate-500">
                  ({filterDrawerOpen ? 'Gizle' : 'Göster'})
                </span>
              </button>

              <div className="flex flex-wrap items-center gap-1.5">
                {SYSTEM_MODES.map((sm) => {
                  const active = systemMode === sm.id;
                  return (
                    <button
                      key={sm.id}
                      type="button"
                      onClick={() => handleChangeSystemMode(sm.id)}
                      className={`px-2 py-1 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      {sm.label}
                    </button>
                  );
                })}

                {geminiCoupon && (
                  <button
                    type="button"
                    onClick={handleFitBudgetFilters}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-300 hover:bg-amber-100 cursor-pointer"
                  >
                    <Wand2 className="w-3 h-3" />
                    <span>Bütçeye Sığdır</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-white text-slate-600 border border-slate-300 hover:bg-slate-100 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Sıfırla</span>
                </button>
              </div>
            </div>

            {filterDrawerOpen && (
              <div className="p-3.5 bg-white space-y-3 text-xs tabular-nums">
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-slate-600">Sürpriz Sayısı</div>
                    <div className="flex items-center gap-1">
                      <GeminiBoundInput
                        ariaLabel="Minimum Sürpriz"
                        min={0}
                        max={15}
                        value={filters.totalSurpMin}
                        onCommit={(val) => handleUpdatePair('totalSurpMin', 'totalSurpMax', 'min', val)}
                        className="w-full px-2 py-1 rounded border border-slate-300 font-mono font-bold text-slate-900 text-center"
                      />
                      <span className="text-slate-400">–</span>
                      <GeminiBoundInput
                        ariaLabel="Maksimum Sürpriz"
                        min={0}
                        max={15}
                        value={filters.totalSurpMax}
                        onCommit={(val) => handleUpdatePair('totalSurpMin', 'totalSurpMax', 'max', val)}
                        className="w-full px-2 py-1 rounded border border-slate-300 font-mono font-bold text-slate-900 text-center"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-slate-600">Beraberlik (0/X)</div>
                    <div className="flex items-center gap-1">
                      <GeminiBoundInput
                        ariaLabel="Minimum Beraberlik"
                        min={0}
                        max={15}
                        value={filters.drawMin}
                        onCommit={(val) => handleUpdatePair('drawMin', 'drawMax', 'min', val)}
                        className="w-full px-2 py-1 rounded border border-slate-300 font-mono font-bold text-slate-900 text-center"
                      />
                      <span className="text-slate-400">–</span>
                      <GeminiBoundInput
                        ariaLabel="Maksimum Beraberlik"
                        min={0}
                        max={15}
                        value={filters.drawMax}
                        onCommit={(val) => handleUpdatePair('drawMin', 'drawMax', 'max', val)}
                        className="w-full px-2 py-1 rounded border border-slate-300 font-mono font-bold text-slate-900 text-center"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-slate-600">Ters Sürpriz</div>
                    <div className="flex items-center gap-1">
                      <GeminiBoundInput
                        ariaLabel="Minimum Ters Sürpriz"
                        min={0}
                        max={15}
                        value={filters.upsetMin}
                        onCommit={(val) => handleUpdatePair('upsetMin', 'upsetMax', 'min', val)}
                        className="w-full px-2 py-1 rounded border border-slate-300 font-mono font-bold text-slate-900 text-center"
                      />
                      <span className="text-slate-400">–</span>
                      <GeminiBoundInput
                        ariaLabel="Maksimum Ters Sürpriz"
                        min={0}
                        max={15}
                        value={filters.upsetMax}
                        onCommit={(val) => handleUpdatePair('upsetMin', 'upsetMax', 'max', val)}
                        className="w-full px-2 py-1 rounded border border-slate-300 font-mono font-bold text-slate-900 text-center"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-slate-600">Ev Sahibi (1)</div>
                    <div className="flex items-center gap-1">
                      <GeminiBoundInput
                        ariaLabel="Minimum Ev Galibiyeti"
                        min={0}
                        max={15}
                        value={filters.homeMin}
                        onCommit={(val) => handleUpdatePair('homeMin', 'homeMax', 'min', val)}
                        className="w-full px-2 py-1 rounded border border-slate-300 font-mono font-bold text-slate-900 text-center"
                      />
                      <span className="text-slate-400">–</span>
                      <GeminiBoundInput
                        ariaLabel="Maksimum Ev Galibiyeti"
                        min={0}
                        max={15}
                        value={filters.homeMax}
                        onCommit={(val) => handleUpdatePair('homeMin', 'homeMax', 'max', val)}
                        className="w-full px-2 py-1 rounded border border-slate-300 font-mono font-bold text-slate-900 text-center"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-slate-600">Deplasman (2)</div>
                    <div className="flex items-center gap-1">
                      <GeminiBoundInput
                        ariaLabel="Minimum Deplasman"
                        min={0}
                        max={15}
                        value={filters.awayMin}
                        onCommit={(val) => handleUpdatePair('awayMin', 'awayMax', 'min', val)}
                        className="w-full px-2 py-1 rounded border border-slate-300 font-mono font-bold text-slate-900 text-center"
                      />
                      <span className="text-slate-400">–</span>
                      <GeminiBoundInput
                        ariaLabel="Maksimum Deplasman"
                        min={0}
                        max={15}
                        value={filters.awayMax}
                        onCommit={(val) => handleUpdatePair('awayMin', 'awayMax', 'max', val)}
                        className="w-full px-2 py-1 rounded border border-slate-300 font-mono font-bold text-slate-900 text-center"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-slate-600">Ardışık Maks (1/0/2)</div>
                    <div className="grid grid-cols-3 gap-1">
                      <GeminiBoundInput
                        ariaLabel="Ardışık Maks 1"
                        min={1}
                        max={15}
                        value={filters.maxSeq1}
                        onCommit={(val) => handleUpdateFilter({ maxSeq1: val })}
                        className="w-full px-1.5 py-1 rounded border border-slate-300 font-mono font-bold text-center text-emerald-700"
                      />
                      <GeminiBoundInput
                        ariaLabel="Ardışık Maks 0"
                        min={1}
                        max={15}
                        value={filters.maxSeqX}
                        onCommit={(val) => handleUpdateFilter({ maxSeqX: val })}
                        className="w-full px-1.5 py-1 rounded border border-slate-300 font-mono font-bold text-center text-amber-700"
                      />
                      <GeminiBoundInput
                        ariaLabel="Ardışık Maks 2"
                        min={1}
                        max={15}
                        value={filters.maxSeq2}
                        onCommit={(val) => handleUpdateFilter({ maxSeq2: val })}
                        className="w-full px-1.5 py-1 rounded border border-slate-300 font-mono font-bold text-center text-blue-700"
                      />
                    </div>
                  </div>
                </div>

                {generation && generation.rawTotal > 1 && generation.filteredBeforeReduce === generation.rawTotal && (
                  <div className="text-[11px] text-amber-700 bg-amber-50/70 border border-amber-200 rounded-lg px-3 py-1.5">
                    Mevcut {generation.rawTotal.toLocaleString('tr-TR')} ham kolonun tamamı şu anki sınırlardan geçiyor. Tutarı aşağı çekmek için Sürpriz Maks veya Beraberlik Maks değerini düşürün ya da “Bütçeye Sığdır” butonuna basın.
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Row 3: Manual Bulletin Paste Mode (No googleSearch quota, Admin only) */}
          {isAdmin && (
          <div
            ref={manualBoxRef}
            className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50/70"
          >
            <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white">
              <button
                type="button"
                onClick={() => setManualBoxOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5 text-emerald-600" />
                <span>Bülteni Manuel Yapıştır (Arama Kotasız Mod)</span>
                <span className="text-[11px] font-normal text-slate-500">
                  ({manualBoxOpen ? 'Gizle' : 'Aç'})
                </span>
              </button>
              <span className="text-[11px] text-slate-500">
                Google Arama kapalı · Direkt yapıştırılan Nesine bülteninden kupon üretir
              </span>
            </div>

            {manualBoxOpen && (
              <div className="p-3.5 space-y-2.5">
                <label htmlFor="manual-bulletin-textarea" className="block text-[11px] font-semibold text-slate-700">
                  Bülteni Manuel Yapıştır
                </label>
                <textarea
                  id="manual-bulletin-textarea"
                  rows={6}
                  value={manualBulletinText}
                  onChange={(e) => setManualBulletinText(e.target.value)}
                  placeholder="Nesine'den kopyaladığınız 15 maçlık bülten listesini ve oynanma yüzdelerini buraya yapıştırın (Örn: 1. Galatasaray - Fenerbahçe %58 %22 %20 ...)"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-emerald-600 focus:outline-none font-mono"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    {manualBulletinText.trim().length > 0
                      ? `${manualBulletinText.trim().split(/\r?\n/).filter((l) => l.trim()).length} satır yapıştırıldı`
                      : '429 arama kotası dolduğunda veya özel bülten için kullanın'}
                  </span>
                  <div className="flex items-center gap-2">
                    {manualBulletinText.length > 0 && (
                      <button
                        type="button"
                        disabled={isLoading}
                        onClick={() => setManualBulletinText('')}
                        className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-white hover:bg-slate-100 text-slate-600 border border-slate-300 cursor-pointer"
                      >
                        Temizle
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isLoading || manualBulletinText.trim().length < 20}
                      onClick={() => void handleGenerateWithGemini(true, true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white shadow-2xs transition-colors cursor-pointer"
                    >
                      {isLoading ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Hazırlanıyor...</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>Yapıştırılan Bültenden Kupon Üret</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
          )}
        </div>
      </section>

      {/* Output Screen: 15-Match Table + Ready-to-Play Controls */}
      {geminiCoupon ? (
        <section className="bg-white border border-slate-200/90 rounded-2xl shadow-xs overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs text-emerald-700 font-semibold tabular-nums">
                <span>{geminiCoupon.weekTitle}</span>
                <span aria-hidden="true">·</span>
                <span>Arama Tarihi: {geminiCoupon.searchDateLabel}</span>
                {geminiCoupon.modelUsed && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-slate-500">{geminiCoupon.modelUsed}</span>
                  </>
                )}
              </div>
              {geminiCoupon.strategySummary && (
                <p className="text-xs text-slate-600 max-w-3xl">{geminiCoupon.strategySummary}</p>
              )}
            </div>

            <div className="flex items-center gap-2 text-xs tabular-nums">
              <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono font-bold">
                {roleCounts.b} Banko · {roleCounts.c} Çifte · {roleCounts.k} Kapalı
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2.5 font-semibold w-20">Maç No</th>
                  <th className="px-3 py-2.5 font-semibold">Karşılaşma</th>
                  <th className="px-3 py-2.5 font-semibold">Gemini Dış Oranı</th>
                  <th className="px-3 py-2.5 font-semibold text-center">Gemini Tahmini [1/0/2]</th>
                  <th className="px-3 py-2.5 font-semibold">Statü</th>
                  <th className="px-3 py-2.5 font-semibold">Kısa Analiz Gerekçesi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 tabular-nums">
                {geminiCoupon.matches.map((m, idx) => {
                  const picks = geminiCoupon.selections[m.id] ?? m.picks;
                  const status: 'Banko' | 'Çifte' | 'Kapalı' =
                    picks.length === 1 ? 'Banko' : picks.length === 2 ? 'Çifte' : 'Kapalı';
                  const isLocked = lockedIds.has(m.id);
                  const engMatch = engineMatches[idx] || currentMatches[idx];
                  const trap = engMatch
                    ? evaluateTrapRisk(engMatch, getBlendedWeights(engMatch, ytChannels, geminiCoupon))
                    : { isTrap: false, reason: '' };
                  const statusCls =
                    status === 'Banko'
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : status === 'Çifte'
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : 'bg-blue-50 text-blue-800 border-blue-200';

                  return (
                    <tr
                      key={m.id}
                      className={`hover:bg-slate-50/90 ${isLocked ? 'bg-amber-50/25' : ''}`}
                    >
                      <td className="px-3 py-2.5 align-middle whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold text-slate-900">{m.id}.</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              m.league === 'TR'
                                ? 'bg-red-50 text-red-700 border border-red-200'
                                : 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                            }`}
                          >
                            {m.league}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-500 mt-0.5 font-mono">{m.date}</div>
                      </td>

                      <td className="px-3 py-2.5 align-middle whitespace-nowrap">
                        <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                          <TeamCrest name={m.home} size="xs" />
                          <span>{m.home}</span>
                          <span className="text-slate-400">–</span>
                          <TeamCrest name={m.away} size="xs" />
                          <span>{m.away}</span>
                          {trap.isTrap && (
                            <span
                              title={trap.reason}
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-amber-300 bg-amber-50 text-[10px] font-bold text-amber-800"
                            >
                              <AlertTriangle className="w-3 h-3 text-amber-600" />
                              <span>Tuzak</span>
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-3 py-2.5 align-middle min-w-[165px]">
                        <div className="flex items-center justify-between text-[10px] font-mono font-semibold mb-1">
                          <span className="text-emerald-700">1: %{m.pct['1']}</span>
                          <span className="text-amber-700">0: %{m.pct.X}</span>
                          <span className="text-blue-700">2: %{m.pct['2']}</span>
                        </div>
                        <div className="h-1.5 w-full rounded-full overflow-hidden flex bg-slate-100">
                          <div className="bg-emerald-500" style={{ width: `${m.pct['1']}%` }} />
                          <div className="bg-amber-400" style={{ width: `${m.pct.X}%` }} />
                          <div className="bg-blue-500" style={{ width: `${m.pct['2']}%` }} />
                        </div>
                      </td>

                      <td className="px-3 py-2.5 align-middle">
                        <div className="flex items-center justify-center gap-1">
                          {PICK_OPTIONS.map((opt) => {
                            const active = picks.includes(opt);
                            return (
                              <button
                                key={opt}
                                type="button"
                                onClick={() => handleToggleMatchPick(m.id, opt)}
                                className={`w-7 h-7 rounded-md font-mono font-bold text-xs border transition-all cursor-pointer ${
                                  active
                                    ? opt === '1'
                                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                                      : opt === 'X'
                                        ? 'bg-amber-500 text-white border-amber-500 shadow-2xs'
                                        : 'bg-blue-600 text-white border-blue-600 shadow-2xs'
                                    : 'bg-white text-slate-500 border-slate-200 hover:border-slate-400'
                                }`}
                              >
                                {PICK_LABELS[opt]}
                              </button>
                            );
                          })}

                          <button
                            type="button"
                            onClick={() => handleToggleLock(m.id)}
                            title={
                              isLocked
                                ? 'Maç kilidini kaldır'
                                : 'Bu maçı kilitle (yeniden oluşturmada sabit kalır)'
                            }
                            className={`ml-1 w-7 h-7 rounded-md inline-flex items-center justify-center border transition-colors cursor-pointer ${
                              isLocked
                                ? 'bg-amber-100 text-amber-800 border-amber-400'
                                : 'bg-white text-slate-400 border-slate-200 hover:text-slate-700'
                            }`}
                          >
                            {isLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      </td>

                      <td className="px-3 py-2.5 align-middle whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <span className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${statusCls}`}>
                            {status}
                          </span>
                          {isLocked && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-100 text-amber-800 border border-amber-300">
                              Kilitli
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-3 py-2.5 align-middle text-slate-600 max-w-sm leading-relaxed">
                        {m.reason}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Bottom Summary + Filter Output + One-Click Actions */}
          <div className="p-5 bg-slate-50/90 border-t border-slate-200 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 tabular-nums">
              <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                <div className="text-[11px] font-medium text-slate-500">Toplam Kolon Sayısı</div>
                <div className="text-xl font-mono font-bold text-slate-900 mt-0.5">
                  {cols.length.toLocaleString('tr-TR')} Kolon
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Ham: {(generation?.rawTotal ?? 0).toLocaleString('tr-TR')} → Filtreli:{' '}
                  {(generation?.filteredBeforeReduce ?? 0).toLocaleString('tr-TR')}
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                <div className="text-[11px] font-medium text-slate-500">Toplam Kupon Tutarı</div>
                <div
                  className={`text-xl font-mono font-bold mt-0.5 ${
                    inBudget ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {totalCostTL.toLocaleString('tr-TR')} TL
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {inBudget
                    ? `Hedef bütçe (${minTL}–${maxTL} TL) içinde`
                    : `Bütçe aralığı: ${minTL}–${maxTL} TL (${unitPrice} TL/kolon)`}
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                <div className="text-[11px] font-medium text-slate-500">Uygulanan Filtre Özeti</div>
                <div className="text-xs font-semibold text-slate-800 mt-1">
                  Mod:{' '}
                  {SYSTEM_MODES.find((s) => s.id === systemMode)?.label} · Sürpriz{' '}
                  {filters.totalSurpMin}–{filters.totalSurpMax} · Beraberlik {filters.drawMin}–
                  {filters.drawMax}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Ters {filters.upsetMin}–{filters.upsetMax} · Ardışık (1≤{filters.maxSeq1}, 0≤
                  {filters.maxSeqX}, 2≤{filters.maxSeq2}) ·{' '}
                  {generation?.payoutBand?.label || '–'}
                </div>
              </div>
            </div>

            {cols.length === 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                <span>
                  Seçili filtre sınırları tüm kolonları eledi. Sınırları genişletebilir veya “Bütçeye
                  Sığdır” / “Sıfırla” butonlarını kullanabilirsiniz.
                </span>
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="px-2.5 py-1 rounded-md text-[11px] font-bold bg-amber-600 text-white cursor-pointer"
                >
                  Filtreleri Sıfırla
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={couponName}
                  onChange={(e) => setCouponName(e.target.value)}
                  placeholder="Kupon adı (isteğe bağlı)"
                  aria-label="Gemini kupon kayıt adı"
                  className="w-44 px-3 py-2 rounded-lg text-xs bg-white border border-slate-300 text-slate-900 placeholder-slate-400 focus:border-emerald-600 focus:outline-none"
                />

                <button
                  type="button"
                  onClick={handleCopyCoupon}
                  disabled={cols.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-white hover:bg-slate-100 disabled:opacity-50 text-slate-800 border border-slate-300 transition-colors cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Kuponu Kopyala</span>
                </button>

                {isAdmin && (
                  <button
                    type="button"
                    onClick={handleTransferToPool}
                    disabled={cols.length === 0}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white shadow-xs transition-colors cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Mevcut Kupon Havuzuna Aktar</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleTransferToBulletin}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 transition-colors cursor-pointer"
                >
                  <ArrowRight className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Bültene Aktar</span>
                </button>
              </div>
            </div>

            {cols.length > 0 && (
              <details className="bg-white border border-slate-200 rounded-xl p-3 text-xs">
                <summary className="cursor-pointer font-semibold text-slate-800 select-none">
                  Filtrelenmiş {cols.length.toLocaleString('tr-TR')} Kolon Listesini Göster / Gizle
                </summary>
                <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-60 overflow-y-auto font-mono tabular-nums">
                  {cols.slice(0, 300).map((c, idx) => (
                    <div
                      key={idx}
                      className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 flex items-center justify-between"
                    >
                      <span className="text-slate-400">#{idx + 1}</span>
                      <span className="text-slate-900 font-bold tracking-wider">
                        {c.map((p) => PICK_LABELS[p]).join('-')}
                      </span>
                    </div>
                  ))}
                </div>
              </details>
            )}

            {geminiCoupon.groundingSources && geminiCoupon.groundingSources.length > 0 && (
              <div className="pt-2 border-t border-slate-200/80 space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-600">
                  Dış Kaynak Doğrulama Kaynakları
                </div>
                <div className="flex flex-wrap gap-2">
                  {geminiCoupon.groundingSources.map((src, i) => (
                    <a
                      key={i}
                      href={src.uri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-white border border-slate-200 text-slate-700 hover:border-emerald-400 hover:text-emerald-700 transition-colors"
                    >
                      <span className="truncate max-w-[200px]">{src.title}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      ) : (
        /* Pre-Generation Interactive Lock & Empty State */
        <section className="bg-white border border-slate-200/90 rounded-2xl shadow-xs p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700">
                <Filter className="w-3.5 h-3.5" />
                <span>
                  {isAdmin
                    ? 'Oluşturma Öncesi Kilitli Maç & Bütçe Hazırlığı'
                    : 'Haftanın Vitrin YZ Kuponu Henüz Oluşturulmadı'}
                </span>
              </div>
              <p className="text-xs text-slate-600">
                {isAdmin
                  ? '“Kupon Yap / Oluştur” butonuna bastığınızda veritabanında zaten kayıtlı olan güncel hafta bülteni, oynanma oranları ve sakatlık/kadro analizleri tek bir düşük kotayla (web araması açmadan) değerlendirilir. Kadro ve bülten verilerini yenilemek için istediğiniz zaman “Verileri Güncelle” butonunu kullanabilirsiniz.'
                  : 'Yetkili kullanıcı bu hafta için Gemini kuponu oluşturup veritabanına kaydettiğinde burada salt okunur olarak görüntülenebilir.'}
              </p>
            </div>

            {isAdmin && (
              <button
                type="button"
                disabled={isLoading}
                onClick={() => void handleGenerateWithGemini(false)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Kupon Hazırlanıyor...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Kupon Yap / Oluştur</span>
                  </>
                )}
              </button>
            )}
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs tabular-nums">
            {currentMatches.map((m) => {
              const picks = preSelections[m.id] ?? [];
              const isLocked = lockedIds.has(m.id);
              return (
                <div
                  key={m.id}
                  className={`border rounded-xl px-3 py-2 flex items-center justify-between gap-2 ${
                    isLocked ? 'border-amber-300 bg-amber-50/40' : 'border-slate-200 bg-slate-50/50'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-800 truncate">
                      <span className="font-mono text-slate-400 mr-1">{m.id}.</span>
                      {m.home} – {m.away}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      <span className="font-mono mr-1.5">{m.date}</span>
                      · {isLocked ? `Kilitli: ${picks.map((p) => PICK_LABELS[p]).join('/')}` : 'Gemini belirleyecek'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {PICK_OPTIONS.map((opt) => {
                      const active = picks.includes(opt);
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => handleToggleMatchPick(m.id, opt)}
                          className={`w-6 h-6 rounded font-mono font-bold text-[11px] border cursor-pointer ${
                            active
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'bg-white text-slate-600 border-slate-300'
                          }`}
                        >
                          {PICK_LABELS[opt]}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
