export type PickOption = '1' | 'X' | '2';
export type LeagueCode = 'TR' | 'EU';
export type FormResult = 'G' | 'B' | 'M';
export type SystemMode = 'exact' | 'g14' | 'g13' | 'g12';
export type BulletinMode = 'play' | 'live';
export type TabId = 'bulletin' | 'studio' | 'youtube' | 'played' | 'history';

export interface MatchPercentages {
  '1': number;
  'X': number;
  '2': number;
}

export interface Last5Item {
  r: FormResult;
  text: string;
}

export interface MatchItem {
  id: number;
  league: LeagueCode;
  date: string;
  home: string;
  away: string;
  pct: MatchPercentages;
  standings: {
    home: string;
    away: string;
  };
  form: {
    home: FormResult[];
    away: FormResult[];
  };
  last5?: {
    home?: Last5Item[];
    away?: Last5Item[];
  };
  highlights?: string[];
  missing: {
    home: string;
    away: string;
  };
  lineups?: {
    home: string;
    away: string;
  };
  intelUpdatedAt?: string;
  intelSources?: { title: string; uri: string }[];
  intelProvider?: 'multi-source' | 'gemini-search' | 'fallback';
  note: string;
  comment?: string;
  live_score?: string;
  live_result?: PickOption | null;
  live_status?: string;
}

export interface FilterConfig {
  totalSurpMin: number;
  totalSurpMax: number;
  drawMin: number;
  drawMax: number;
  upsetMin: number;
  upsetMax: number;
  homeMin: number;
  homeMax: number;
  awayMin: number;
  awayMax: number;
  trSurpMin: number;
  trSurpMax: number;
  trDrawMin: number;
  trDrawMax: number;
  euSurpMin: number;
  euSurpMax: number;
  euDrawMin: number;
  euDrawMax: number;
  maxSeq1: number;
  maxSeqX: number;
  maxSeq2: number;
  seqExcludeBanko: boolean;
  customMin: number;
  customMax: number;
  excludePlayedColumns?: boolean;
}

export interface FilterPreset {
  id: string;
  name: string;
  totalSurpMin: number;
  totalSurpMax: number;
  drawMin: number;
  drawMax: number;
  upsetMin: number;
  upsetMax: number;
  minTL?: number;
  maxTL?: number;
  updatedAtISO?: string;
}

export interface YouTubeChannel {
  id: number;
  name: string;
  handle?: string;
  channelId?: string;
  url: string;
  videoUrl: string;
  videoPublishedAt?: string;
  weekNo?: number;
  fixtureSig?: string;
  summary: string;
  picks: Record<number, PickOption[]>;
  comments: Record<number, string>;
  picksByKey?: Record<string, PickOption[]>;
  commentsByKey?: Record<string, string>;
  video_id?: string;
}

export interface PlayedCoupon {
  id: string;
  name: string;
  createdAt: string;
  createdAtISO: string;
  updatedAtISO?: string;
  unitPrice: number;
  isPlayed: boolean;
  weekNo?: number;
  fixtureSig?: string;
  columns: PickOption[][];
}

export interface LiveBulletinState {
  weekNo: number;
  matches: MatchItem[];
  matchResults: Record<number, PickOption | null>;
  matchScores: Record<number, string>;
  liveStatuses: Record<number, LiveMatchStatus>;
  allFinishedAtISO: string | null;
}

export interface HistoryColumnSummary {
  col: string;
  hits: number;
}

export interface HistoryWeek {
  id: string;
  title: string;
  createdAtISO: string;
  updatedAtISO?: string;
  playedMatches: number;
  totalColumns: number;
  costTl: number;
  wonTl: number;
  isPlayed: boolean;
  bestHit: number;
  summary15: number;
  summary14: number;
  summary13: number;
  summary12: number;
  topColumns: HistoryColumnSummary[];
}

export interface VaultDeletedIds {
  coupons: Record<string, string>;
  history: Record<string, string>;
  presets: Record<string, string>;
}

