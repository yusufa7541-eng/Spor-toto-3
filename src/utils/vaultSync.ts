import {
  AiCouponData,
  FilterConfig,
  FilterPreset,
  GeminiCouponData,
  HistoryWeek,
  PickOption,
  PlayedCoupon,
  UserVaultState,
  VaultDeletedIds
} from '../types/toto';

export const EMPTY_DELETED_IDS: VaultDeletedIds = {
  coupons: {},
  history: {},
  presets: {}
};

function mergeDeletedRecord(
  a?: Record<string, string>,
  b?: Record<string, string>
): Record<string, string> {
  const out: Record<string, string> = {};
  if (a && typeof a === 'object') {
    for (const [id, ts] of Object.entries(a)) {
      if (id && typeof ts === 'string') out[id] = ts;
    }
  }
  if (b && typeof b === 'object') {
    for (const [id, ts] of Object.entries(b)) {
      if (!id || typeof ts !== 'string') continue;
      if (!out[id] || ts > out[id]) {
        out[id] = ts;
      }
    }
  }
  // Keep tombstone list bounded to newest 500 per entity type
  const entries = Object.entries(out);
  if (entries.length > 500) {
    entries.sort((x, y) => y[1].localeCompare(x[1]));
    return Object.fromEntries(entries.slice(0, 500));
  }
  return out;
}

export function mergeDeletedIds(
  a?: Partial<VaultDeletedIds> | null,
  b?: Partial<VaultDeletedIds> | null
): VaultDeletedIds {
  return {
    coupons: mergeDeletedRecord(a?.coupons, b?.coupons),
    history: mergeDeletedRecord(a?.history, b?.history),
    presets: mergeDeletedRecord(a?.presets, b?.presets)
  };
}

interface IdentifiableItem {
  id: string;
  createdAtISO?: string;
  updatedAtISO?: string;
}

function getItemTimestamp(item: IdentifiableItem): string {
  return item.updatedAtISO || item.createdAtISO || '';
}

function mergeById<T extends IdentifiableItem>(
  localItems: T[],
  remoteItems: T[],
  deletedMap: Record<string, string>,
  preferLocalOnTie: boolean
): T[] {
  const map = new Map<string, T>();

  const consider = (item: T, fromLocal: boolean) => {
    if (!item || typeof item.id !== 'string' || !item.id) return;
    const deletedAt = deletedMap[item.id];
    const itemTs = getItemTimestamp(item);
    // Tombstone blocks resurrection unless item has an explicitly newer updatedAtISO
    if (deletedAt && (!itemTs || itemTs <= deletedAt)) {
      return;
    }

    const existing = map.get(item.id);
    if (!existing) {
      map.set(item.id, item);
      return;
    }
    const existingTs = getItemTimestamp(existing);
    if (itemTs && (!existingTs || itemTs > existingTs)) {
      map.set(item.id, item);
    } else if (itemTs === existingTs && fromLocal && preferLocalOnTie) {
      map.set(item.id, item);
    }
  };

  if (preferLocalOnTie) {
    for (const r of remoteItems) consider(r, false);
    for (const l of localItems) consider(l, true);
  } else {
    for (const r of remoteItems) consider(r, false);
    for (const l of localItems) consider(l, true);
  }

  return Array.from(map.values()).sort((a, b) => {
    const ta = a.createdAtISO || a.updatedAtISO || '';
    const tb = b.createdAtISO || b.updatedAtISO || '';
    return tb.localeCompare(ta);
  });
}

