import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  Bot,
  CalendarDays,
  Info,
  ListChecks,
  Lock,
  LogOut,
  RefreshCw,
  Settings,
  ShieldCheck,
  Ticket,
  Trophy,
  Tv,
  Upload
} from 'lucide-react';
import { BulletinTab } from './components/BulletinTab';
import { HistoryTab } from './components/HistoryTab';
import { ImportBulletinModal, PackerModal, SettingsModal } from './components/Modals';
import { PinGate } from './components/PinGate';
import { PlayedTab } from './components/PlayedTab';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { SmartCouponStudioTab, StudioEngineMode } from './components/SmartCouponStudioTab';
import { YoutubeTab } from './components/YoutubeTab';
import { apiFetch, setInMemoryAuthToken, setOnUnauthorizedHandler } from './utils/api';
import {
  EMPTY_DELETED_IDS,
  mergeUserVaultStates,
  migrateLegacyV2ToVault
} from './utils/vaultSync';
import {
  createDefaultFilters,
  createDefaultMatches,
  DEFAULT_WEEK_NO,
  DEFAULT_YOUTUBE_CHANNELS
} from './data/defaultBulletin';
import {
  buildAiCoupon,
  recalculateAiVariantWithFilters,
  selectAiProfile
} from './engine/aiCoupon';
import {
  findChannelPickForMatch,
  generateFilteredColumns,
  getBlendedWeights,
  getDefaultFavorite,
  normalizeTeamKey,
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
  LiveBulletinState,
  LiveMatchStatus,
  MatchItem,
  PickOption,
  PlayedCoupon,
  SystemMode,
  TabId,
  UserVaultState,
  VaultDeletedIds,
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
  userNotesUpdatedAt: 'st_v3_user_notes_updated_at',
  ytChannels: 'st_v3_yt_channels',
  matchResults: 'st_v3_match_results',
  matchScores: 'st_v3_match_scores',
  aiCoupon: 'st_v3_ai_coupon',
  geminiCoupon: 'st_v3_gemini_coupon',
  liveBulletin: 'st_v3_live_bulletin',
  deletedIds: 'st_v3_deleted_ids',
  preferencesUpdatedAtISO: 'st_v3_prefs_updated_at'
};

const LIVE_SWITCH_DELAY_MS = 24 * 60 * 60 * 1000;
const RETRY_DELAYS_MS = [3000, 5000, 8000, 10000];

const DEFAULT_AI_COUPON: AiCouponData = {
  selections: {},
  columns: [],
  unitPrice: 10,
  minTL: 300,
  maxTL: 400,
  strategy: 'balanced'
};

function getFixtureSig(list: MatchItem[]): string {
  return list.map((m) => `${m.home}|${m.away}`).join(',');
}

function evaluateLiveCompletion(live: LiveBulletinState): {
  finishedCount: number;
  allFinished: boolean;
  estimatedFinishedAtMs: number | null;
} {
  if (!Array.isArray(live.matches) || live.matches.length !== 15) {
    return { finishedCount: 0, allFinished: false, estimatedFinishedAtMs: null };
  }
  let finishedCount = 0;
  let maxKickoffMs = 0;
  let allHaveKickoff = true;

  for (const m of live.matches) {
    const st = live.liveStatuses?.[m.id];
    const res = live.matchResults?.[m.id];
    const isDone = st?.state === 'post' || (Boolean(res) && st?.state !== 'in');
    if (isDone) {
      finishedCount++;
      const kMs = st?.kickoffISO ? Date.parse(st.kickoffISO) : NaN;
      if (Number.isFinite(kMs)) {
        if (kMs > maxKickoffMs) maxKickoffMs = kMs;
      } else {
        allHaveKickoff = false;
      }
    }
  }

  const allFinished = finishedCount === 15;
  if (!allFinished) {
    return { finishedCount, allFinished: false, estimatedFinishedAtMs: null };
  }

  const nowMs = Date.now();
  const estimatedFinishedAtMs =
    allHaveKickoff && maxKickoffMs > 0
      ? Math.min(nowMs, maxKickoffMs + 120 * 60 * 1000)
      : nowMs;

  return { finishedCount, allFinished: true, estimatedFinishedAtMs };
}

function withUpdatedLiveCompletion(live: LiveBulletinState): LiveBulletinState {
  const { allFinished, estimatedFinishedAtMs } = evaluateLiveCompletion(live);
  if (allFinished) {
    const existingMs = live.allFinishedAtISO ? Date.parse(live.allFinishedAtISO) : NaN;
    if (Number.isFinite(existingMs)) return live;
    return {
      ...live,
      allFinishedAtISO: new Date(estimatedFinishedAtMs ?? Date.now()).toISOString()
    };
  }
  if (live.allFinishedAtISO !== null) {
    return { ...live, allFinishedAtISO: null };
  }
  return live;
}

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

function readAdminLocalVault(fallbackWeekNo: number, currentMatches: MatchItem[]): UserVaultState {
  const defaultFilters = createDefaultFilters(currentMatches);
  return {
    weekNo: loadJson<number>(STORAGE_KEYS.weekNo, fallbackWeekNo),
    selections: loadJson<Record<number, PickOption[]>>(STORAGE_KEYS.selections, {}),
    customBanko: loadJson<Record<number, PickOption>>(STORAGE_KEYS.customBanko, {}),
    filters: loadJson<FilterConfig>(STORAGE_KEYS.filters, defaultFilters),
    customGroupIds: loadJson<number[]>(STORAGE_KEYS.customGroup, [4, 8, 9, 10]),
    customPresets: loadJson<FilterPreset[]>(STORAGE_KEYS.presets, []),
    playedCoupons: loadJson<PlayedCoupon[]>(STORAGE_KEYS.playedCoupons, []),
    historyWeeks: loadJson<HistoryWeek[]>(STORAGE_KEYS.historyWeeks, []),
    userNotes: loadJson<Record<number, string>>(STORAGE_KEYS.userNotes, {}),
    userNotesUpdatedAt: loadJson<Record<number, string>>(STORAGE_KEYS.userNotesUpdatedAt, {}),
    matchResults: loadJson<Record<number, PickOption | null>>(STORAGE_KEYS.matchResults, {}),
    matchScores: loadJson<Record<number, string>>(STORAGE_KEYS.matchScores, {}),
    aiCoupon: loadJson<AiCouponData>(STORAGE_KEYS.aiCoupon, DEFAULT_AI_COUPON),
    geminiCoupon: loadJson<GeminiCouponData | null>(STORAGE_KEYS.geminiCoupon, null),
    deletedIds: loadJson<VaultDeletedIds>(STORAGE_KEYS.deletedIds, EMPTY_DELETED_IDS),
    preferencesUpdatedAtISO: loadJson<string>(STORAGE_KEYS.preferencesUpdatedAtISO, '')
  };
}

const NAV_ITEMS: { id: TabId; label: string; mobileLabel: string; icon: React.ReactNode }[] = [
  { id: 'bulletin', label: 'Bülten & Filtre', mobileLabel: 'Bülten', icon: <ListChecks className="w-4 h-4" /> },
  { id: 'studio', label: 'Akıllı Kupon Stüdyosu', mobileLabel: 'Stüdyo', icon: <Bot className="w-4 h-4" /> },
  { id: 'youtube', label: 'YouTube', mobileLabel: 'YouTube', icon: <Tv className="w-4 h-4" /> },
  { id: 'played', label: 'Oynadıklarım', mobileLabel: 'Kuponlar', icon: <Ticket className="w-4 h-4" /> },
  { id: 'history', label: 'Geçmiş & Kasa', mobileLabel: 'Geçmiş', icon: <Archive className="w-4 h-4" /> }
];