export interface UserVaultState {
  weekNo?: number;
  selections: Record<number, PickOption[]>;
  customBanko: Record<number, PickOption>;
  filters: FilterConfig;
  customGroupIds: number[];
  customPresets: FilterPreset[];
  playedCoupons: PlayedCoupon[];
  historyWeeks: HistoryWeek[];
  userNotes: Record<number, string>;
  userNotesUpdatedAt?: Record<number, string>;
  matchResults?: Record<number, PickOption | null>;
  matchScores?: Record<number, string>;
  aiCoupon: AiCouponData;
  geminiCoupon: GeminiCouponData | null;
  deletedIds: VaultDeletedIds;
  preferencesUpdatedAtISO?: string;
}

export interface AiCouponStats {
  rawCount: number;
  filteredCount: number;
  eliminatedPct: number;
  kapaliCount: number;
  cifteCount: number;
  bankoCount: number;
  appliedFiltersSummary: string;
}

export type AiFilterProfile = 'wide' | 'medium' | 'focused' | 'g14' | 'g13' | 'g12';

export interface AiCouponVariant {
  profile: AiFilterProfile;
  title: string;
  subtitle: string;
  comment?: string;
  selections: Record<number, PickOption[]>;
  columns: PickOption[][];
  appliedFilters: FilterConfig;
  systemMode: SystemMode;
  customGroupIds: number[];
  stats: AiCouponStats;
}

export interface AiCouponData {
  selections: Record<number, PickOption[]>;
  columns: PickOption[][];
  unitPrice: number;
  minTL: number;
  maxTL: number;
  strategy: 'balanced' | 'safe' | 'contrarian';
  comment?: string;
  activeProfile?: AiFilterProfile;
  variants?: Record<AiFilterProfile, AiCouponVariant>;
  appliedFilters?: FilterConfig;
  systemMode?: SystemMode;
  customGroupIds?: number[];
  generatedAtISO?: string;
  stats?: AiCouponStats;
}

export interface BlendedMatchEval {
  weights: MatchPercentages;
  activeCh: number;
  ytText: string;
  formLabel: string;
  homeScore: number;
  awayScore: number;
  valuePick: PickOption | null;
  overplayedFavorite: boolean;
}

export interface LiveMatchStatus {
  state: 'pre' | 'in' | 'post';
  label: string;
  kickoffISO?: string;
}

export interface PayoutBand {
  label: string;
  level: 'low' | 'balanced' | 'high' | 'extreme';
  avgPublicPct: number;
  score: number;
}

export interface GenerationResult {
  columns: PickOption[][];
  rawTotal: number;
  filteredBeforeReduce: number;
  coveragePct: number;
  avgSurprise: number;
  surpriseIndex: number;
  payoutBand: PayoutBand;
  truncated: boolean;
  durationMs: number;
}

export interface PackedBlock {
  picks: PickOption[][];
  columnCount: number;
}

export type GeminiStrategy = 'balanced' | 'safe' | 'contrarian';

export interface GeminiCouponMatch {
  id: number;
  home: string;
  away: string;
  league: LeagueCode;
  date: string;
  pct: MatchPercentages;
  picks: PickOption[];
  status: 'Banko' | 'Çifte' | 'Kapalı';
  reason: string;
  analysis?: string[];
}

export interface GeminiGroundingSource {
  title: string;
  uri: string;
}

export interface TrapRiskInfo {
  isTrap: boolean;
  reason: string;
  fav: PickOption;
  favPct: number;
}

export interface GeminiCouponData {
  weekNo?: number;
  fixtureSignature?: string;
  weekTitle: string;
  strategySummary: string;
  searchDateLabel: string;
  generatedAtISO: string;
  minTL: number;
  maxTL: number;
  unitPrice: number;
  strategy: GeminiStrategy;
  systemMode: SystemMode;
  matches: GeminiCouponMatch[];
  selections: Record<number, PickOption[]>;
  lockedIds: number[];
  filters: FilterConfig;
  groundingSources: GeminiGroundingSource[];
  modelUsed?: string;
  targetDoubles?: number | null;
  targetTriples?: number | null;
  targetComboMode?: 'auto' | 'exact' | 'filtered';
  isManual?: boolean;
  fromCache?: boolean;
  cachedAtISO?: string;
}