function mergeUserNotes(
  localNotes: Record<number, string>,
  localTimestamps: Record<number, string> | undefined,
  remoteNotes: Record<number, string> | undefined,
  remoteTimestamps: Record<number, string> | undefined,
  preferLocalOnTie: boolean
): { notes: Record<number, string>; updatedAt: Record<number, string> } {
  const notes: Record<number, string> = {};
  const updatedAt: Record<number, string> = {};
  const keys = new Set<string>([
    ...Object.keys(localNotes || {}),
    ...Object.keys(remoteNotes || {}),
    ...Object.keys(localTimestamps || {}),
    ...Object.keys(remoteTimestamps || {})
  ]);

  for (const rawKey of keys) {
    const id = Number(rawKey);
    if (!Number.isInteger(id) || id < 1) continue;
    const lVal = localNotes?.[id];
    const rVal = remoteNotes?.[id];
    const lTs = localTimestamps?.[id] || '';
    const rTs = remoteTimestamps?.[id] || '';

    let chosenVal: string | undefined;
    let chosenTs = '';

    if (lTs && (!rTs || lTs > rTs)) {
      chosenVal = lVal;
      chosenTs = lTs;
    } else if (rTs && (!lTs || rTs > lTs)) {
      chosenVal = rVal;
      chosenTs = rTs;
    } else {
      chosenTs = lTs || rTs;
      if (preferLocalOnTie) {
        chosenVal = lVal !== undefined ? lVal : rVal;
      } else {
        chosenVal = rVal !== undefined && rVal !== '' ? rVal : lVal;
      }
    }

    if (chosenVal && chosenVal.length > 0) {
      notes[id] = chosenVal;
    }
    if (chosenTs) {
      updatedAt[id] = chosenTs;
    }
  }

  return { notes, updatedAt };
}

export function mergeUserVaultStates(
  local: UserVaultState,
  remoteRaw: Partial<UserVaultState> & {
    liveBulletin?: {
      matchResults?: Record<number, PickOption | null>;
      matchScores?: Record<number, string>;
    };
  },
  preferLocalOnTie = false
): UserVaultState {
  const deletedIds = mergeDeletedIds(local.deletedIds, remoteRaw.deletedIds);

  const remoteCoupons = Array.isArray(remoteRaw.playedCoupons) ? remoteRaw.playedCoupons : [];
  const remoteHistory = Array.isArray(remoteRaw.historyWeeks) ? remoteRaw.historyWeeks : [];
  const remotePresets = Array.isArray(remoteRaw.customPresets) ? remoteRaw.customPresets : [];

  const playedCoupons = mergeById(
    local.playedCoupons || [],
    remoteCoupons,
    deletedIds.coupons,
    preferLocalOnTie
  );
  const historyWeeks = mergeById(
    local.historyWeeks || [],
    remoteHistory,
    deletedIds.history,
    preferLocalOnTie
  );
  const customPresets = mergeById(
    local.customPresets || [],
    remotePresets,
    deletedIds.presets,
    preferLocalOnTie
  );

  const mergedNotes = mergeUserNotes(
    local.userNotes || {},
    local.userNotesUpdatedAt,
    remoteRaw.userNotes,
    remoteRaw.userNotesUpdatedAt,
    preferLocalOnTie
  );

  const localPrefTs = local.preferencesUpdatedAtISO || '';
  const remotePrefTs = remoteRaw.preferencesUpdatedAtISO || '';

  const hasRemotePrefs =
    remoteRaw.selections !== undefined ||
    remoteRaw.filters !== undefined ||
    remoteRaw.aiCoupon !== undefined;

  const takeRemotePrefs =
    hasRemotePrefs &&
    (remotePrefTs > localPrefTs ||
      (!preferLocalOnTie && (!localPrefTs || localPrefTs === remotePrefTs)));

  const remoteMatchResults =
    remoteRaw.matchResults ?? remoteRaw.liveBulletin?.matchResults;
  const remoteMatchScores =
    remoteRaw.matchScores ?? remoteRaw.liveBulletin?.matchScores;

  const pickedWeekNo = takeRemotePrefs
    ? (typeof remoteRaw.weekNo === 'number' ? remoteRaw.weekNo : local.weekNo)
    : (local.weekNo ?? remoteRaw.weekNo);

  const pickedSelections = takeRemotePrefs
    ? (remoteRaw.selections ?? local.selections)
    : (local.selections ?? remoteRaw.selections ?? {});

  const pickedCustomBanko = takeRemotePrefs
    ? (remoteRaw.customBanko ?? local.customBanko)
    : (local.customBanko ?? remoteRaw.customBanko ?? {});

  const pickedFilters: FilterConfig = takeRemotePrefs
    ? (remoteRaw.filters ?? local.filters)
    : (local.filters ?? remoteRaw.filters!);

  const pickedCustomGroupIds = takeRemotePrefs
    ? (Array.isArray(remoteRaw.customGroupIds) ? remoteRaw.customGroupIds : local.customGroupIds)
    : (local.customGroupIds ?? remoteRaw.customGroupIds ?? []);

  const pickedAiCoupon: AiCouponData = takeRemotePrefs
    ? (remoteRaw.aiCoupon && remoteRaw.aiCoupon.columns?.length
        ? remoteRaw.aiCoupon
        : local.aiCoupon)
    : (local.aiCoupon?.columns?.length ? local.aiCoupon : (remoteRaw.aiCoupon ?? local.aiCoupon));

  const pickedGeminiCoupon: GeminiCouponData | null = takeRemotePrefs
    ? ('geminiCoupon' in remoteRaw ? (remoteRaw.geminiCoupon ?? null) : local.geminiCoupon)
    : (local.geminiCoupon ?? remoteRaw.geminiCoupon ?? null);

  const pickedMatchResults = takeRemotePrefs
    ? (remoteMatchResults ?? local.matchResults ?? {})
    : (local.matchResults ?? remoteMatchResults ?? {});

  const pickedMatchScores = takeRemotePrefs
    ? (remoteMatchScores ?? local.matchScores ?? {})
    : (local.matchScores ?? remoteMatchScores ?? {});

  const newestPrefTs =
    localPrefTs >= remotePrefTs ? localPrefTs : remotePrefTs;

  return {
    weekNo: pickedWeekNo,
    selections: pickedSelections,
    customBanko: pickedCustomBanko,
    filters: pickedFilters,
    customGroupIds: pickedCustomGroupIds,
    customPresets,
    playedCoupons,
    historyWeeks,
    userNotes: mergedNotes.notes,
    userNotesUpdatedAt: mergedNotes.updatedAt,
    matchResults: pickedMatchResults,
    matchScores: pickedMatchScores,
    aiCoupon: pickedAiCoupon,
    geminiCoupon: pickedGeminiCoupon,
    deletedIds,
    preferencesUpdatedAtISO: newestPrefTs || new Date().toISOString()
  };
}

