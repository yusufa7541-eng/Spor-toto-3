export type FormRes = 'G' | 'B' | 'M';
export type IntelProvider = 'multi-source' | 'gemini-search' | 'fallback';
export type AbsenceTag = '[Cezalı]' | '[Kesin Yok]' | '[Şüpheli]';
export type PickRes = '1' | 'X' | '2';
export type MatchLiveState = 'pre' | 'in' | 'post';

export interface MatchInput {
  id: number;
  home: string;
  away: string;
  date?: string;
  league?: string;
}

export interface MatchIntelResultItem {
  id: number;
  missingHome: string;
  missingAway: string;
  lineupHome: string;
  lineupAway: string;
  highlight: string;
  formHome?: FormRes[];
  formAway?: FormRes[];
  last5Home?: { r: FormRes; text: string }[];
  last5Away?: { r: FormRes; text: string }[];
  standingsHome?: string;
  standingsAway?: string;
  sources: { title: string; uri: string }[];
  provider?: IntelProvider;
}

export interface CachedGeminiMatchItem {
  id: number;
  home: string;
  away: string;
  league: 'TR' | 'EU';
  date: string;
  pct: { '1': number; X: number; '2': number };
  picks: PickRes[];
  status: 'Banko' | 'Çifte' | 'Kapalı';
  reason: string;
  analysis: string[];
}

export interface CachedGeminiWeek {
  weekNo?: number;
  searchDateLabel: string;
  fixtureSignature?: string;
  researchMode?: 'cached-db' | 'manual';
  weekTitle: string;
  strategySummary: string;
  generatedAtISO: string;
  fetchedAt: number;
  modelUsed: string;
  matches: CachedGeminiMatchItem[];
  groundingSources: { title: string; uri: string }[];
}

export interface CachedYoutubeChannel {
  id: number;
  name: string;
  handle?: string;
  channelId?: string;
  url: string;
  videoUrl: string;
  video_id?: string;
  videoPublishedAt?: string;
  weekNo: number;
  fixtureSig: string;
  summary: string;
  picksByKey: Record<string, PickRes[]>;
  commentsByKey: Record<string, string>;
  picks: Record<number, PickRes[]>;
  comments: Record<number, string>;
}

export interface CachedYoutubeWeek {
  weekNo: number;
  fixtureSignature: string;
  updatedAtISO: string;
  fetchedAt: number;
  channels: CachedYoutubeChannel[];
}

export interface ManualUpdateMeta {
  updatedAtISO: string;
  fetchedAt: number;
  week?: number;
  updatedCount?: number;
  provider?: IntelProvider;
}

export interface AutoCacheState {
  bulletin: {
    data: Record<string, unknown> | null;
    fetchedAt: number;
  };
  intel: {
    version?: number;
    signature: string;
    items: MatchIntelResultItem[];
    updatedAtISO: string;
    fetchedAt: number;
    provider?: IntelProvider;
  };
  geminiWeek?: CachedGeminiWeek | null;
  youtubeWeek?: CachedYoutubeWeek | null;
  manualUpdateMeta?: ManualUpdateMeta | null;
}

export interface LiveScoreItem {
  id: number;
  score: string;
  result: PickRes | null;
  state: MatchLiveState;
  statusLabel: string;
  kickoffISO?: string;
}