export default function App() {
  // Always boots in Guest Mode ("Kullanıcı Girişi") with zero private data exposed
  const [authMode, setAuthMode] = useState<'guest' | 'admin'>('guest');
  const authModeRef = useRef<'guest' | 'admin'>('guest');
  useEffect(() => {
    authModeRef.current = authMode;
  }, [authMode]);

  const [authNeedsSetup, setAuthNeedsSetup] = useState(false);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dbHydrated, setDbHydrated] = useState(false);
  const [syncStatus, setSyncStatus] = useState<'idle' | 'syncing' | 'ready' | 'waking' | 'conflict'>('idle');
  const [cloudVersion, setCloudVersion] = useState<number>(0);
  const serverVersionRef = useRef<number>(0);
  const [winBannerDismissedKey, setWinBannerDismissedKey] = useState<string>('');

  const [activeTab, setActiveTab] = useState<TabId>('bulletin');
  const [studioMode, setStudioMode] = useState<StudioEngineMode>('local');
  const [lastManualUpdateISO, setLastManualUpdateISO] = useState<string | null>(null);
  const [isUpdatingData, setIsUpdatingData] = useState(false);
  const [weekNo, setWeekNo] = useState<number>(DEFAULT_WEEK_NO);
  const weekNoRef = useRef(weekNo);
  useEffect(() => {
    weekNoRef.current = weekNo;
  }, [weekNo]);

  const [matches, setMatches] = useState<MatchItem[]>(() => createDefaultMatches());
  const matchesRef = useRef(matches);
  useEffect(() => {
    matchesRef.current = matches;
  }, [matches]);

  const [selections, setSelections] = useState<Record<number, PickOption[]>>({});
  const [expandedMatchIds, setExpandedMatchIds] = useState<Set<number>>(() => new Set([1]));
  const [bulletinMode, setBulletinMode] = useState<BulletinMode>('play');
  const [matchResults, setMatchResults] = useState<Record<number, PickOption | null>>({});
  const [matchScores, setMatchScores] = useState<Record<number, string>>({});
  const [customBanko, setCustomBanko] = useState<Record<number, PickOption>>({});
  const [userNotes, setUserNotes] = useState<Record<number, string>>({});
  const [userNotesUpdatedAt, setUserNotesUpdatedAt] = useState<Record<number, string>>({});
  const unitPrice = 10;
  const [lastLiveSyncISO, setLastLiveSyncISO] = useState<string | null>(null);
  const [hasLiveMatch, setHasLiveMatch] = useState(false);
  const [filters, setFilters] = useState<FilterConfig>(() => createDefaultFilters(createDefaultMatches()));
  const [systemMode, setSystemMode] = useState<SystemMode>('exact');
  const [customGroupIds, setCustomGroupIds] = useState<Set<number>>(() => new Set([4, 8, 9, 10]));
  const [customPresets, setCustomPresets] = useState<FilterPreset[]>([]);
  const [ytChannels, setYtChannels] = useState<YouTubeChannel[]>(DEFAULT_YOUTUBE_CHANNELS);
  const ytChannelsRef = useRef(ytChannels);
  useEffect(() => {
    ytChannelsRef.current = ytChannels;
  }, [ytChannels]);
  const [playedCoupons, setPlayedCoupons] = useState<PlayedCoupon[]>([]);
  const [activePlayedCouponId, setActivePlayedCouponId] = useState<string>('all_played');
  const [historyWeeks, setHistoryWeeks] = useState<HistoryWeek[]>([]);
  const [aiCoupon, setAiCoupon] = useState<AiCouponData>(DEFAULT_AI_COUPON);
  const [geminiCoupon, setGeminiCoupon] = useState<GeminiCouponData | null>(null);
  const [deletedIds, setDeletedIds] = useState<VaultDeletedIds>(EMPTY_DELETED_IDS);
  const [preferencesUpdatedAtISO, setPreferencesUpdatedAtISO] = useState<string>('');

  const [liveBulletin, setLiveBulletin] = useState<LiveBulletinState>(() => ({
    weekNo: DEFAULT_WEEK_NO,
    matches: createDefaultMatches(),
    matchResults: {},
    matchScores: {},
    liveStatuses: {},
    allFinishedAtISO: null
  }));
  const liveBulletinRef = useRef(liveBulletin);
  useEffect(() => {
    liveBulletinRef.current = liveBulletin;
  }, [liveBulletin]);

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
    const t = setTimeout(() => setToastMsg(null), 3500);
    return () => clearTimeout(t);
  }, [toastMsg]);

  const touchPreferences = useCallback(() => {
    setPreferencesUpdatedAtISO(new Date().toISOString());
  }, []);

  // LocalStorage persistence runs ONLY in Admin Mode AND ONLY after strict 200 OK cloud hydration!
  // Guest Mode never reads or writes user-private localStorage keys.
  useEffect(() => {
    if (authMode !== 'admin' || !dbHydrated) return;
    saveJson(STORAGE_KEYS.weekNo, weekNo);
  }, [authMode, dbHydrated, weekNo]);
  useEffect(() => {
    if (authMode !== 'admin' || !dbHydrated) return;
    saveJson(STORAGE_KEYS.selections, selections);
  }, [authMode, dbHydrated, selections]);
  useEffect(() => {
    if (authMode !== 'admin' || !dbHydrated) return;
    saveJson(STORAGE_KEYS.customBanko, customBanko);
  }, [authMode, dbHydrated, customBanko]);
  useEffect(() => {
    if (authMode !== 'admin' || !dbHydrated) return;
    saveJson(STORAGE_KEYS.filters, filters);
  }, [authMode, dbHydrated, filters]);
  useEffect(() => {
    if (authMode !== 'admin' || !dbHydrated) return;
    saveJson(STORAGE_KEYS.customGroup, Array.from(customGroupIds));
  }, [authMode, dbHydrated, customGroupIds]);
  useEffect(() => {
    if (authMode !== 'admin' || !dbHydrated) return;
    saveJson(STORAGE_KEYS.presets, customPresets);
  }, [authMode, dbHydrated, customPresets]);
  useEffect(() => {
    if (authMode !== 'admin' || !dbHydrated) return;
    saveJson(STORAGE_KEYS.playedCoupons, playedCoupons);
  }, [authMode, dbHydrated, playedCoupons]);
  useEffect(() => {
    if (authMode !== 'admin' || !dbHydrated) return;
    saveJson(STORAGE_KEYS.historyWeeks, historyWeeks);
  }, [authMode, dbHydrated, historyWeeks]);
  useEffect(() => {
    if (authMode !== 'admin' || !dbHydrated) return;
    saveJson(STORAGE_KEYS.userNotes, userNotes);
  }, [authMode, dbHydrated, userNotes]);
  useEffect(() => {
    if (authMode !== 'admin' || !dbHydrated) return;
    saveJson(STORAGE_KEYS.userNotesUpdatedAt, userNotesUpdatedAt);
  }, [authMode, dbHydrated, userNotesUpdatedAt]);
  useEffect(() => {
    if (authMode !== 'admin' || !dbHydrated) return;
    saveJson(STORAGE_KEYS.matchResults, matchResults);
  }, [authMode, dbHydrated, matchResults]);
  useEffect(() => {
    if (authMode !== 'admin' || !dbHydrated) return;
    saveJson(STORAGE_KEYS.matchScores, matchScores);
  }, [authMode, dbHydrated, matchScores]);
  useEffect(() => {
    if (authMode !== 'admin' || !dbHydrated) return;
    saveJson(STORAGE_KEYS.aiCoupon, aiCoupon);
  }, [authMode, dbHydrated, aiCoupon]);
  useEffect(() => {
    if (authMode !== 'admin' || !dbHydrated) return;
    saveJson(STORAGE_KEYS.geminiCoupon, geminiCoupon);
  }, [authMode, dbHydrated, geminiCoupon]);
  useEffect(() => {
    if (authMode !== 'admin' || !dbHydrated) return;
    saveJson(STORAGE_KEYS.deletedIds, deletedIds);
  }, [authMode, dbHydrated, deletedIds]);
  useEffect(() => {
    if (authMode !== 'admin' || !dbHydrated) return;
    saveJson(STORAGE_KEYS.preferencesUpdatedAtISO, preferencesUpdatedAtISO);
  }, [authMode, dbHydrated, preferencesUpdatedAtISO]);
  useEffect(() => {
    if (authMode !== 'admin' || !dbHydrated) return;
    saveJson(STORAGE_KEYS.liveBulletin, liveBulletin);
  }, [authMode, dbHydrated, liveBulletin]);

  // Synchronized User Vault ONLY (strictly excludes public matches, ytChannels, liveStatuses)
  const userVaultPayload: UserVaultState = useMemo(
    () => ({
      weekNo,
      selections,
      customBanko,
      filters,
      customGroupIds: Array.from(customGroupIds),
      customPresets,
      playedCoupons,
      historyWeeks,
      userNotes,
      userNotesUpdatedAt,
      matchResults,
      matchScores,
      aiCoupon,
      geminiCoupon,
      deletedIds,
      preferencesUpdatedAtISO
    }),
    [
      weekNo,
      selections,
      customBanko,
      filters,
      customGroupIds,
      customPresets,
      playedCoupons,
      historyWeeks,
      userNotes,
      userNotesUpdatedAt,
      matchResults,
      matchScores,
      aiCoupon,
      geminiCoupon,
      deletedIds,
      preferencesUpdatedAtISO
    ]
  );

  const userVaultRef = useRef(userVaultPayload);
  useEffect(() => {
    userVaultRef.current = userVaultPayload;
  }, [userVaultPayload]);

  const syncSkipRef = useRef(false);
  const lastSyncedJsonRef = useRef('');
  const dirtySinceHydrateRef = useRef(false);
  const retryTimerRef = useRef<number | null>(null);
  const retryAttemptRef = useRef(0);

  const clearPrivateStateForGuest = useCallback(() => {
    syncSkipRef.current = false;
    lastSyncedJsonRef.current = '';
    dirtySinceHydrateRef.current = false;
    serverVersionRef.current = 0;
    setCloudVersion(0);
    setDbHydrated(false);
    setSyncStatus('idle');
    setSelections({});
    setCustomBanko({});
    setCustomPresets([]);
    setPlayedCoupons([]);
    setActivePlayedCouponId('all_played');
    setHistoryWeeks([]);
    setUserNotes({});
    setUserNotesUpdatedAt({});
    setMatchResults({});
    setMatchScores({});
    setGeminiCoupon(null);
    setDeletedIds(EMPTY_DELETED_IDS);
    setPreferencesUpdatedAtISO('');
    setFilters(createDefaultFilters(matchesRef.current));
    setCustomGroupIds(new Set([4, 8, 9, 10]));
    setAiCoupon(
      matchesRef.current.length === 15
        ? buildAiCoupon({
            matches: matchesRef.current,
            ytChannels,
            geminiCoupon: null,
            unitPrice,
            minTL: 300,
            maxTL: 400,
            strategy: 'balanced',
            preferredProfile: 'wide'
          })
        : DEFAULT_AI_COUPON
    );
  }, [unitPrice, ytChannels]);

  const applyVaultSnapshot = useCallback((vault: UserVaultState, updateBaselineJson?: string) => {
    syncSkipRef.current = true;
    if (typeof vault.weekNo === 'number' && Number.isInteger(vault.weekNo)) {
      setWeekNo(vault.weekNo);
    }
    setSelections(vault.selections || {});
    setCustomBanko(vault.customBanko || {});
    if (vault.filters) {
      setFilters(vault.filters);
    }
    if (Array.isArray(vault.customGroupIds)) {
      setCustomGroupIds(new Set(vault.customGroupIds));
    }
    setCustomPresets(Array.isArray(vault.customPresets) ? vault.customPresets : []);
    setPlayedCoupons(Array.isArray(vault.playedCoupons) ? vault.playedCoupons : []);
    setHistoryWeeks(Array.isArray(vault.historyWeeks) ? vault.historyWeeks : []);
    setUserNotes(vault.userNotes || {});
    setUserNotesUpdatedAt(vault.userNotesUpdatedAt || {});
    setMatchResults(vault.matchResults || {});
    setMatchScores(vault.matchScores || {});
    if (vault.aiCoupon && typeof vault.aiCoupon === 'object') {
      setAiCoupon(vault.aiCoupon);
    }
    setGeminiCoupon(vault.geminiCoupon ?? null);
    setDeletedIds(vault.deletedIds || EMPTY_DELETED_IDS);
    setPreferencesUpdatedAtISO(vault.preferencesUpdatedAtISO || '');

    // Apply user's saved manual live results into liveBulletin if fixture matches
    if (vault.matchResults && Object.keys(vault.matchResults).length > 0) {
      setLiveBulletin((prev) =>
        withUpdatedLiveCompletion({
          ...prev,
          matchResults: { ...prev.matchResults, ...vault.matchResults },
          matchScores: vault.matchScores
            ? { ...prev.matchScores, ...vault.matchScores }
            : prev.matchScores
        })
      );
    }

    if (updateBaselineJson !== undefined) {
      lastSyncedJsonRef.current = updateBaselineJson;
    }
  }, []);

  // Verify PIN session status on mount without blocking initial Guest Mode view
  useEffect(() => {
    setOnUnauthorizedHandler(() => {
      if (authModeRef.current === 'admin') {
        clearPrivateStateForGuest();
        setAuthMode('guest');
        setPinModalOpen(true);
        showToast('Yetkili oturumunuz sona erdi. Devam etmek için tekrar PIN girin.');
      } else {
        setPinModalOpen(true);
        showToast('Bu işlem için Yetkili Girişi (PIN) gereklidir.');
      }
    });

    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch('/api/auth/status');
        if (!res.ok) return;
        const data = (await res.json()) as {
          authenticated?: boolean;
          needsSetup?: boolean;
        };
        if (cancelled) return;
        setAuthNeedsSetup(Boolean(data.needsSetup));
        if (data.authenticated) {
          setAuthMode('admin');
        }
      } catch {
        // Stay cleanly in Guest Mode if offline
      }
    })();

    return () => {
      cancelled = true;
      setOnUnauthorizedHandler(null);
    };
  }, [clearPrivateStateForGuest, showToast]);

  const scheduleHydrationRetry = useCallback((retryFn: (seedIfEmpty: boolean) => Promise<void>) => {
    if (authModeRef.current !== 'admin') return;
    if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
    const delay = RETRY_DELAYS_MS[Math.min(retryAttemptRef.current, RETRY_DELAYS_MS.length - 1)];
    retryAttemptRef.current += 1;
    retryTimerRef.current = window.setTimeout(() => {
      if (authModeRef.current === 'admin') {
        void retryFn(true);
      }
    }, delay);
  }, []);

  // Strict dbHydrated protection: NEVER call setDbHydrated(true) in catch/finally or on !res.ok!
  // Only unlock cloud writes once HTTP 200 OK with valid payload succeeds.
  const fetchServerState = useCallback(
    async (seedIfEmpty: boolean) => {
      if (authModeRef.current !== 'admin') return;
      try {
        const res = await apiFetch('/api/state');
        if (!res.ok) {
          if (res.status !== 401) {
            setSyncStatus('waking');
            scheduleHydrationRetry(fetchServerState);
          }
          return;
        }

        const payload = (await res.json()) as {
          exists?: boolean;
          state?: (Partial<UserVaultState> & Record<string, unknown>) | null;
          version?: number;
        };
        if (!payload || typeof payload !== 'object') {
          setSyncStatus('waking');
          scheduleHydrationRetry(fetchServerState);
          return;
        }

        retryAttemptRef.current = 0;
        if (retryTimerRef.current) {
          window.clearTimeout(retryTimerRef.current);
          retryTimerRef.current = null;
        }

        const remoteVersion = typeof payload.version === 'number' ? payload.version : 0;
        serverVersionRef.current = remoteVersion;
        setCloudVersion(remoteVersion);

        // On initial hydration (!dbHydrated), use cached Admin st_v3_* baseline ONLY so pre-login Guest clicks never overwrite Neon cloud preferences
        const localBaseline = !dbHydrated
          ? readAdminLocalVault(weekNoRef.current, matchesRef.current)
          : userVaultRef.current;

        if (payload.exists && payload.state && typeof payload.state === 'object') {
          const merged = mergeUserVaultStates(localBaseline, payload.state, false);
          const mergedJson = JSON.stringify(merged);
          // Compare against remote normalized shape so local-only merged additions still trigger a PUT sync
          const remoteBaseline = mergeUserVaultStates(
            {
              ...localBaseline,
              playedCoupons: [],
              historyWeeks: [],
              customPresets: [],
              userNotes: {},
              userNotesUpdatedAt: {},
              deletedIds: EMPTY_DELETED_IDS,
              preferencesUpdatedAtISO: ''
            },
            payload.state,
            false
          );
          const remoteJson = JSON.stringify(remoteBaseline);

          applyVaultSnapshot(merged, remoteJson);
          // Re-load saved admin liveBulletin cache if valid (separate from UserVaultState)
          if (!dbHydrated) {
            const cachedLive = loadJson<LiveBulletinState | null>(STORAGE_KEYS.liveBulletin, null);
            if (cachedLive && Array.isArray(cachedLive.matches) && cachedLive.matches.length === 15) {
              setLiveBulletin((prev) =>
                getFixtureSig(cachedLive.matches) === getFixtureSig(prev.matches)
                  ? {
                      ...prev,
                      ...cachedLive,
                      matchResults: {
                        ...cachedLive.matchResults,
                        ...(merged.matchResults || {})
                      },
                      matchScores: {
                        ...cachedLive.matchScores,
                        ...(merged.matchScores || {})
                      }
                    }
                  : cachedLive
              );
            }
          }
          setDbHydrated(true);
          setSyncStatus(mergedJson !== remoteJson ? 'syncing' : 'ready');
        } else if (seedIfEmpty) {
          const initialJson = JSON.stringify(localBaseline);
          const putRes = await apiFetch('/api/state', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ state: localBaseline, expectedVersion: 0 })
          });

          if (putRes.status === 409) {
            const conflictData = (await putRes.json()) as {
              state?: Partial<UserVaultState>;
              version?: number;
            };
            const merged = mergeUserVaultStates(localBaseline, conflictData.state || {}, true);
            const v = typeof conflictData.version === 'number' ? conflictData.version : 1;
            serverVersionRef.current = v;
            setCloudVersion(v);
            applyVaultSnapshot(merged, JSON.stringify(conflictData.state || {}));
            setDbHydrated(true);
            setSyncStatus('syncing');
            return;
          }

          if (!putRes.ok) {
            setSyncStatus('waking');
            scheduleHydrationRetry(fetchServerState);
            return;
          }

          const putData = (await putRes.json()) as { version?: number };
          const newV = typeof putData.version === 'number' ? putData.version : 1;
          serverVersionRef.current = newV;
          setCloudVersion(newV);
          applyVaultSnapshot(localBaseline, initialJson);
          setDbHydrated(true);
          setSyncStatus('ready');
        } else {
          setDbHydrated(true);
          setSyncStatus('ready');
        }
      } catch {
        setSyncStatus('waking');
        scheduleHydrationRetry(fetchServerState);
      }
    },
    [applyVaultSnapshot, dbHydrated, scheduleHydrationRetry]
  );

  useEffect(() => {
    if (authMode !== 'admin') {
      if (retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      retryAttemptRef.current = 0;
      setDbHydrated(false);
      return;
    }
    setSyncStatus('waking');
    void fetchServerState(true);
    return () => {
      if (retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };
  }, [authMode, fetchServerState]);

  // Debounced Neon PostgreSQL sync with Optimistic Locking (expectedVersion) & 409 Merge-and-Retry
  useEffect(() => {
    if (authMode !== 'admin' || !dbHydrated) return;
    if (syncSkipRef.current) {
      syncSkipRef.current = false;
      return;
    }
    const serialized = JSON.stringify(userVaultPayload);
    if (serialized === lastSyncedJsonRef.current) return;

    dirtySinceHydrateRef.current = true;
    const timer = window.setTimeout(() => {
      void (async () => {
        setSyncStatus('syncing');
        let candidateVault = userVaultPayload;
        let candidateJson = serialized;

        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const res = await apiFetch('/api/state', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                state: candidateVault,
                expectedVersion: serverVersionRef.current
              })
            });

            if (res.status === 409) {
              setSyncStatus('conflict');
              const conflictBody = (await res.json()) as {
                state?: Partial<UserVaultState>;
                version?: number;
              };
              const remoteVersion =
                typeof conflictBody.version === 'number'
                  ? conflictBody.version
                  : serverVersionRef.current + 1;
              serverVersionRef.current = remoteVersion;
              setCloudVersion(remoteVersion);

              candidateVault = mergeUserVaultStates(
                candidateVault,
                conflictBody.state || {},
                true
              );
              candidateJson = JSON.stringify(candidateVault);
              continue;
            }

            if (!res.ok) {
              setSyncStatus('waking');
              break;
            }

            const okBody = (await res.json()) as { version?: number };
            const newVersion =
              typeof okBody.version === 'number'
                ? okBody.version
                : serverVersionRef.current + 1;
            serverVersionRef.current = newVersion;
            setCloudVersion(newVersion);

            if (attempt > 0) {
              applyVaultSnapshot(candidateVault, candidateJson);
              showToast('Başka cihazdaki değişikliklerle otomatik birleştirildi.');
            } else {
              lastSyncedJsonRef.current = candidateJson;
            }
            setSyncStatus('ready');
            break;
          } catch {
            setSyncStatus('waking');
            break;
          }
        }
        dirtySinceHydrateRef.current = false;
      })();
    }, 700);

    return () => window.clearTimeout(timer);
  }, [authMode, dbHydrated, userVaultPayload, applyVaultSnapshot, showToast]);

  // Pull remote updates when returning to tab/app on mobile or desktop
  useEffect(() => {
    if (authMode !== 'admin' || !dbHydrated) return;
    const handleFocus = () => {
      if (!dirtySinceHydrateRef.current) {
        void fetchServerState(false);
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && !dirtySinceHydrateRef.current) {
        void fetchServerState(false);
      }
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [authMode, dbHydrated, fetchServerState]);

  const handleAdminLogout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network failure during logout
    }
    setInMemoryAuthToken(null);
    clearPrivateStateForGuest();
    setAuthMode('guest');
    showToast('Yetkili modundan çıkış yapıldı. Misafir moduna geçildi.');
  }, [clearPrivateStateForGuest, showToast]);

  const liveFixtureSig = useMemo(
    () => getFixtureSig(liveBulletin.matches),
    [liveBulletin.matches]
  );
  const playFixtureSig = useMemo(() => getFixtureSig(matches), [matches]);

  // Stamp legacy coupons that have no fixtureSig with the currently tracked live week so future weeks don't mix
  useEffect(() => {
    if (authMode !== 'admin' || !dbHydrated || !liveFixtureSig) return;
    setPlayedCoupons((prev) => {
      if (!prev.some((c) => !c.fixtureSig)) return prev;
      const nowISO = new Date().toISOString();
      return prev.map((c) =>
        c.fixtureSig
          ? c
          : {
              ...c,
              weekNo: liveBulletin.weekNo,
              fixtureSig: liveFixtureSig,
              updatedAtISO: c.updatedAtISO || nowISO
            }
      );
    });
  }, [authMode, dbHydrated, liveFixtureSig, liveBulletin.weekNo]);

  const liveWeekPlayedCoupons = useMemo(() => {
    return playedCoupons.filter((c) => !c.fixtureSig || c.fixtureSig === liveFixtureSig);
  }, [playedCoupons, liveFixtureSig]);

  // Automatic 13 / 14 / 15 Win Detection & Notification across played coupons of the live tracked week
  const winSummary = useMemo(() => {
    const playedList = liveWeekPlayedCoupons.filter((c) => c.isPlayed && c.columns.length > 0);
    let won15 = 0;
    let won14 = 0;
    let won13 = 0;
    const couponNames: string[] = [];

    for (const cp of playedList) {
      let cpWon = false;
      for (const col of cp.columns) {
        let correct = 0;
        for (let i = 0; i < liveBulletin.matches.length; i++) {
          const res = liveBulletin.matchResults[liveBulletin.matches[i].id];
          if (res && col[i] === res) correct++;
        }
        if (correct === 15) {
          won15++;
          cpWon = true;
        } else if (correct === 14) {
          won14++;
          cpWon = true;
        } else if (correct === 13) {
          won13++;
          cpWon = true;
        }
      }
      if (cpWon) {
        couponNames.push(cp.name.replace(/\s*\([^)]*\)\s*$/, '').trim());
      }
    }

    return {
      won15,
      won14,
      won13,
      totalWinningCols: won15 + won14 + won13,
      couponNames,
      signature: `${liveFixtureSig}:${won15}:${won14}:${won13}`
    };
  }, [liveWeekPlayedCoupons, liveBulletin.matches, liveBulletin.matchResults, liveFixtureSig]);

  const prevWinCountRef = useRef<number | null>(null);
  useEffect(() => {
    if (authMode === 'admin' && !dbHydrated) {
      prevWinCountRef.current = null;
      return;
    }
    const nextTotal = winSummary.won15 * 10000 + winSummary.won14 * 100 + winSummary.won13;
    if (prevWinCountRef.current === null) {
      prevWinCountRef.current = nextTotal;
      return;
    }
    const prevTotal = prevWinCountRef.current;
    prevWinCountRef.current = nextTotal;

    if (nextTotal > prevTotal && winSummary.totalWinningCols > 0) {
      const parts = [
        winSummary.won15 > 0 ? `${winSummary.won15} kolon 15 BİLDİ` : '',
        winSummary.won14 > 0 ? `${winSummary.won14} kolon 14 BİLDİ` : '',
        winSummary.won13 > 0 ? `${winSummary.won13} kolon 13 BİLDİ` : ''
      ].filter(Boolean);
      showToast(`TEBRİKLER! Kazanç Bildirimi: ${parts.join(' · ')}`);
    }
  }, [authMode, dbHydrated, winSummary, showToast]);

  const excludedColumnKeys = useMemo(() => {
    const set = new Set<string>();
    playedCoupons.forEach((cp) => {
      if (!cp.isPlayed) return;
      if (cp.fixtureSig && cp.fixtureSig !== playFixtureSig) return;
      cp.columns.forEach((col) => set.add(col.join('')));
    });
    return set;
  }, [playedCoupons, playFixtureSig]);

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

  // Compute AI coupon automatically in both Guest Mode and hydrated Admin Mode
  useEffect(() => {
    if ((authMode === 'admin' && !dbHydrated) || matches.length !== 15) return;
    if (
      aiCoupon.columns.length === 0 ||
      !aiCoupon.stats ||
      !aiCoupon.variants ||
      !aiCoupon.variants.g14 ||
      !aiCoupon.variants.g13 ||
      !aiCoupon.variants.g12 ||
      !aiCoupon.appliedFilters ||
      !aiCoupon.systemMode ||
      !aiCoupon.comment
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
  }, [authMode, dbHydrated, matches]);

  // Clear stale Gemini coupon if the app bulletin has moved to another week while geminiCoupon holds an older week
  useEffect(() => {
    if (!geminiCoupon || geminiCoupon.matches.length !== 15 || matches.length !== 15) return;
    if (geminiCoupon.isManual || geminiCoupon.searchDateLabel === 'Manuel') return;
    const activeSig = matches.map((m) => `${m.home}|${m.away}`).join(',');
    const gemSig = geminiCoupon.matches.map((m) => `${m.home}|${m.away}`).join(',');
    if (gemSig !== activeSig) {
      setGeminiCoupon(null);
    }
  }, [matches, geminiCoupon]);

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
  const handleTogglePick = useCallback(
    (matchId: number, opt: PickOption) => {
      setSelections((prev) => {
        const current = prev[matchId] ?? [];
        const exists = current.includes(opt);
        const nextArr = exists
          ? current.filter((x) => x !== opt)
          : PICK_OPTIONS.filter((o) => o === opt || current.includes(o));
        return { ...prev, [matchId]: nextArr };
      });
      touchPreferences();
    },
    [touchPreferences]
  );

  const handleSetAllFavorites = useCallback(() => {
    const next: Record<number, PickOption[]> = {};
    matches.forEach((m) => {
      next[m.id] = [getDefaultFavorite(m)];
    });
    setSelections(next);
    touchPreferences();
    showToast('Tüm maçlar için halkoyu favorileri seçildi.');
  }, [matches, showToast, touchPreferences]);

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
    touchPreferences();
    showToast('Karma model ağırlığına göre 1 kapalı + 5 çifte + 9 banko dolduruldu.');
  }, [matches, ytChannels, geminiCoupon, showToast, touchPreferences]);

  const handleClearSelections = useCallback(() => {
    setSelections({});
    touchPreferences();
    showToast('Tüm kupon tercihleri temizlendi.');
  }, [showToast, touchPreferences]);

  const handleToggleCustomBanko = useCallback(
    (matchId: number, opt: PickOption) => {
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
      touchPreferences();
    },
    [matches, touchPreferences]
  );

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
      touchPreferences();
      showToast(`"${preset.name}" şablonu uygulandı.`);
    },
    [showToast, touchPreferences]
  );

  const handleSavePreset = useCallback(() => {
    const nowISO = new Date().toISOString();
    const newPreset: FilterPreset = {
      id: `pr_${Date.now()}`,
      name: `Özel (${filters.totalSurpMin}–${filters.totalSurpMax} Sürpriz)`,
      totalSurpMin: filters.totalSurpMin,
      totalSurpMax: filters.totalSurpMax,
      drawMin: filters.drawMin,
      drawMax: filters.drawMax,
      upsetMin: filters.upsetMin,
      upsetMax: filters.upsetMax,
      updatedAtISO: nowISO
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
      const nowISO = now.toISOString();
      const id = `cp_${Date.now()}`;
      const newCoupon: PlayedCoupon = {
        id,
        name: `${cleanName} (${cols.length} Kolon · ${(cols.length * unitPrice).toLocaleString('tr-TR')} TL)`,
        createdAt: now.toLocaleString('tr-TR'),
        createdAtISO: nowISO,
        updatedAtISO: nowISO,
        unitPrice,
        isPlayed,
        weekNo: weekNoRef.current,
        fixtureSig: getFixtureSig(matchesRef.current),
        columns: cols.map((c) => [...c])
      };
      setPlayedCoupons((prev) => [newCoupon, ...prev]);
      setActivePlayedCouponId(id);
      showToast(
        authModeRef.current === 'admin'
          ? isPlayed
            ? `"${cleanName}" oynanan kuponlara ve buluta kaydedildi.`
            : `"${cleanName}" taslak olarak buluta kaydedildi.`
          : `"${cleanName}" oturum kuponlarına eklendi (Misafir modunda kalıcı kaydedilmez).`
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
      touchPreferences();
      showToast(
        `YZ 3 filtreli + 3 garantili kupon hazırladı (seçili: ${nextAi.columns.length} kolon · ${(nextAi.columns.length * unitPrice).toLocaleString('tr-TR')} TL).`
      );
    },
    [matches, ytChannels, geminiCoupon, unitPrice, aiCoupon.activeProfile, showToast, touchPreferences]
  );

  const handleSelectAiProfile = useCallback(
    (profile: AiFilterProfile) => {
      setAiCoupon((prev) => selectAiProfile(prev, profile));
      touchPreferences();
    },
    [touchPreferences]
  );

  const handleUpdateAiFilters = useCallback(
    (nextFilters: FilterConfig, nextSystemMode?: SystemMode) => {
      setAiCoupon((prev) =>
        recalculateAiVariantWithFilters({
          aiCoupon: prev,
          matches,
          ytChannels,
          geminiCoupon,
          nextFilters,
          nextSystemMode
        })
      );
      touchPreferences();
    },
    [matches, ytChannels, geminiCoupon, touchPreferences]
  );

  const handleResetAiFilters = useCallback(() => {
    setAiCoupon((prev) => {
      const activeProfile = prev.activeProfile || 'wide';
      const rebuilt = buildAiCoupon({
        matches,
        ytChannels,
        geminiCoupon,
        unitPrice,
        minTL: prev.minTL || 300,
        maxTL: prev.maxTL || 400,
        strategy: prev.strategy || 'balanced',
        preferredProfile: activeProfile
      });
      const freshVariant = rebuilt.variants?.[activeProfile];
      if (!freshVariant) return rebuilt;
      return {
        ...prev,
        selections: freshVariant.selections,
        columns: freshVariant.columns,
        appliedFilters: freshVariant.appliedFilters,
        systemMode: freshVariant.systemMode,
        customGroupIds: freshVariant.customGroupIds,
        stats: freshVariant.stats,
        variants: prev.variants
          ? { ...prev.variants, [activeProfile]: freshVariant }
          : rebuilt.variants
      };
    });
    touchPreferences();
    showToast('Aktif YZ kuponu filtreleri orijinal ayarlarına sıfırlandı.');
  }, [matches, ytChannels, geminiCoupon, unitPrice, showToast, touchPreferences]);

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
    touchPreferences();
    setActiveTab('bulletin');
    showToast('YZ tercihleri, filtreleri ve sistem modu bültene aktarıldı.');
  }, [
    aiCoupon.selections,
    aiCoupon.activeProfile,
    aiCoupon.variants,
    aiCoupon.appliedFilters,
    aiCoupon.systemMode,
    aiCoupon.customGroupIds,
    showToast,
    touchPreferences
  ]);

  const handleApplyYtConsensus = useCallback(() => {
    const next: Record<number, PickOption[]> = {};
    matches.forEach((m) => {
      const counts: Record<PickOption, number> = { '1': 0, X: 0, '2': 0 };
      let voters = 0;
      ytChannels.forEach((ch) => {
        const arr = findChannelPickForMatch(ch, m, weekNoRef.current);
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
    touchPreferences();
    setActiveTab('bulletin');
    showToast('YouTube kanallarının ortak görüşü bültene yüklendi.');
  }, [matches, ytChannels, showToast, touchPreferences]);

  const handleDedupeCoupons = useCallback(
    (onlyPlayed: boolean) => {
      const seen = new Set<string>();
      let removed = 0;
      let savedTl = 0;
      const nowISO = new Date().toISOString();
      const emptiedIds: string[] = [];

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
            if (uniqueCols.length === 0) {
              emptiedIds.push(cp.id);
            }
            const baseLabel = cp.name.replace(/\s*\(.*?\)\s*$/, '');
            copy[i] = {
              ...cp,
              updatedAtISO: nowISO,
              columns: uniqueCols,
              name: `${baseLabel} (${uniqueCols.length} Kolon · ${(uniqueCols.length * (cp.unitPrice || 10)).toLocaleString('tr-TR')} TL)`
            };
          }
        }
        return copy.filter((cp) => cp.columns.length > 0);
      });

      if (emptiedIds.length > 0) {
        setDeletedIds((prev) => {
          const nextCoupons = { ...prev.coupons };
          emptiedIds.forEach((id) => {
            nextCoupons[id] = nowISO;
          });
          return { ...prev, coupons: nextCoupons };
        });
      }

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
      const targetMatches = liveBulletin.matches;
      const targetResults = liveBulletin.matchResults;
      const playedMatches = targetMatches.filter((m) => !!targetResults[m.id]).length;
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
        for (let i = 0; i < targetMatches.length; i++) {
          if (targetResults[targetMatches[i].id] && col[i] === targetResults[targetMatches[i].id]) hits++;
        }
        if (hits > bestHit) bestHit = hits;
        return { col: col.join('-'), hits };
      });

      const now = new Date();
      const nowISO = now.toISOString();
      const entry: HistoryWeek = {
        id: `wk_${Date.now()}`,
        title: `${liveBulletin.weekNo}. Hafta Kuponu (${now.toLocaleDateString('tr-TR')})`,
        createdAtISO: nowISO,
        updatedAtISO: nowISO,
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
      showToast(
        authModeRef.current === 'admin'
          ? 'Hafta geçmiş arşive ve buluta eklendi.'
          : 'Hafta oturum arşivine eklendi (Misafir modunda kalıcı kaydedilmez).'
      );
    },
    [liveBulletin, showToast]
  );

  // Public cached bulletin, odds & intel loader — pure DB read (ZERO Gemini/web quota!)
  const applyAutoData = useCallback(async () => {
    try {
      const res = await apiFetch('/api/auto-data');
      if (!res.ok) return;
      const payload = await res.json();
      const data = payload?.bulletin;
      if (payload?.lastManualUpdateISO || payload?.intel?.updatedAtISO || payload?.bulletinFetchedAt) {
        setLastManualUpdateISO(
          payload.lastManualUpdateISO || payload?.intel?.updatedAtISO || payload?.bulletinFetchedAt
        );
      }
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

      const templateMatches = createDefaultMatches();
      const rawShowcase = payload?.showcaseGemini as
        | {
            weekNo?: number;
            fixtureSignature?: string;
            weekTitle?: string;
            strategySummary?: string;
            searchDateLabel?: string;
            generatedAtISO?: string;
            modelUsed?: string;
            matches?: GeminiCouponData['matches'];
            groundingSources?: GeminiCouponData['groundingSources'];
          }
        | null
        | undefined;
      const showcaseMap = new Map(
        Array.isArray(rawShowcase?.matches) ? rawShowcase.matches.map((gm) => [gm.id, gm]) : []
      );

      let hydratedMatches = matchesRef.current;

      if (data && Array.isArray(data.matches) && data.matches.length === 15) {
        const nextMatches: MatchItem[] = data.matches.map((srv: Partial<MatchItem>, idx: number) => {
          const base = templateMatches[idx];
          const id = srv.id ?? idx + 1;
          const intel = intelMap.get(id);
          const gm = showcaseMap.get(id);
          const srvMissingHome =
            srv.missing?.home && !srv.missing.home.toLowerCase().includes('google aramasıyla doldurulur')
              ? srv.missing.home
              : '';
          const srvMissingAway =
            srv.missing?.away && !srv.missing.away.toLowerCase().includes('google aramasıyla doldurulur')
              ? srv.missing.away
              : '';
          const gmHighlights =
            gm?.analysis && gm.analysis.length > 0
              ? gm.analysis
              : gm?.reason
                ? [gm.reason]
                : [];
          const srvHighlights = srv.highlights && srv.highlights.length > 0 ? srv.highlights : [];
          const nextHighlights =
            srvHighlights.length > 0
              ? srvHighlights
              : gmHighlights.length > 0
                ? gmHighlights
                : intel?.highlight
                  ? [intel.highlight]
                  : base?.highlights ?? [];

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

          const baseNote =
            srv.note && srv.note !== 'Yeni hafta bülteni.' ? srv.note : gm?.reason || base?.note || '';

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
            note: baseNote,
            live_score: srv.live_score,
            live_result: srv.live_result
          };
        });

        const oldKey = matchesRef.current.map((m) => `${m.home}|${m.away}`).join(',');
        const newKey = nextMatches.map((m) => `${m.home}|${m.away}`).join(',');
        const srvWeek = typeof data.week === 'number' ? data.week : weekNoRef.current;
        const allowBulletinReplace =
          oldKey === newKey ||
          weekNoRef.current === DEFAULT_WEEK_NO ||
          srvWeek >= weekNoRef.current;

        if (allowBulletinReplace) {
          hydratedMatches = nextMatches;
          setMatches((prev) => {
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

          if (oldKey === newKey) {
            const resUpdates: Record<number, PickOption | null> = {};
            const scoreUpdates: Record<number, string> = {};
            nextMatches.forEach((m) => {
              if (m.live_result) resUpdates[m.id] = m.live_result;
              if (m.live_score) scoreUpdates[m.id] = m.live_score;
            });
            if (getFixtureSig(liveBulletinRef.current.matches) === newKey) {
              setLiveBulletin((prev) =>
                withUpdatedLiveCompletion({
                  ...prev,
                  weekNo: srvWeek || prev.weekNo,
                  matches: nextMatches,
                  matchResults:
                    Object.keys(resUpdates).length > 0
                      ? { ...prev.matchResults, ...resUpdates }
                      : prev.matchResults,
                  matchScores:
                    Object.keys(scoreUpdates).length > 0
                      ? { ...prev.matchScores, ...scoreUpdates }
                      : prev.matchScores
                })
              );
            }
          } else {
            const initialPlaceholderSig = getFixtureSig(templateMatches);
            const curLive = liveBulletinRef.current;
            const curLiveSig = getFixtureSig(curLive.matches);
            const isEmptyPlaceholder =
              curLiveSig === initialPlaceholderSig &&
              srvWeek > DEFAULT_WEEK_NO &&
              Object.keys(curLive.matchResults).length === 0 &&
              Object.keys(curLive.matchScores).length === 0;

            if (isEmptyPlaceholder) {
              setLiveBulletin({
                weekNo: srvWeek,
                matches: nextMatches,
                matchResults: {},
                matchScores: {},
                liveStatuses: {},
                allFinishedAtISO: null
              });
            }

            if (authModeRef.current === 'guest' || dbHydrated) {
              setSelections({});
              setMatchResults({});
              setMatchScores({});
              setGeminiCoupon(null);
              setFilters(createDefaultFilters(nextMatches));
              touchPreferences();
              setAiCoupon((prevAi) =>
                buildAiCoupon({
                  matches: nextMatches,
                  ytChannels: ytChannelsRef.current,
                  geminiCoupon: null,
                  unitPrice,
                  minTL: prevAi.minTL || 300,
                  maxTL: prevAi.maxTL || 400,
                  strategy: prevAi.strategy || 'balanced',
                  preferredProfile: prevAi.activeProfile || 'wide'
                })
              );
            }
          }

          if (data.week && (authModeRef.current === 'guest' || dbHydrated)) {
            setWeekNo(data.week);
          }
        }
      }

      // Read-only weekly Gemini Showcase Coupon hydration (zero Gemini quota)
      if (rawShowcase && Array.isArray(rawShowcase.matches) && rawShowcase.matches.length === 15) {
        const showcaseSelections: Record<number, PickOption[]> = {};
        rawShowcase.matches.forEach((gm) => {
          showcaseSelections[gm.id] = gm.picks;
        });
        const targetMatches = hydratedMatches.length === 15 ? hydratedMatches : templateMatches;
        const showcaseData: GeminiCouponData = {
          weekNo: rawShowcase.weekNo,
          fixtureSignature: rawShowcase.fixtureSignature,
          weekTitle: rawShowcase.weekTitle || `${rawShowcase.weekNo || weekNoRef.current}. Hafta Vitrin YZ Kuponu`,
          strategySummary: rawShowcase.strategySummary || '',
          searchDateLabel: rawShowcase.searchDateLabel || '',
          generatedAtISO: rawShowcase.generatedAtISO || new Date().toISOString(),
          minTL: 300,
          maxTL: 400,
          unitPrice,
          strategy: 'balanced',
          systemMode: 'exact',
          matches: rawShowcase.matches,
          selections: showcaseSelections,
          lockedIds: [],
          filters: createDefaultFilters(targetMatches),
          groundingSources: rawShowcase.groundingSources || [],
          modelUsed: rawShowcase.modelUsed,
          fromCache: true,
          cachedAtISO: rawShowcase.generatedAtISO
        };
        if (authModeRef.current !== 'admin') {
          setGeminiCoupon(showcaseData);
        } else {
          setGeminiCoupon((prevGem) => {
            if (!prevGem || prevGem.matches.length !== 15) return showcaseData;
            const prevSig = prevGem.matches.map((m) => `${m.home}|${m.away}`).join(',');
            const activeSig = targetMatches.map((m) => `${m.home}|${m.away}`).join(',');
            return prevSig !== activeSig ? showcaseData : prevGem;
          });
        }
      } else if (authModeRef.current !== 'admin') {
        setGeminiCoupon(null);
      }

      // Strict week-isolated YouTube cache hydration
      const ytWeekPayload = payload?.youtubeWeek as
        | { weekNo?: number; fixtureSignature?: string; channels?: Partial<YouTubeChannel>[] }
        | null
        | undefined;
      if (ytWeekPayload && Array.isArray(ytWeekPayload.channels) && ytWeekPayload.channels.length > 0) {
        setYtChannels(
          ytWeekPayload.channels.map((ch, i) => ({
            id: ch.id ?? i + 1,
            channelId: ch.channelId,
            name: ch.name ?? `Kanal ${i + 1}`,
            handle: ch.handle,
            url: ch.url ?? '',
            videoUrl: ch.videoUrl || ch.url || '',
            videoPublishedAt: ch.videoPublishedAt,
            summary: ch.summary ?? '',
            weekNo: ch.weekNo ?? ytWeekPayload.weekNo,
            fixtureSig: ch.fixtureSig ?? ytWeekPayload.fixtureSignature,
            picks: ch.picks ?? {},
            comments: ch.comments ?? {},
            picksByKey: ch.picksByKey ?? {},
            commentsByKey: ch.commentsByKey ?? {},
            video_id: ch.video_id
          }))
        );
      } else if (ytWeekPayload === null) {
        setYtChannels(DEFAULT_YOUTUBE_CHANNELS);
      }
    } catch {
      // Keep current display quietly if cached DB load fails
    }
  }, [dbHydrated, touchPreferences, unitPrice]);

  const liveInFlightRef = useRef(false);

  // Public live score polling — runs in both Guest Mode and Admin Mode without writing to UserVaultState
  const syncLiveScores = useCallback(async () => {
    const targetLiveMatches = liveBulletinRef.current.matches;
    if (liveInFlightRef.current || targetLiveMatches.length === 0) return;
    liveInFlightRef.current = true;
    try {
      const res = await apiFetch('/api/live-scores', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          matches: targetLiveMatches.map((m) => ({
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

      const polledSig = getFixtureSig(targetLiveMatches);
      setLiveBulletin((prev) => {
        if (getFixtureSig(prev.matches) !== polledSig) return prev;
        return withUpdatedLiveCompletion({
          ...prev,
          liveStatuses: statusNext,
          matchResults:
            Object.keys(resultPatch).length > 0
              ? { ...prev.matchResults, ...resultPatch }
              : prev.matchResults,
          matchScores:
            Object.keys(scorePatch).length > 0
              ? { ...prev.matchScores, ...scorePatch }
              : prev.matchScores
        });
      });

      setHasLiveMatch(Boolean(payload.hasLive));
      setLastLiveSyncISO(payload.updatedAtISO || new Date().toISOString());
    } catch {
      // keep existing live scores silently on transient network failures
    } finally {
      liveInFlightRef.current = false;
    }
  }, []);

  // Automatic transition of liveBulletin: ONLY after all 15 matches finish AND 24 hours have passed
  const checkAndAdvanceLiveBulletin = useCallback(() => {
    if (matches.length !== 15) return;

    const currentLive = liveBulletinRef.current;
    const curLiveSig = getFixtureSig(currentLive.matches);
    const curPlaySig = getFixtureSig(matches);
    if (!curPlaySig || curLiveSig === curPlaySig) return;

    const { allFinished, estimatedFinishedAtMs } = evaluateLiveCompletion(currentLive);
    if (!allFinished) return;

    const finishISO = currentLive.allFinishedAtISO || new Date(estimatedFinishedAtMs ?? Date.now()).toISOString();
    const finishMs = Date.parse(finishISO);
    if (!Number.isFinite(finishMs)) return;

    if (!currentLive.allFinishedAtISO) {
      setLiveBulletin((prev) => ({ ...prev, allFinishedAtISO: finishISO }));
    }

    if (Date.now() - finishMs >= LIVE_SWITCH_DELAY_MS) {
      const oldWeek = currentLive.weekNo;
      setLiveBulletin({
        weekNo,
        matches,
        matchResults: {},
        matchScores: {},
        liveStatuses: {},
        allFinishedAtISO: null
      });
      setHasLiveMatch(false);
      showToast(`${oldWeek}. hafta maçları tamamlanıp 1 gün dolduğu için Canlı Takip ${weekNo}. haftaya güncellendi.`);
      window.setTimeout(() => {
        void syncLiveScores();
      }, 250);
    }
  }, [matches, weekNo, showToast, syncLiveScores]);

  useEffect(() => {
    checkAndAdvanceLiveBulletin();
    const timer = window.setInterval(checkAndAdvanceLiveBulletin, 60_000);
    return () => window.clearInterval(timer);
  }, [checkAndAdvanceLiveBulletin, liveBulletin]);

  // Read cached bulletin & intel from Neon DB on mount only (zero automatic web scraping or Gemini calls)
  useEffect(() => {
    void applyAutoData();
  }, [applyAutoData]);

  // Automatic live score polling: 30s during active match hours / live games, 3m when idle
  const inLiveWindow = useMemo(
    () => hasLiveMatch || isMatchWindowActive(liveBulletin.matches, liveBulletin.liveStatuses),
    [hasLiveMatch, liveBulletin.matches, liveBulletin.liveStatuses]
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
    async (match: MatchItem, forceGemini = false) => {
      if (authModeRef.current !== 'admin') {
        setPinModalOpen(true);
        showToast('Maç analizi yenilemek için Yetkili Girişi (PIN) gereklidir.');
        return;
      }
      setRefreshingMatchId(match.id);
      try {
        const res = await apiFetch('/api/intel/refresh-match', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: match.id,
            home: match.home,
            away: match.away,
            date: match.date,
            league: match.league,
            forceGemini
          })
        });
        const payload = (await res.json().catch(() => ({}))) as {
          error?: string;
          item?: {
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
          };
          updatedAtISO?: string;
          warning?: string;
        };
        if (!res.ok) {
          showToast(payload?.error || 'Maç sakatlık verisi yenilenemedi.');
          return;
        }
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
                  highlights:
                    item.highlight && item.highlight.trim()
                      ? Array.from(new Set([item.highlight.trim(), ...(m.highlights ?? [])])).slice(0, 3)
                      : m.highlights,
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
          showToast(
            forceGemini
              ? `${match.home} – ${match.away} Gemini ile güncellendi.`
              : `${match.home} – ${match.away} kadro ve eksik verileri güncellendi.`
          );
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
    if (authModeRef.current !== 'admin') {
      setPinModalOpen(true);
      showToast('Kadro ve sakatlık taraması yalnızca Yetkili modunda aktiftir.');
      return;
    }
    setIsSyncingApiFootball(true);
    try {
      const res = await apiFetch('/api/intel/scan-injuries', {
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
          highlight?: string;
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
              highlights:
                it.highlight && it.highlight.trim()
                  ? Array.from(new Set([it.highlight.trim(), ...(m.highlights ?? [])])).slice(0, 3)
                  : m.highlights,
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

  const handleManualUpdateData = useCallback(async () => {
    if (authModeRef.current !== 'admin') {
      setPinModalOpen(true);
      showToast('Verileri güncellemek için Yetkili Girişi (PIN) gereklidir.');
      return;
    }
    setIsUpdatingData(true);
    try {
      const res = await apiFetch('/api/admin/update-data', {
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
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        lastManualUpdateISO?: string;
      };
      if (!res.ok) {
        showToast(payload?.error || 'Veriler güncellenirken hata oluştu.');
        return;
      }
      if (payload.lastManualUpdateISO) {
        setLastManualUpdateISO(payload.lastManualUpdateISO);
      }
      await applyAutoData();
      showToast(
        payload?.message ||
          'Güncel hafta bülteni, oynanma oranları ve kadro analizleri veritabanına kaydedildi.'
      );
    } catch {
      showToast('Veriler güncellenirken bağlantı hatası oluştu.');
    } finally {
      setIsUpdatingData(false);
    }
  }, [applyAutoData, showToast]);

  const handleMigrateV2 = useCallback(() => {
    const summary = migrateLegacyV2ToVault(userVaultRef.current);
    const total =
      summary.importedCoupons +
      summary.importedHistory +
      summary.importedPresets +
      summary.importedNotes;
    if (total > 0) {
      applyVaultSnapshot(summary.mergedVault);
      saveJson(STORAGE_KEYS.playedCoupons, summary.mergedVault.playedCoupons);
      saveJson(STORAGE_KEYS.historyWeeks, summary.mergedVault.historyWeeks);
      saveJson(STORAGE_KEYS.presets, summary.mergedVault.customPresets);
      saveJson(STORAGE_KEYS.userNotes, summary.mergedVault.userNotes);
      saveJson(
        STORAGE_KEYS.userNotesUpdatedAt,
        summary.mergedVault.userNotesUpdatedAt || {}
      );
      showToast(`${total} adet eski v2 kaydı yeni formata aktarıldı.`);
    }
    return {
      foundKeys: summary.foundKeys,
      importedCoupons: summary.importedCoupons,
      importedHistory: summary.importedHistory,
      importedPresets: summary.importedPresets,
      importedNotes: summary.importedNotes
    };
  }, [applyVaultSnapshot, showToast]);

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
      {/* Top Bar */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200/90 shadow-xs">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-5">
          {/* Zone 1: Brand Wordmark */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('bulletin');
            }}
            className="text-base sm:text-lg font-display font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Spor Toto <span className="text-emerald-600">Analiz</span>
          </a>

          {/* Zone 2: Nav Links */}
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

          {/* Zone 3: Primary CTA + Settings + Guest/Admin Access Button */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                handleGenerateAi(aiCoupon.minTL || 300, aiCoupon.maxTL || 400, aiCoupon.strategy || 'balanced');
                setStudioMode('local');
                setActiveTab('studio');
              }}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Bot className="w-3.5 h-3.5" />
              <span>YZ Kuponu Hazırla</span>
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Ayarlar"
              title="Ayarlar ve Veri Aktarımı"
              className="inline-flex items-center justify-center p-2 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-slate-200 transition-colors shrink-0 cursor-pointer"
            >
              <Settings className="w-4 h-4" />
            </button>

            {authMode === 'admin' ? (
              <button
                type="button"
                onClick={() => void handleAdminLogout()}
                title="Yetkili oturumundan çık ve Misafir Moduna dön"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-emerald-50 hover:bg-rose-50 text-emerald-800 hover:text-rose-700 border border-emerald-300 hover:border-rose-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Yetkili Modu (Çıkış Yap)</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setPinModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Yetkili Girişi</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main id="top" className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-5">
        {/* Vibrant Daylight Matchday Hero Banner */}
        <section className="relative rounded-2xl border border-emerald-200/80 overflow-hidden bg-emerald-900 shadow-sm">
          {!heroImgError && (
            <img
              src="/src/assets/images/hero_sunny_stadium_1796651451260.webp"
              alt="Güneşli modern futbol stadyumu ve yeşil saha"
              referrerPolicy="no-referrer"
              onError={() => setHeroImgError(true)}
              className="absolute inset-0 w-full h-full object-cover opacity-80"
            />
          )}
          <div className="relative bg-gradient-to-r from-emerald-950/90 via-slate-900/75 to-emerald-900/40 px-5 py-6 sm:px-7 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="text-xs text-emerald-200 font-medium flex flex-wrap items-center gap-2 tabular-nums">
                <CalendarDays className="w-3.5 h-3.5 text-emerald-300" />
                <span>{weekNo}. Hafta</span>
                <span aria-hidden="true">·</span>
                <span>{dateSpan}</span>
                <span aria-hidden="true">·</span>
                <span>Kolon Bedeli: {unitPrice} TL</span>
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
              <h1 className="text-xl sm:text-2xl font-display font-bold text-white text-balance">
                15 Maçlık Program, Garantili İndirgeme ve Kupon Takibi
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <PWAInstallButton onShowToast={showToast} />
              {authMode === 'admin' && (
                <button
                  type="button"
                  onClick={() => void handleManualUpdateData()}
                  disabled={isUpdatingData}
                  title="Güncel hafta bülteni, oranlar ve kadro analizlerini canlı tarayıp veritabanına kaydet"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isUpdatingData ? 'animate-spin' : ''}`} />
                  <span>{isUpdatingData ? 'Güncelleniyor...' : 'Verileri Güncelle'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-white hover:bg-emerald-50 text-slate-900 border border-white/50 shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-emerald-600" />
                <span>Bülten Yükle</span>
              </button>
              {authMode === 'admin' && (
                <button
                  type="button"
                  onClick={() => void handleAdminLogout()}
                  title="Yetkili oturumunu kapat"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-white/15 hover:bg-white/25 text-white border border-white/25 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Çıkış Yap</span>
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Guest Mode Informational Badge */}
        {authMode === 'guest' && (
          <div
            role="status"
            className="bg-slate-900/5 border border-slate-300/80 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700"
          >
            <div className="flex items-center gap-2 font-medium">
              <Info className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>
                <strong>Misafir modundasınız:</strong> Veriler buluta kaydedilmez (sayfa yenilendiğinde sıfırlanır).
              </span>
            </div>
            <button
              type="button"
              onClick={() => setPinModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-300 transition-colors cursor-pointer"
            >
              <Lock className="w-3 h-3" />
              <span>Yetkili Girişi ile Kasayı Aç</span>
            </button>
          </div>
        )}

        {/* Cloud Hydration Lock Banner (Only when Admin is waiting on Neon wakeup / DB error) */}
        {authMode === 'admin' && !dbHydrated && (
          <div
            role="alert"
            className="bg-amber-50 border border-amber-300 text-amber-950 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
          >
            <div className="flex items-center gap-2.5 font-medium">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 animate-pulse" />
              <span>
                Sunucu uyanıyor / bağlantı bekleniyor — Bulut verisi okunana kadar veri silinmesini önlemek için buluta yazma kilidi aktiftir.
              </span>
            </div>
            <button
              type="button"
              onClick={() => void fetchServerState(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-amber-600 hover:bg-amber-700 text-white transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Şimdi Yeniden Dene</span>
            </button>
          </div>
        )}

        {/* Automatic 13 / 14 / 15 Win Notification Banner */}
        {winSummary.totalWinningCols > 0 && winBannerDismissedKey !== winSummary.signature && (
          <div
            role="status"
            className="bg-emerald-600 text-white rounded-2xl px-4 py-3.5 shadow-sm flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 text-xs sm:text-sm font-bold">
              <Trophy className="w-5 h-5 text-amber-300 shrink-0" />
              <div>
                <div>
                  Kazanç Bildirimi:{' '}
                  {[
                    winSummary.won15 > 0 ? `${winSummary.won15} kolon 15 BİLDİ` : '',
                    winSummary.won14 > 0 ? `${winSummary.won14} kolon 14 BİLDİ` : '',
                    winSummary.won13 > 0 ? `${winSummary.won13} kolon 13 BİLDİ` : ''
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
                {winSummary.couponNames.length > 0 && (
                  <div className="text-[11px] font-normal text-emerald-100 mt-0.5">
                    Kuponlar: {winSummary.couponNames.join(', ')}
                  </div>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab('played')}
                className="px-3 py-1.5 rounded-lg text-xs font-bold bg-white text-emerald-800 hover:bg-emerald-50 transition-colors cursor-pointer"
              >
                Kuponları Gör
              </button>
              <button
                type="button"
                onClick={() => setWinBannerDismissedKey(winSummary.signature)}
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-emerald-700/70 hover:bg-emerald-700 text-white transition-colors cursor-pointer"
              >
                Kapat
              </button>
            </div>
          </div>
        )}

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
            liveWeekNo={liveBulletin.weekNo}
            liveMatches={liveBulletin.matches}
            liveAllFinishedAtISO={liveBulletin.allFinishedAtISO}
            pendingNewWeekNo={liveFixtureSig !== playFixtureSig ? weekNo : null}
            onForceSwitchLiveBulletin={() => {
              setLiveBulletin({
                weekNo,
                matches,
                matchResults: {},
                matchScores: {},
                liveStatuses: {},
                allFinishedAtISO: null
              });
              setHasLiveMatch(false);
              showToast(`Canlı Takip ${weekNo}. hafta bültenine geçirildi.`);
              window.setTimeout(() => {
                void syncLiveScores();
              }, 200);
            }}
            matchResults={liveBulletin.matchResults}
            matchScores={liveBulletin.matchScores}
            onSetMatchResult={(id, res) => {
              setLiveBulletin((prev) =>
                withUpdatedLiveCompletion({
                  ...prev,
                  matchResults: { ...prev.matchResults, [id]: res }
                })
              );
              if (liveFixtureSig === playFixtureSig) {
                setMatchResults((p) => ({ ...p, [id]: res }));
                touchPreferences();
              }
            }}
            onSetMatchScore={(id, sc) => {
              const trimmed = sc.trim();
              let parsedRes: PickOption | null | undefined;
              if (!trimmed) {
                parsedRes = null;
              } else {
                const parsed = trimmed.match(/^(\d+)\s*[-:]\s*(\d+)$/);
                if (parsed) {
                  const hg = parseInt(parsed[1], 10);
                  const ag = parseInt(parsed[2], 10);
                  parsedRes = hg > ag ? '1' : hg < ag ? '2' : 'X';
                }
              }
              setLiveBulletin((prev) =>
                withUpdatedLiveCompletion({
                  ...prev,
                  matchScores: { ...prev.matchScores, [id]: sc },
                  matchResults:
                    parsedRes !== undefined
                      ? { ...prev.matchResults, [id]: parsedRes }
                      : prev.matchResults
                })
              );
              if (liveFixtureSig === playFixtureSig) {
                setMatchScores((p) => ({ ...p, [id]: sc }));
                if (parsedRes !== undefined) {
                  setMatchResults((p) => ({ ...p, [id]: parsedRes! }));
                }
                touchPreferences();
              }
            }}
            onClearMatchResults={() => {
              setLiveBulletin((prev) => ({
                ...prev,
                matchResults: {},
                matchScores: {},
                allFinishedAtISO: null
              }));
              if (liveFixtureSig === playFixtureSig) {
                setMatchResults({});
                setMatchScores({});
                touchPreferences();
              }
              showToast('Canlı skor ve maç sonuçları sıfırlandı.');
            }}
            customBanko={customBanko}
            onToggleCustomBanko={handleToggleCustomBanko}
            userNotes={userNotes}
            onUpdateNote={(id, txt) => {
              const nowISO = new Date().toISOString();
              setUserNotes((p) => ({ ...p, [id]: txt }));
              setUserNotesUpdatedAt((p) => ({ ...p, [id]: nowISO }));
            }}
            unitPrice={unitPrice}
            playedColumnCount={excludedColumnKeys.size}
            playedCoupons={liveWeekPlayedCoupons}
            liveStatuses={liveBulletin.liveStatuses}
            filters={filters}
            onChangeFilters={(next) => {
              setFilters(next);
              touchPreferences();
            }}
            onResetFilters={() => {
              setFilters(createDefaultFilters(matches));
              touchPreferences();
              showToast('Filtre sınırları sıfırlandı.');
            }}
            systemMode={systemMode}
            onChangeSystemMode={setSystemMode}
            customGroupIds={customGroupIds}
            onToggleCustomGroup={(id) => {
              setCustomGroupIds((prev) => {
                const next = new Set(prev);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              });
              touchPreferences();
            }}
            customPresets={customPresets}
            onApplyPreset={handleApplyPreset}
            onSavePreset={handleSavePreset}
            onDeletePreset={(id) => {
              const nowISO = new Date().toISOString();
              setCustomPresets((prev) => prev.filter((x) => x.id !== id));
              setDeletedIds((prev) => ({
                ...prev,
                presets: { ...prev.presets, [id]: nowISO }
              }));
            }}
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
            isAdmin={authMode === 'admin'}
            onShowToast={showToast}
          />
        )}

        {activeTab === 'studio' && (
          <SmartCouponStudioTab
            studioMode={studioMode}
            onChangeStudioMode={setStudioMode}
            isAdmin={authMode === 'admin'}
            onRequestAdminLogin={() => setPinModalOpen(true)}
            lastManualUpdateISO={lastManualUpdateISO}
            isUpdatingData={isUpdatingData}
            onManualUpdateData={() => void handleManualUpdateData()}
            matches={matches}
            ytChannels={ytChannels}
            userSelections={selections}
            aiCoupon={aiCoupon}
            unitPrice={unitPrice}
            onGenerateAi={handleGenerateAi}
            onSelectProfile={handleSelectAiProfile}
            onUpdateAiFilters={handleUpdateAiFilters}
            onResetAiFilters={handleResetAiFilters}
            onLoadAiToBulletin={handleLoadAiToBulletin}
            onSaveAiCoupon={(customName) => {
              const activeLabel =
                aiCoupon.activeProfile && aiCoupon.variants?.[aiCoupon.activeProfile]
                  ? ` (${aiCoupon.variants[aiCoupon.activeProfile].title.split('·')[0].trim()})`
                  : '';
              handleSaveCoupon(customName || `YZ Kuponu${activeLabel}`, aiCoupon.columns, true);
            }}
            onApplyYtConsensus={handleApplyYtConsensus}
            geminiCoupon={geminiCoupon}
            onUpdateGeminiCoupon={(nextGem) => {
              setGeminiCoupon(nextGem);
              touchPreferences();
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
            onSaveGeminiToPool={(name, cols) => handleSaveCoupon(name, cols, true)}
            onLoadGeminiToBulletin={({ matches: gMatches, selections: gSel, filters: gFilters, systemMode: gMode }) => {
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
              touchPreferences();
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
            isAdmin={authMode === 'admin'}
            isUpdatingData={isUpdatingData}
            onManualUpdateData={() => void handleManualUpdateData()}
            onToggleYtPick={(chId, mId, opt) => {
              const targetMatch = matches.find((m) => m.id === mId);
              const tKey = targetMatch ? normalizeTeamKey(targetMatch.home, targetMatch.away) : null;
              setYtChannels((prev) =>
                prev.map((ch) => {
                  if (ch.id !== chId) return ch;
                  const arr = targetMatch
                    ? findChannelPickForMatch(ch, targetMatch, weekNo)
                    : ch.picks[mId] ?? [];
                  const nextArr = arr.includes(opt)
                    ? arr.filter((x) => x !== opt)
                    : PICK_OPTIONS.filter((o) => o === opt || arr.includes(o));
                  const nextPicksByKey = tKey
                    ? { ...(ch.picksByKey ?? {}), [tKey]: nextArr }
                    : ch.picksByKey;
                  return {
                    ...ch,
                    weekNo,
                    fixtureSig: playFixtureSig,
                    picks: { ...ch.picks, [mId]: nextArr },
                    picksByKey: nextPicksByKey
                  };
                })
              );
            }}
            onUpdateYtUrl={(chId, url) =>
              setYtChannels((prev) =>
                prev.map((ch) => (ch.id === chId ? { ...ch, videoUrl: url } : ch))
              )
            }
            onUpdateYtComment={(chId, mId, comment) => {
              const targetMatch = matches.find((m) => m.id === mId);
              const tKey = targetMatch ? normalizeTeamKey(targetMatch.home, targetMatch.away) : null;
              setYtChannels((prev) =>
                prev.map((ch) => {
                  if (ch.id !== chId) return ch;
                  const nextCommentsByKey = tKey
                    ? { ...(ch.commentsByKey ?? {}), [tKey]: comment }
                    : ch.commentsByKey;
                  return {
                    ...ch,
                    weekNo,
                    fixtureSig: playFixtureSig,
                    comments: { ...ch.comments, [mId]: comment },
                    commentsByKey: nextCommentsByKey
                  };
                })
              );
            }}
            onLoadChannelToBulletin={(chId) => {
              const ch = ytChannels.find((c) => c.id === chId);
              if (!ch) return;
              const next: Record<number, PickOption[]> = {};
              matches.forEach((m) => {
                const picks = findChannelPickForMatch(ch, m, weekNo);
                next[m.id] = picks.length > 0 ? [...picks] : [getDefaultFavorite(m)];
              });
              setSelections(next);
              touchPreferences();
              setActiveTab('bulletin');
              showToast(`${ch.name} tercihleri bültene yüklendi.`);
            }}
            onApplyYtConsensus={handleApplyYtConsensus}
          />
        )}

        {activeTab === 'played' && (
          <PlayedTab
            matches={liveBulletin.matches}
            matchResults={liveBulletin.matchResults}
            matchScores={liveBulletin.matchScores}
            liveStatuses={liveBulletin.liveStatuses}
            lastLiveSyncISO={lastLiveSyncISO}
            hasLiveMatch={hasLiveMatch}
            playedCoupons={
              liveFixtureSig === playFixtureSig || liveWeekPlayedCoupons.length > 0
                ? liveWeekPlayedCoupons
                : playedCoupons
            }
            activeCouponId={activePlayedCouponId}
            onSelectCouponId={setActivePlayedCouponId}
            generatedColumns={generation.columns}
            onToggleStatus={(id) => {
              const nowISO = new Date().toISOString();
              setPlayedCoupons((prev) =>
                prev.map((c) =>
                  c.id === id ? { ...c, isPlayed: !c.isPlayed, updatedAtISO: nowISO } : c
                )
              );
              showToast('Kupon durumu güncellendi.');
            }}
            onRenameCoupon={(id, nextTitle) => {
              const clean = nextTitle.trim();
              if (!clean) return;
              const nowISO = new Date().toISOString();
              setPlayedCoupons((prev) =>
                prev.map((c) => {
                  if (c.id !== id) return c;
                  const meta = `(${c.columns.length} Kolon · ${(c.columns.length * (c.unitPrice || 10)).toLocaleString('tr-TR')} TL)`;
                  return { ...c, name: `${clean} ${meta}`, updatedAtISO: nowISO };
                })
              );
              showToast(`Kupon "${clean}" olarak yeniden adlandırıldı.`);
            }}
            onDedupeCoupons={handleDedupeCoupons}
            onDeleteCoupon={(id) => {
              const nowISO = new Date().toISOString();
              setPlayedCoupons((prev) => prev.filter((c) => c.id !== id));
              setDeletedIds((prev) => ({
                ...prev,
                coupons: { ...prev.coupons, [id]: nowISO }
              }));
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
            onUpdateWonTl={(id, wonTl) => {
              const nowISO = new Date().toISOString();
              setHistoryWeeks((prev) =>
                prev.map((w) =>
                  w.id === id ? { ...w, wonTl, updatedAtISO: nowISO } : w
                )
              );
            }}
            onDeleteWeek={(id) => {
              const nowISO = new Date().toISOString();
              setHistoryWeeks((prev) => prev.filter((w) => w.id !== id));
              setDeletedIds((prev) => ({
                ...prev,
                history: { ...prev.history, [id]: nowISO }
              }));
              showToast('Arşiv kaydı silindi.');
            }}
            onClearHistory={() => {
              const nowISO = new Date().toISOString();
              const idsToDelete = historyWeeks.map((h) => h.id);
              setHistoryWeeks([]);
              if (idsToDelete.length > 0) {
                setDeletedIds((prev) => {
                  const nextHistory = { ...prev.history };
                  idsToDelete.forEach((id) => {
                    nextHistory[id] = nowISO;
                  });
                  return { ...prev, history: nextHistory };
                });
              }
              showToast('Geçmiş hafta arşivi temizlendi.');
            }}
          />
        )}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobil Menü"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 h-14 bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-5"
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

      {/* Toast Notification & Offline Status */}
      <OfflineIndicator />
      {toastMsg && (
        <div
          role="status"
          className="fixed bottom-28 md:bottom-16 right-4 z-50 bg-slate-900 border border-slate-800 text-white text-xs font-medium px-4 py-3 rounded-xl shadow-xl max-w-sm"
        >
          {toastMsg}
        </div>
      )}

      {/* Modals */}
      <PinGate
        isOpen={pinModalOpen}
        needsSetup={authNeedsSetup}
        onClose={() => setPinModalOpen(false)}
        onUnlocked={() => {
          setPinModalOpen(false);
          setAuthNeedsSetup(false);
          setAuthMode('admin');
          showToast('Yetkili girişi onaylandı. Bulut kasası yükleniyor...');
        }}
      />

      <SettingsModal
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        authMode={authMode}
        dbHydrated={dbHydrated}
        cloudVersion={cloudVersion}
        syncStatus={syncStatus}
        onRequestAdminLogin={() => setPinModalOpen(true)}
        onForceCloudSync={() => {
          void fetchServerState(false);
          showToast('Bulut verisiyle eşitleniyor...');
        }}
        onMigrateV2={handleMigrateV2}
      />

      <PackerModal
        isOpen={packerState.open}
        onClose={() => setPackerState((p) => ({ ...p, open: false }))}
        couponId={packerState.couponId}
        couponName={packerState.couponName}
        columns={packerState.columns}
        unitPrice={packerState.unitPrice}
        matches={activeTab === 'played' ? liveBulletin.matches : matches}
        persistLocal={authMode === 'admin' && dbHydrated}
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
          touchPreferences();
          showToast(`${wk}. hafta için yeni 15 maçlık bülten yüklendi.`);
        }}
      />
    </div>
  );
}