function normalizePickCell(val: unknown): PickOption | null {
  if (val === '1' || val === '2') return val;
  if (val === 'X' || val === 'x' || val === '0' || val === 0) return 'X';
  return null;
}

function normalizeLegacyCoupon(raw: unknown, idx: number): PlayedCoupon | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const rawCols = Array.isArray(r.columns) ? r.columns : null;
  if (!rawCols || rawCols.length === 0) return null;

  const columns: PickOption[][] = [];
  for (const col of rawCols) {
    if (Array.isArray(col) && col.length === 15) {
      const clean = col.map(normalizePickCell);
      if (clean.every((c): c is PickOption => c !== null)) {
        columns.push(clean);
      }
    } else if (typeof col === 'string') {
      const tokens = col
        .replace(/[-,\s]+/g, '')
        .split('')
        .map(normalizePickCell)
        .filter((c): c is PickOption => c !== null);
      if (tokens.length === 15) columns.push(tokens);
    }
  }
  if (columns.length === 0) return null;

  const nowISO = new Date().toISOString();
  const id =
    typeof r.id === 'string' && r.id.trim()
      ? r.id.trim()
      : `cp_v2_${Date.now()}_${idx}`;
  const createdAtISO =
    typeof r.createdAtISO === 'string' && !Number.isNaN(Date.parse(r.createdAtISO))
      ? r.createdAtISO
      : nowISO;
  const unitPrice = typeof r.unitPrice === 'number' && r.unitPrice > 0 ? r.unitPrice : 10;
  const baseName =
    typeof r.name === 'string' && r.name.trim()
      ? r.name.trim()
      : `Eski Sürüm Kuponu #${idx + 1} (${columns.length} Kolon · ${(columns.length * unitPrice).toLocaleString('tr-TR')} TL)`;

  return {
    id,
    name: baseName,
    createdAt:
      typeof r.createdAt === 'string' && r.createdAt.trim()
        ? r.createdAt.trim()
        : new Date(createdAtISO).toLocaleString('tr-TR'),
    createdAtISO,
    updatedAtISO:
      typeof r.updatedAtISO === 'string' ? r.updatedAtISO : nowISO,
    unitPrice,
    isPlayed: typeof r.isPlayed === 'boolean' ? r.isPlayed : true,
    weekNo: typeof r.weekNo === 'number' ? r.weekNo : undefined,
    fixtureSig: typeof r.fixtureSig === 'string' ? r.fixtureSig : undefined,
    columns
  };
}

function normalizeLegacyHistory(raw: unknown, idx: number): HistoryWeek | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.totalColumns !== 'number' && typeof r.bestHit !== 'number') return null;

  const nowISO = new Date().toISOString();
  const id =
    typeof r.id === 'string' && r.id.trim()
      ? r.id.trim()
      : `wk_v2_${Date.now()}_${idx}`;
  const createdAtISO =
    typeof r.createdAtISO === 'string' && !Number.isNaN(Date.parse(r.createdAtISO))
      ? r.createdAtISO
      : nowISO;

  return {
    id,
    title:
      typeof r.title === 'string' && r.title.trim()
        ? r.title.trim()
        : `Arşiv Haftası (${new Date(createdAtISO).toLocaleDateString('tr-TR')})`,
    createdAtISO,
    updatedAtISO: typeof r.updatedAtISO === 'string' ? r.updatedAtISO : nowISO,
    playedMatches: typeof r.playedMatches === 'number' ? r.playedMatches : 15,
    totalColumns: typeof r.totalColumns === 'number' ? r.totalColumns : 0,
    costTl: typeof r.costTl === 'number' ? r.costTl : 0,
    wonTl: typeof r.wonTl === 'number' ? r.wonTl : 0,
    isPlayed: typeof r.isPlayed === 'boolean' ? r.isPlayed : true,
    bestHit: typeof r.bestHit === 'number' ? r.bestHit : 0,
    summary15: typeof r.summary15 === 'number' ? r.summary15 : 0,
    summary14: typeof r.summary14 === 'number' ? r.summary14 : 0,
    summary13: typeof r.summary13 === 'number' ? r.summary13 : 0,
    summary12: typeof r.summary12 === 'number' ? r.summary12 : 0,
    topColumns: Array.isArray(r.topColumns)
      ? (r.topColumns as HistoryWeek['topColumns'])
      : []
  };
}

function normalizeLegacyPreset(raw: unknown, idx: number): FilterPreset | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.totalSurpMin !== 'number' || typeof r.totalSurpMax !== 'number') return null;
  return {
    id: typeof r.id === 'string' && r.id.trim() ? r.id.trim() : `pr_v2_${Date.now()}_${idx}`,
    name: typeof r.name === 'string' && r.name.trim() ? r.name.trim() : `Eski Şablon #${idx + 1}`,
    totalSurpMin: r.totalSurpMin,
    totalSurpMax: r.totalSurpMax,
    drawMin: typeof r.drawMin === 'number' ? r.drawMin : 0,
    drawMax: typeof r.drawMax === 'number' ? r.drawMax : 15,
    upsetMin: typeof r.upsetMin === 'number' ? r.upsetMin : 0,
    upsetMax: typeof r.upsetMax === 'number' ? r.upsetMax : 15,
    updatedAtISO: new Date().toISOString()
  };
}

export interface LegacyV2ScanResult {
  keysFound: string[];
  coupons: PlayedCoupon[];
  history: HistoryWeek[];
  presets: FilterPreset[];
  notes: Record<number, string>;
}

export function scanLegacyV2Storage(): LegacyV2ScanResult {
  const keysFound: string[] = [];
  const coupons: PlayedCoupon[] = [];
  const history: HistoryWeek[] = [];
  const presets: FilterPreset[] = [];
  const notes: Record<number, string> = {};

  if (typeof localStorage === 'undefined') {
    return { keysFound, coupons, history, presets, notes };
  }

  const candidateKeys = new Set<string>([
    'st_played_coupons_v2',
    'st_coupons_v2',
    'st_history_weeks_v2',
    'st_history_v2',
    'st_user_notes_v2',
    'st_notes_v2',
    'st_presets_v2',
    'st_v2_played_coupons',
    'st_v2_history_weeks',
    'st_v2_user_notes',
    'st_v2_presets'
  ]);

  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key) continue;
    if (key === 'st_pack_done_v2') continue;
    if (/^st_.*_v2$/i.test(key) || /^st_v2_/i.test(key)) {
      candidateKeys.add(key);
    }
  }

  for (const key of candidateKeys) {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(key);
    } catch {
      raw = null;
    }
    if (!raw) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }

    let matched = false;
    if (Array.isArray(parsed)) {
      parsed.forEach((item, idx) => {
        const cp = normalizeLegacyCoupon(item, idx);
        if (cp) {
          coupons.push(cp);
          matched = true;
          return;
        }
        const hw = normalizeLegacyHistory(item, idx);
        if (hw) {
          history.push(hw);
          matched = true;
          return;
        }
        const pr = normalizeLegacyPreset(item, idx);
        if (pr) {
          presets.push(pr);
          matched = true;
        }
      });
    } else if (parsed && typeof parsed === 'object') {
      const lowerKey = key.toLowerCase();
      if (lowerKey.includes('note')) {
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          const id = parseInt(k, 10);
          if (id >= 1 && id <= 15 && typeof v === 'string' && v.trim()) {
            notes[id] = v.trim();
            matched = true;
          }
        }
      }
    }

    if (matched) keysFound.push(key);
  }

  return { keysFound, coupons, history, presets, notes };
}

export interface MigrationSummary {
  foundKeys: number;
  importedCoupons: number;
  importedHistory: number;
  importedPresets: number;
  importedNotes: number;
  mergedVault: UserVaultState;
}

export function migrateLegacyV2ToVault(currentVault: UserVaultState): MigrationSummary {
  const scan = scanLegacyV2Storage();
  const nowISO = new Date().toISOString();

  const existingCouponIds = new Set(currentVault.playedCoupons.map((c) => c.id));
  const existingHistoryIds = new Set(currentVault.historyWeeks.map((h) => h.id));
  const existingPresetIds = new Set(currentVault.customPresets.map((p) => p.id));
  const existingNoteIds = new Set(
    Object.entries(currentVault.userNotes || {})
      .filter(([, v]) => Boolean(v))
      .map(([k]) => Number(k))
  );

  const noteTimestamps: Record<number, string> = {};
  for (const idStr of Object.keys(scan.notes)) {
    const id = Number(idStr);
    if (!existingNoteIds.has(id)) {
      noteTimestamps[id] = nowISO;
    }
  }

  const mergedVault = mergeUserVaultStates(
    currentVault,
    {
      playedCoupons: scan.coupons,
      historyWeeks: scan.history,
      customPresets: scan.presets,
      userNotes: scan.notes,
      userNotesUpdatedAt: noteTimestamps
    },
    true
  );

  const importedCoupons = mergedVault.playedCoupons.filter(
    (c) => !existingCouponIds.has(c.id)
  ).length;
  const importedHistory = mergedVault.historyWeeks.filter(
    (h) => !existingHistoryIds.has(h.id)
  ).length;
  const importedPresets = mergedVault.customPresets.filter(
    (p) => !existingPresetIds.has(p.id)
  ).length;
  const importedNotes = Object.keys(scan.notes).filter(
    (k) => !existingNoteIds.has(Number(k))
  ).length;

  return {
    foundKeys: scan.keysFound.length,
    importedCoupons,
    importedHistory,
    importedPresets,
    importedNotes,
    mergedVault
  };
}
