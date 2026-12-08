import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const UPSTREAM_STATE_URL = 'https://spor-toto-pq4n.onrender.com/api/state';
const CACHE_DIR = path.join(__dirname, '.cache');
const CACHE_FILE = path.join(CACHE_DIR, 'auto-sync-cache.json');

const BULLETIN_TTL_MS = 15 * 60 * 1000; // 15 minutes (percentages, live scores, YT)
const INTEL_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours (multi-source cache)
const GEMINI_COUPON_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours (preserve daily Gemini search quota)
const GEMINI_SQUAD_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours (reuse Gemini squad scan per matchweek)
const MIN_PLAYER_APPEARANCES = 5;
const INTEL_CACHE_VERSION = 5;

type FormRes = 'G' | 'B' | 'M';
type IntelProvider = 'multi-source' | 'gemini-search' | 'fallback';
type AbsenceTag = '[Cezalı]' | '[Kesin Yok]' | '[Şüpheli]';

interface MatchInput {
  id: number;
  home: string;
  away: string;
  date?: string;
  league?: string;
}

interface MatchIntelResultItem {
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

interface CachedGeminiMatchItem {
  id: number;
  home: string;
  away: string;
  league: 'TR' | 'EU';
  date: string;
  pct: { '1': number; X: number; '2': number };
  picks: ('1' | 'X' | '2')[];
  status: 'Banko' | 'Çifte' | 'Kapalı';
  reason: string;
  analysis: string[];
}

interface CachedGeminiWeek {
  searchDateLabel: string;
  weekTitle: string;
  strategySummary: string;
  generatedAtISO: string;
  fetchedAt: number;
  modelUsed: string;
  matches: CachedGeminiMatchItem[];
  groundingSources: { title: string; uri: string }[];
}

interface AutoCacheState {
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
}

let cacheState: AutoCacheState = {
  bulletin: { data: null, fetchedAt: 0 },
  intel: {
    version: INTEL_CACHE_VERSION,
    signature: '',
    items: [],
    updatedAtISO: '',
    fetchedAt: 0,
    provider: 'multi-source'
  },
  geminiWeek: null
};

let inFlightBulletin: Promise<Record<string, unknown> | null> | null = null;
let inFlightIntel: Promise<void> | null = null;
let inFlightManualScan: Promise<{ updatedCount: number; message: string; provider: IntelProvider }> | null = null;
let inFlightGeminiWeekSearch: Promise<CachedGeminiWeek> | null = null;
let geminiQuotaCooldownUntil = 0;

type PickRes = '1' | 'X' | '2';
type MatchLiveState = 'pre' | 'in' | 'post';

interface LiveScoreItem {
  id: number;
  score: string;
  result: PickRes | null;
  state: MatchLiveState;
  statusLabel: string;
  kickoffISO?: string;
}

const LIVE_ACTIVE_TTL_MS = 20 * 1000; // 20s during active match windows
const LIVE_IDLE_TTL_MS = 90 * 1000; // 90s when idle

let liveScoreCache: {
  signature: string;
  items: LiveScoreItem[];
  hasLive: boolean;
  fetchedAt: number;
  updatedAtISO: string;
} = {
  signature: '',
  items: [],
  hasLive: false,
  fetchedAt: 0,
  updatedAtISO: ''
};

let cachedLeagueHint: {
  signature: string;
  leagues: string[];
  dates: string[];
  discoveredAt: number;
} | null = null;

const teamLogoMemoryCache = new Map<string, string | null>();

let inFlightLiveScores: Promise<{
  items: LiveScoreItem[];
  hasLive: boolean;
  updatedAtISO: string;
}> | null = null;

function loadCacheFromDisk() {
  try {
    if (fs.existsSync(CACHE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf-8'));
      if (parsed && typeof parsed === 'object') {
        if (parsed.bulletin) cacheState.bulletin = parsed.bulletin;
        if (parsed.intel) cacheState.intel = parsed.intel;
        if (parsed.geminiWeek) cacheState.geminiWeek = parsed.geminiWeek;
      }
    }
  } catch {
    // ignore corrupt cache file
  }
}

function saveCacheToDisk() {
  try {
    if (!fs.existsSync(CACHE_DIR)) {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
    }
    fs.writeFileSync(CACHE_FILE, JSON.stringify(cacheState), 'utf-8');
  } catch {
    // ignore read-only disk
  }
}

function buildFixtureSignature(matches: MatchInput[]): string {
  return matches.map((m) => `${m.id}:${m.home}-${m.away}`).join('|');
}

function normalizeText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/ø/g, 'o')
    .replace(/æ/g, 'ae')
    .replace(/đ/g, 'd')
    .trim();
}

function normalizeTeamName(raw: string): string {
  return normalizeText(raw)
    .replace(/\b(fc|cf|sc|ac|as|rc|rb|fk|sk|sv|afc|bsc|1907|lizbon|cp)\b/g, ' ')
    .replace(/\bb\.\s*/g, 'borussia ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function teamMatchScore(target: string, candidate: string): number {
  const a = normalizeTeamName(target);
  const b = normalizeTeamName(candidate);
  if (!a || !b) return 0;
  if (a === b) return 100;
  if (a.includes(b) || b.includes(a)) return 85;
  const aliases: Record<string, string[]> = {
    'borussia dortmund': ['b dortmund', 'dortmund'],
    'borussia leverkusen': ['bayer leverkusen', 'leverkusen'],
    'bayer leverkusen': ['borussia leverkusen', 'leverkusen'],
    'bayern munich': ['bayern munchen', 'fc bayern munchen', 'bayern'],
    'eintracht frankfurt': ['frankfurt'],
    'rb leipzig': ['leipzig'],
    'vfb stuttgart': ['stuttgart'],
    internazionale: ['inter', 'inter milan'],
    'ac milan': ['milan'],
    'paris saint germain': ['psg', 'paris sg'],
    'manchester united': ['man utd', 'man united'],
    'manchester city': ['man city'],
    'tottenham hotspur': ['tottenham', 'spurs'],
    'wolverhampton wanderers': ['wolves', 'wolverhampton'],
    'nottingham forest': ['nottingham', 'nottm forest'],
    'atletico madrid': ['atletico', 'atletico de madrid'],
    'athletic club': ['athletic bilbao'],
    sporting: ['sporting cp', 'sporting lisbon', 'sporting lizbon'],
    fenerbahce: ['fenerbahce sk'],
    galatasaray: ['galatasaray sk'],
    besiktas: ['besiktas jk'],
    trabzonspor: ['trabzonspor as'],
    basaksehir: ['istanbul basaksehir', 'medipol basaksehir', 'rams basaksehir'],
    kasimpasa: ['kasimpasa sk'],
    eyupspor: ['ikas eyupspor'],
    goztepe: ['goztepe sk'],
    samsunspor: ['yilport samsunspor'],
    konyaspor: ['torku konyaspor', 'tumosan konyaspor'],
    alanyaspor: ['corendon alanyaspor'],
    antalyaspor: ['fraport tav antalyaspor'],
    kayserispor: ['mondihome kayserispor', 'bellona kayserispor'],
    rizespor: ['caykur rizespor'],
    gaziantep: ['gaziantep fk', 'gaziantep bb'],
    hatayspor: ['atakas hatayspor'],
    'adana demirspor': ['yukatel adana demirspor'],
    sivasspor: ['net global sivasspor', 'ems yapi sivasspor'],
    bodrum: ['bodrum fk', 'bodrumspor'],
    karagumruk: ['fatih karagumruk'],
    genclerbirligi: ['genclerbirligi sk'],
    ankaragucu: ['mke ankaragucu'],
    pendikspor: ['siltaş yapi pendikspor'],
    kocaelispor: ['kocaelispor'],
    amed: ['amedspor', 'amed sk'],
    lask: ['lask linz'],
    'bodo glimt': ['bodo', 'bodoe glimt'],
    'fc kobenhavn': ['copenhagen', 'kobenhavn', 'fc copenhagen'],
    olympiacos: ['olympiakos', 'olympiacos piraeus'],
    'aek athens': ['aek'],
    'union saint gilloise': ['union sg', 'royale union sg', 'union s g'],
    jablonec: ['fk jablonec']
  };
  for (const [key, list] of Object.entries(aliases)) {
    const group = [key, ...list];
    if (group.some((g) => a === g || a.includes(g)) && group.some((g) => b === g || b.includes(g))) {
      return 80;
    }
  }
  const tokensA = a.split(' ').filter((t) => t.length >= 3);
  const tokensB = b.split(' ').filter((t) => t.length >= 3);
  const hits = tokensA.filter((t) => tokensB.some((tb) => tb.includes(t) || t.includes(tb))).length;
  return hits > 0 ? Math.min(70, hits * 35) : 0;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .trim();
}

function normalizePlayerName(name: string): string {
  return normalizeText(name).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function mapStatusTag(rawTypeClass: string, rawInfo: string): { tag: AbsenceTag; priority: number } {
  const t = rawTypeClass.toLowerCase();
  const info = rawInfo.toLowerCase();
  if (
    t.includes('redcard') ||
    t.includes('suspend') ||
    info.includes('card') ||
    info.includes('suspend') ||
    info.includes('ban') ||
    info.includes('ceza')
  ) {
    return { tag: '[Cezalı]', priority: 3 };
  }
  if (
    t.includes('questionmark') ||
    t.includes('doubt') ||
    info.includes('doubt') ||
    info.includes('question') ||
    info.includes('şüphe')
  ) {
    return { tag: '[Şüpheli]', priority: 1 };
  }
  return { tag: '[Kesin Yok]', priority: 2 };
}

interface SgInjuryRow {
  player: string;
  games: number;
  tag: AbsenceTag;
  priority: number;
  info: string;
}

interface SgTeamBlock {
  title: string;
  isUefa: boolean;
  sourceUrl: string;
  rows: SgInjuryRow[];
}

const SG_INJURY_URLS: { url: string; isUefa: boolean }[] = [
  { url: 'https://www.sportsgambler.com/injuries/football/uefa-champions-league/', isUefa: true },
  { url: 'https://www.sportsgambler.com/injuries/football/uefa-europa-league/', isUefa: true },
  { url: 'https://www.sportsgambler.com/injuries/football/uefa-europa-conference-league/', isUefa: true },
  { url: 'https://www.sportsgambler.com/injuries/football/turkey-super-lig/', isUefa: false },
  { url: 'https://www.sportsgambler.com/injuries/football/england-premier-league/', isUefa: false },
  { url: 'https://www.sportsgambler.com/injuries/football/england-championship/', isUefa: false },
  { url: 'https://www.sportsgambler.com/injuries/football/spain-la-liga/', isUefa: false },
  { url: 'https://www.sportsgambler.com/injuries/football/spain-la-liga-2/', isUefa: false },
  { url: 'https://www.sportsgambler.com/injuries/football/italy-serie-a/', isUefa: false },
  { url: 'https://www.sportsgambler.com/injuries/football/italy-serie-b/', isUefa: false },
  { url: 'https://www.sportsgambler.com/injuries/football/germany-bundesliga/', isUefa: false },
  { url: 'https://www.sportsgambler.com/injuries/football/germany-2-bundesliga/', isUefa: false },
  { url: 'https://www.sportsgambler.com/injuries/football/france-ligue-1/', isUefa: false },
  { url: 'https://www.sportsgambler.com/injuries/football/netherlands-eredivisie/', isUefa: false },
  { url: 'https://www.sportsgambler.com/injuries/football/portugal-primeira-liga/', isUefa: false },
  { url: 'https://www.sportsgambler.com/injuries/football/belgium-first-division-a/', isUefa: false },
  { url: 'https://www.sportsgambler.com/injuries/football/austria-bundesliga/', isUefa: false },
  { url: 'https://www.sportsgambler.com/injuries/football/norway-eliteserien/', isUefa: false },
  { url: 'https://www.sportsgambler.com/injuries/football/denmark-superliga/', isUefa: false },
  { url: 'https://www.sportsgambler.com/injuries/football/sweden-allsvenskan/', isUefa: false },
  { url: 'https://www.sportsgambler.com/injuries/football/switzerland-super-league/', isUefa: false },
  { url: 'https://www.sportsgambler.com/injuries/football/scottish-premiership/', isUefa: false }
];

async function fetchSportsGamblerAll(): Promise<SgTeamBlock[]> {
  const results = await Promise.all(
    SG_INJURY_URLS.map(async ({ url, isUefa }) => {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 9000);
        const r = await fetch(url, {
          signal: controller.signal,
          headers: { 'User-Agent': 'Mozilla/5.0' }
        });
        clearTimeout(timeout);
        if (!r.ok) return [] as SgTeamBlock[];
        const html = await r.text();
        const blocks = html.split(/<div class="injury-block">/i).slice(1);
        return blocks.map((b) => {
          const title = decodeHtmlEntities(
            (b.match(/<h3[^>]*>([\s\S]*?)<\/h3>/)?.[1] || '')
              .replace(/<[^>]+>/g, ' ')
              .replace(/\s+/g, ' ')
          );
          const rows: SgInjuryRow[] = [
            ...b.matchAll(/<div class="inj-container(?! inj-titles)[^>]*>([\s\S]*?)<\/div>/g)
          ]
            .map((m) => {
              const rowHtml = m[1];
              const typeClass =
                rowHtml.match(/class="inj-type\s+([^"]*)"/)?.[1] || '';
              const player = decodeHtmlEntities(
                (rowHtml.match(/class="inj-player"[^>]*>([\s\S]*?)<\/span>/)?.[1] || '')
                  .replace(/<[^>]+>/g, '')
                  .trim()
              );
              const gamesRaw = (
                rowHtml.match(/class="inj-game[^"]*"[^>]*>([\s\S]*?)<\/span>/)?.[1] || ''
              )
                .replace(/<[^>]+>/g, '')
                .trim();
              const info = decodeHtmlEntities(
                (rowHtml.match(/class="inj-info"[^>]*>([\s\S]*?)<\/span>/)?.[1] || '')
                  .replace(/<[^>]+>/g, '')
                  .trim()
              );
              const parsed = parseInt(gamesRaw, 10);
              const { tag, priority } = mapStatusTag(typeClass, info);
              return {
                player,
                games: Number.isFinite(parsed) && parsed > 0 ? parsed : 0,
                tag,
                priority,
                info
              };
            })
            .filter((row) => row.player.length > 0);
          return { title, isUefa, sourceUrl: url, rows };
        });
      } catch {
        return [] as SgTeamBlock[];
      }
    })
  );
  return results.flat();
}

const SG_LINEUP_URLS: string[] = [
  'https://www.sportsgambler.com/lineups/football/uefa-champions-league/',
  'https://www.sportsgambler.com/lineups/football/uefa-europa-league/',
  'https://www.sportsgambler.com/lineups/football/uefa-europa-conference-league/',
  'https://www.sportsgambler.com/lineups/football/turkey-super-lig/',
  'https://www.sportsgambler.com/lineups/football/england-premier-league/',
  'https://www.sportsgambler.com/lineups/football/spain-la-liga/',
  'https://www.sportsgambler.com/lineups/football/italy-serie-a/',
  'https://www.sportsgambler.com/lineups/football/germany-bundesliga/',
  'https://www.sportsgambler.com/lineups/football/france-ligue-1/',
  'https://www.sportsgambler.com/lineups/football/netherlands-eredivisie/',
  'https://www.sportsgambler.com/lineups/football/portugal-primeira-liga/',
  'https://www.sportsgambler.com/lineups/football/belgium-first-division-a/',
  'https://www.sportsgambler.com/lineups/football/austria-bundesliga/',
  'https://www.sportsgambler.com/lineups/football/norway-eliteserien/'
];

interface SgLineupRef {
  id: string;
  home: string;
  away: string;
  pageUrl: string;
}

interface SgMatchLineup {
  homeText: string;
  awayText: string;
  sourceUrl: string;
}

async function fetchSportsGamblerLineupsForMatches(
  matches: MatchInput[]
): Promise<Map<number, SgMatchLineup>> {
  const out = new Map<number, SgMatchLineup>();
  const refs: SgLineupRef[] = [];
  const seenIds = new Set<string>();

  await Promise.all(
    SG_LINEUP_URLS.map(async (url) => {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);
        const r = await fetch(url, {
          signal: controller.signal,
          headers: { 'User-Agent': 'Mozilla/5.0' }
        });
        clearTimeout(timeout);
        if (!r.ok) return;
        const html = await r.text();
        const rows = html.split(/<div class="lineup-row">/i).slice(1);
        for (const row of rows) {
          const home = decodeHtmlEntities(
            (row.match(/<span class="fxs-team home"[^>]*>([\s\S]*?)<\/span>/)?.[1] || '')
              .replace(/<[^>]+>/g, '')
              .trim()
          );
          const away = decodeHtmlEntities(
            (row.match(/<span class="fxs-team"[^>]*>([\s\S]*?)<\/span>/)?.[1] || '')
              .replace(/<[^>]+>/g, '')
              .trim()
          );
          const id = row.match(/reply_click\((\d+)\)/)?.[1] || '';
          if (id && home && away && !seenIds.has(id)) {
            seenIds.add(id);
            refs.push({ id, home, away, pageUrl: url });
          }
        }
      } catch {
        // ignore lineup index error
      }
    })
  );

  const matched: { match: MatchInput; ref: SgLineupRef; swapped: boolean }[] = [];
  for (const m of matches) {
    let best: { ref: SgLineupRef; score: number; swapped: boolean } | null = null;
    for (const ref of refs) {
      const sDirect = teamMatchScore(m.home, ref.home) + teamMatchScore(m.away, ref.away);
      const sSwap = teamMatchScore(m.home, ref.away) + teamMatchScore(m.away, ref.home);
      if (sDirect >= 130 && (!best || sDirect > best.score)) {
        best = { ref, score: sDirect, swapped: false };
      } else if (sSwap >= 130 && (!best || sSwap > best.score)) {
        best = { ref, score: sSwap, swapped: true };
      }
    }
    if (best) {
      matched.push({ match: m, ref: best.ref, swapped: best.swapped });
    }
  }

  for (let i = 0; i < matched.length; i += 5) {
    const batch = matched.slice(i, i + 5);
    await Promise.all(
      batch.map(async ({ match, ref, swapped }) => {
        try {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 8000);
          const r = await fetch(
            `https://www.sportsgambler.com/lineups/lineups-load2.php?id=${encodeURIComponent(ref.id)}`,
            { signal: controller.signal, headers: { 'User-Agent': 'Mozilla/5.0' } }
          );
          clearTimeout(timeout);
          if (!r.ok) return;
          const html = await r.text();

          const formations = [...html.matchAll(/<h3[^>]*>([\s\S]*?)<\/h3>/g)]
            .map((m) => decodeHtmlEntities(m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')))
            .filter((t) => /lineup/i.test(t))
            .slice(0, 2);

          const isConfirmed = formations.some((f) => /confirmed/i.test(f));
          const formRegex = /(\d-\d-\d(?:-\d)?)/;
          const form1 = formations[0]?.match(formRegex)?.[1] || '';
          const form2 = formations[1]?.match(formRegex)?.[1] || '';

          const homeChunk = html.split(/class="lineups-away/i)[0] || '';
          const awayChunk = html.split(/class="lineups-away/i)[1] || '';

          const extractPlayers = (chunk: string) =>
            [...chunk.matchAll(/class="player-name"[^>]*>([\s\S]*?)<\/span>/g)]
              .map((m) => decodeHtmlEntities(m[1].replace(/<[^>]+>/g, '').trim()))
              .filter(Boolean)
              .slice(0, 11);

          const pHome = extractPlayers(homeChunk);
          const pAway = extractPlayers(awayChunk);

          const prefix = isConfirmed ? 'İlk 11' : 'Muhtemel 11';
          const text1 =
            pHome.length >= 7
              ? `${prefix}${form1 ? ` (${form1})` : ''}: ${pHome.join(', ')}`
              : '';
          const text2 =
            pAway.length >= 7
              ? `${prefix}${form2 ? ` (${form2})` : ''}: ${pAway.join(', ')}`
              : '';

          const homeText = swapped ? text2 : text1;
          const awayText = swapped ? text1 : text2;
          if (homeText || awayText) {
            out.set(match.id, { homeText, awayText, sourceUrl: ref.pageUrl });
          }
        } catch {
          // ignore individual lineup detail error
        }
      })
    );
  }

  return out;
}

const ESPN_DOMESTIC_LEAGUES = [
  'tur.1',
  'tur.2',
  'eng.1',
  'eng.2',
  'esp.1',
  'esp.2',
  'ita.1',
  'ita.2',
  'ger.1',
  'ger.2',
  'fra.1',
  'ned.1',
  'por.1',
  'bel.1',
  'gre.1',
  'aut.1',
  'nor.1',
  'den.1',
  'swe.1',
  'sui.1',
  'sco.1'
];

interface EspnRosterPlayer {
  name: string;
  norm: string;
  appearances: number;
}

async function fetchEspnTeamAppearances(
  teamNames: string[]
): Promise<Map<string, EspnRosterPlayer[]>> {
  const result = new Map<string, EspnRosterPlayer[]>();
  const leagueTeams: { league: string; id: string; displayName: string }[] = [];

  await Promise.all(
    ESPN_DOMESTIC_LEAGUES.map(async (lg) => {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 7000);
        const r = await fetch(
          `https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/teams?limit=50`,
          { signal: controller.signal }
        );
        clearTimeout(timeout);
        if (!r.ok) return;
        const j = (await r.json()) as {
          sports?: Array<{
            leagues?: Array<{
              teams?: Array<{ team?: { id?: string; displayName?: string } }>;
            }>;
          }>;
        };
        for (const item of j.sports?.[0]?.leagues?.[0]?.teams ?? []) {
          if (item.team?.id && item.team?.displayName) {
            leagueTeams.push({ league: lg, id: item.team.id, displayName: item.team.displayName });
          }
        }
      } catch {
        // ignore league list error
      }
    })
  );

  const matchedTargets: { teamName: string; league: string; id: string }[] = [];
  for (const tName of teamNames) {
    let best: { league: string; id: string; score: number } | null = null;
    for (const lt of leagueTeams) {
      const sc = teamMatchScore(tName, lt.displayName);
      if (sc >= 75 && (!best || sc > best.score)) {
        best = { league: lt.league, id: lt.id, score: sc };
      }
    }
    if (best) {
      matchedTargets.push({ teamName: tName, league: best.league, id: best.id });
    }
  }

  for (let i = 0; i < matchedTargets.length; i += 6) {
    const batch = matchedTargets.slice(i, i + 6);
    await Promise.all(
      batch.map(async (target) => {
        try {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 7000);
          const r = await fetch(
            `https://site.api.espn.com/apis/site/v2/sports/soccer/${target.league}/teams/${target.id}/roster`,
            { signal: controller.signal }
          );
          clearTimeout(timeout);
          if (!r.ok) return;
          const j = (await r.json()) as {
            athletes?: Array<{
              fullName?: string;
              displayName?: string;
              statistics?: {
                splits?: {
                  categories?: Array<{
                    stats?: Array<{ name?: string; value?: number }>;
                  }>;
                };
              };
            }>;
          };
          const players: EspnRosterPlayer[] = (j.athletes ?? [])
            .map((a) => {
              const name = a.fullName || a.displayName || '';
              const apps =
                a.statistics?.splits?.categories
                  ?.flatMap((c) => c.stats ?? [])
                  .find((s) => s.name === 'appearances')?.value ?? 0;
              return {
                name,
                norm: normalizePlayerName(name),
                appearances: Number.isFinite(apps) ? Math.round(apps) : 0
              };
            })
            .filter((p) => p.name.length > 0);
          result.set(target.teamName, players);
        } catch {
          // ignore roster error
        }
      })
    );
  }

  return result;
}

function findPlayerAppearances(playerName: string, roster: EspnRosterPlayer[]): number {
  const normTarget = normalizePlayerName(playerName);
  if (!normTarget || roster.length === 0) return 0;

  const exact = roster.find((p) => p.norm === normTarget);
  if (exact) return exact.appearances;

  const tokens = normTarget.split(' ').filter((t) => t.length >= 2);
  const lastToken = tokens[tokens.length - 1];
  const firstInitial = tokens[0]?.[0];

  const matchByLast = roster.filter((p) => {
    const pTokens = p.norm.split(' ');
    const pLast = pTokens[pTokens.length - 1];
    if (pLast === lastToken && lastToken && lastToken.length >= 4) {
      if (tokens.length === 1) return true;
      return !firstInitial || pTokens[0]?.[0] === firstInitial;
    }
    return p.norm.includes(normTarget) || normTarget.includes(p.norm);
  });

  if (matchByLast.length > 0) {
    return Math.max(...matchByLast.map((p) => p.appearances));
  }
  return 0;
}

interface EspnEventRef {
  league: string;
  eventId: string;
  homeName: string;
  awayName: string;
}

async function collectEspnEvents(matches: MatchInput[]): Promise<EspnEventRef[]> {
  const leagues = [
    'uefa.champions',
    'uefa.europa',
    'uefa.europa.conf',
    'tur.1',
    'tur.2',
    'eng.1',
    'eng.2',
    'esp.1',
    'ita.1',
    'ger.1',
    'fra.1'
  ];

  const dateSet = new Set<string>();
  const now = new Date();
  const year = now.getUTCFullYear();
  for (let offset = 0; offset <= 4; offset++) {
    const d = new Date(now.getTime() + offset * 86400000);
    dateSet.add(d.toISOString().slice(0, 10).replace(/-/g, ''));
  }
  for (const m of matches) {
    const dt = (m.date || '').match(/^(\d{2})\.(\d{2})/);
    if (dt) {
      dateSet.add(`${year}${dt[2]}${dt[1]}`);
    }
  }

  const dates = Array.from(dateSet).slice(0, 5);
  const refs: EspnEventRef[] = [];
  const seenIds = new Set<string>();

  const primaryLeagues = leagues.slice(0, 4);
  const fetches: Promise<void>[] = [];

  for (const lg of leagues) {
    const queryDates = primaryLeagues.includes(lg) ? ['', ...dates] : [''];
    for (const dt of queryDates) {
      const qs = dt ? `?dates=${dt}` : '';
      fetches.push(
        (async () => {
          try {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 7000);
            const r = await fetch(
              `https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard${qs}`,
              { signal: controller.signal }
            );
            clearTimeout(timeout);
            if (!r.ok) return;
            const d = (await r.json()) as {
              events?: Array<{
                id?: string;
                competitions?: Array<{
                  competitors?: Array<{ homeAway?: string; team?: { displayName?: string } }>;
                }>;
              }>;
            };
            for (const ev of d.events ?? []) {
              if (!ev.id || seenIds.has(ev.id)) continue;
              const comps = ev.competitions?.[0]?.competitors ?? [];
              const homeC = comps.find((c) => c.homeAway === 'home');
              const awayC = comps.find((c) => c.homeAway === 'away');
              if (homeC?.team?.displayName && awayC?.team?.displayName) {
                seenIds.add(ev.id);
                refs.push({
                  league: lg,
                  eventId: ev.id,
                  homeName: homeC.team.displayName,
                  awayName: awayC.team.displayName
                });
              }
            }
          } catch {
            // ignore individual league fetch error
          }
        })()
      );
    }
  }

  await Promise.all(fetches);
  return refs;
}

function mapEspnResult(res?: string): FormRes {
  const r = (res || '').toUpperCase();
  if (r === 'W') return 'G';
  if (r === 'D') return 'B';
  return 'M';
}

interface EspnInjuryItem {
  name: string;
  tag: AbsenceTag;
  priority: number;
}

interface EspnSummaryExtracted {
  formHome?: FormRes[];
  formAway?: FormRes[];
  last5Home?: { r: FormRes; text: string }[];
  last5Away?: { r: FormRes; text: string }[];
  lineupHome?: string;
  lineupAway?: string;
  injuriesHome?: EspnInjuryItem[];
  injuriesAway?: EspnInjuryItem[];
  standingsHome?: string;
  standingsAway?: string;
  eventUrl?: string;
}

async function fetchEspnMatchSummary(
  ref: EspnEventRef,
  match: MatchInput
): Promise<EspnSummaryExtracted> {
  const out: EspnSummaryExtracted = {
    eventUrl: `https://www.espn.com/soccer/match/_/gameId/${ref.eventId}`
  };
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    const r = await fetch(
      `https://site.api.espn.com/apis/site/v2/sports/soccer/${ref.league}/summary?event=${ref.eventId}`,
      { signal: controller.signal }
    );
    clearTimeout(timeout);
    if (!r.ok) return out;
    const d = (await r.json()) as {
      lastFiveGames?: Array<{
        team?: { displayName?: string };
        events?: Array<{
          gameResult?: string;
          score?: string;
          opponent?: { displayName?: string };
        }>;
      }>;
      rosters?: Array<{
        homeAway?: string;
        team?: { displayName?: string };
        roster?: Array<{
          starter?: boolean;
          athlete?: { displayName?: string; shortName?: string };
        }>;
      }>;
      injuries?: Array<{
        team?: { displayName?: string };
        injuries?: Array<{
          status?: string;
          athlete?: { displayName?: string };
          details?: { type?: string };
        }>;
      }>;
      standings?: {
        groups?: Array<{
          standings?: {
            entries?: Array<{
              team?: string | { displayName?: string };
              stats?: Array<{ abbreviation?: string; displayValue?: string }>;
            }>;
          };
        }>;
      };
    };

    for (const l5 of d.lastFiveGames ?? []) {
      const tName = l5.team?.displayName || '';
      const isHome = teamMatchScore(match.home, tName) >= teamMatchScore(match.away, tName);
      const parsed = (l5.events ?? []).slice(0, 5).map((e) => {
        const res = mapEspnResult(e.gameResult);
        return {
          r: res,
          text: `${e.opponent?.displayName || 'Rakip'} (${e.score || '-'})`
        };
      });
      if (parsed.length > 0) {
        if (isHome) {
          out.formHome = parsed.map((p) => p.r);
          out.last5Home = parsed;
        } else {
          out.formAway = parsed.map((p) => p.r);
          out.last5Away = parsed;
        }
      }
    }

    for (const rost of d.rosters ?? []) {
      const tName = rost.team?.displayName || '';
      const isHome =
        rost.homeAway === 'home' ||
        teamMatchScore(match.home, tName) > teamMatchScore(match.away, tName);
      const starters = (rost.roster ?? [])
        .filter((p) => p.starter && (p.athlete?.shortName || p.athlete?.displayName))
        .map((p) => p.athlete?.shortName || p.athlete?.displayName || '')
        .slice(0, 11);
      if (starters.length >= 7) {
        const txt = `İlk 11: ${starters.join(', ')}`;
        if (isHome) out.lineupHome = txt;
        else out.lineupAway = txt;
      }
    }

    for (const injGroup of d.injuries ?? []) {
      const tName = injGroup.team?.displayName || '';
      const isHome = teamMatchScore(match.home, tName) >= teamMatchScore(match.away, tName);
      const list: EspnInjuryItem[] = (injGroup.injuries ?? [])
        .map((ij) => {
          const name = ij.athlete?.displayName?.trim() || '';
          const status = ij.status || '';
          const detail = ij.details?.type || '';
          const { tag, priority } = mapStatusTag(status, detail);
          return { name, tag, priority };
        })
        .filter((x) => x.name.length > 0);
      if (list.length > 0) {
        if (isHome) out.injuriesHome = list;
        else out.injuriesAway = list;
      }
    }

    const entries = d.standings?.groups?.[0]?.standings?.entries ?? [];
    for (let idx = 0; idx < entries.length; idx++) {
      const ent = entries[idx];
      const tName = typeof ent.team === 'string' ? ent.team : ent.team?.displayName || '';
      const hScore = teamMatchScore(match.home, tName);
      const aScore = teamMatchScore(match.away, tName);
      if (hScore < 60 && aScore < 60) continue;
      const stat = (abbr: string) =>
        ent.stats?.find((s) => s.abbreviation === abbr)?.displayValue || '';
      const pts = stat('P') || stat('PTS');
      const gp = stat('GP');
      const rk = stat('RK') || stat('POS') || String(idx + 1);
      if (pts) {
        const summary = `${rk}. sıra · ${pts} P (${gp || '?'} maç)`;
        if (hScore >= aScore && !out.standingsHome) out.standingsHome = summary;
        if (aScore > hScore && !out.standingsAway) out.standingsAway = summary;
      }
    }
  } catch {
    // ignore ESPN summary failure
  }
  return out;
}

interface NewsIntel {
  highlight?: string;
  source?: { title: string; uri: string };
}

async function fetchGoogleNewsForMatch(m: MatchInput): Promise<NewsIntel> {
  try {
    const query = `${m.home} ${m.away} sakat OR cezalı OR kadro`;
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=tr&gl=TR&ceid=TR:tr`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const r = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0' }
    });
    clearTimeout(timeout);
    if (!r.ok) return {};
    const xml = await r.text();
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 6);
    const nowMs = Date.now();
    const normHome = normalizeTeamName(m.home).split(' ')[0] || '';
    const normAway = normalizeTeamName(m.away).split(' ')[0] || '';

    for (const it of items) {
      const block = it[1];
      const rawTitle = decodeHtmlEntities(
        (block.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '')
          .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
          .trim()
      );
      const pubRaw = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1]?.trim() || '';
      const pubMs = pubRaw ? Date.parse(pubRaw) : NaN;
      if (Number.isFinite(pubMs) && nowMs - pubMs > 10 * 24 * 60 * 60 * 1000) {
        continue;
      }
      const normTitle = normalizeTeamName(rawTitle);
      if (
        (normHome.length >= 3 && normTitle.includes(normHome)) ||
        (normAway.length >= 3 && normTitle.includes(normAway))
      ) {
        return {
          highlight: rawTitle.slice(0, 140),
          source: {
            title: 'Google Haberler (Maç Önü)',
            uri: `https://news.google.com/search?q=${encodeURIComponent(`${m.home} ${m.away} sakat cezalı`)}&hl=tr&gl=TR`
          }
        };
      }
    }
  } catch {
    // ignore RSS errors
  }
  return {};
}

function findBestSgBlock(
  teamName: string,
  blocks: SgTeamBlock[],
  wantUefa: boolean
): SgTeamBlock | null {
  let best: { block: SgTeamBlock; score: number } | null = null;
  for (const b of blocks) {
    if (b.isUefa !== wantUefa) continue;
    const sc = teamMatchScore(teamName, b.title);
    if (sc >= 75 && (!best || sc > best.score)) {
      best = { block: b, score: sc };
    }
  }
  return best?.block ?? null;
}

function buildMissingSummary(
  teamName: string,
  isEuMatch: boolean,
  sgBlocks: SgTeamBlock[],
  espnRoster: EspnRosterPlayer[],
  espnInjuries?: EspnInjuryItem[]
): { text: string; sourceUrls: string[] } {
  const uefaBlock = findBestSgBlock(teamName, sgBlocks, true);
  const domBlock = findBestSgBlock(teamName, sgBlocks, false);

  const sourceUrls: string[] = [];
  if (uefaBlock?.sourceUrl) sourceUrls.push(uefaBlock.sourceUrl);
  if (domBlock?.sourceUrl && !sourceUrls.includes(domBlock.sourceUrl)) {
    sourceUrls.push(domBlock.sourceUrl);
  }

  const primaryRows =
    isEuMatch && uefaBlock && uefaBlock.rows.length > 0
      ? uefaBlock.rows
      : domBlock?.rows ?? uefaBlock?.rows ?? [];

  const uefaMap = new Map<string, number>();
  for (const r of uefaBlock?.rows ?? []) {
    uefaMap.set(normalizePlayerName(r.player), r.games);
  }
  const domMap = new Map<string, number>();
  for (const r of domBlock?.rows ?? []) {
    domMap.set(normalizePlayerName(r.player), r.games);
  }

  const combined = new Map<
    string,
    { name: string; matches: number; tag: AbsenceTag; priority: number }
  >();

  for (const r of primaryRows) {
    const norm = normalizePlayerName(r.player);
    if (!norm) continue;
    const espnApps = findPlayerAppearances(r.player, espnRoster);
    const domGames = Math.max(espnApps, domMap.get(norm) ?? 0);
    const uefaGames = uefaMap.get(norm) ?? 0;
    const totalMatches = domGames + uefaGames;
    const prev = combined.get(norm);
    if (!prev || r.priority > prev.priority) {
      combined.set(norm, {
        name: r.player,
        matches: Math.max(totalMatches, prev?.matches ?? 0),
        tag: r.tag,
        priority: r.priority
      });
    }
  }

  for (const ij of espnInjuries ?? []) {
    const norm = normalizePlayerName(ij.name);
    if (!norm) continue;
    const espnApps = findPlayerAppearances(ij.name, espnRoster);
    const domGames = Math.max(espnApps, domMap.get(norm) ?? 0);
    const uefaGames = uefaMap.get(norm) ?? 0;
    const totalMatches = domGames + uefaGames;
    const prev = combined.get(norm);
    if (!prev) {
      combined.set(norm, {
        name: ij.name,
        matches: totalMatches,
        tag: ij.tag,
        priority: ij.priority
      });
    } else if (ij.priority > prev.priority) {
      combined.set(norm, { ...prev, tag: ij.tag, priority: ij.priority });
    }
  }

  // Strictly exclude any player with fewer than 5 matches played
  const list = Array.from(combined.values())
    .filter((p) => p.matches >= MIN_PLAYER_APPEARANCES)
    .sort((a, b) => {
      if (b.matches !== a.matches) return b.matches - a.matches;
      return b.priority - a.priority;
    })
    .slice(0, 7);

  if (list.length === 0) {
    const checked = Boolean(uefaBlock || domBlock || espnRoster.length > 0);
    return {
      text: checked ? 'Bildirilen kritik eksik yok (5+ maç)' : '',
      sourceUrls
    };
  }

  return {
    text: list.map((p) => `${p.name} ${p.tag} (${p.matches} maç)`).join(', '),
    sourceUrls
  };
}

function extractLineupPlayers(lineupText?: string): string[] {
  if (!lineupText) return [];
  const cleaned = lineupText
    .replace(/^(?:İlk|Muhtemel|Tahmini)\s*11(?:\s*\([^)]*\))?\s*:\s*/i, '')
    .trim();
  if (!cleaned) return [];
  return cleaned
    .split(/[,;•]+/)
    .map((p) => p.replace(/\([^)]*\)/g, '').trim())
    .filter((p) => p.length >= 2);
}

function playersLikelyMatch(aRaw: string, bRaw: string): boolean {
  const a = normalizePlayerName(aRaw);
  const b = normalizePlayerName(bRaw);
  if (!a || !b) return false;
  if (a === b || a.includes(b) || b.includes(a)) return true;

  const ta = a.split(' ').filter((t) => t.length >= 1);
  const tb = b.split(' ').filter((t) => t.length >= 1);
  if (ta.length === 0 || tb.length === 0) return false;

  const lastA = ta[ta.length - 1];
  const lastB = tb[tb.length - 1];
  const firstA = ta[0]?.[0];
  const firstB = tb[0]?.[0];

  // Exact surname match (min 4 chars) + matching first initial when both have first tokens
  if (lastA.length >= 4 && lastA === lastB) {
    if (ta.length === 1 || tb.length === 1) return true;
    if (firstA && firstB && firstA === firstB) return true;
  }

  // Handle multi-word surnames like "Davinson Sanchez Mina" vs "D. Sanchez"
  const longA = ta.filter((t) => t.length >= 5);
  const longB = tb.filter((t) => t.length >= 5);
  const sharedLong = longA.filter((t) => longB.includes(t));
  if (sharedLong.length >= 1 && firstA === firstB) return true;

  return false;
}

function reconcileMissingWithLineup(missingText?: string, lineupText?: string): string {
  if (!missingText || !missingText.trim()) return '';
  const low = missingText.toLowerCase();
  if (low.includes('bildirilen kritik eksik yok') || low.includes('bildirilen resmi eksik')) {
    return missingText.trim();
  }

  const lineupPlayers = extractLineupPlayers(lineupText);
  if (lineupPlayers.length === 0) return missingText.trim();

  const entries = missingText
    .split(/[,;•]+/)
    .map((e) => e.trim())
    .filter(Boolean);

  const kept = entries.filter((entry) => {
    const playerName = entry.split(/[\[(]/)[0]?.trim() || '';
    if (!playerName) return true;
    const isInLineup = lineupPlayers.some((lp) => playersLikelyMatch(playerName, lp));
    return !isInLineup;
  });

  if (kept.length === 0) {
    return 'Bildirilen kritik eksik yok (İlk/Muhtemel 11 ile doğrulandı)';
  }
  return kept.join(', ');
}

function buildMatchIntelItem(
  m: MatchInput,
  espnSummary: EspnSummaryExtracted,
  sgBlocks: SgTeamBlock[],
  espnRosterMap: Map<string, EspnRosterPlayer[]>,
  sgLineup?: SgMatchLineup,
  news?: NewsIntel
): MatchIntelResultItem {
  const homeRoster = espnRosterMap.get(m.home) ?? [];
  const awayRoster = espnRosterMap.get(m.away) ?? [];
  const isEuMatch = m.league !== 'TR';

  const homeMiss = buildMissingSummary(
    m.home,
    isEuMatch,
    sgBlocks,
    homeRoster,
    espnSummary.injuriesHome
  );
  const awayMiss = buildMissingSummary(
    m.away,
    isEuMatch,
    sgBlocks,
    awayRoster,
    espnSummary.injuriesAway
  );

  const lineupHome = espnSummary.lineupHome || sgLineup?.homeText || '';
  const lineupAway = espnSummary.lineupAway || sgLineup?.awayText || '';
  const reconciledMissingHome = reconcileMissingWithLineup(homeMiss.text, lineupHome);
  const reconciledMissingAway = reconcileMissingWithLineup(awayMiss.text, lineupAway);
  const highlight = '';

  const sources: { title: string; uri: string }[] = [];
  const seenUri = new Set<string>();
  const addSource = (title: string, uri?: string) => {
    if (!uri || !/^https?:\/\//i.test(uri) || seenUri.has(uri)) return;
    seenUri.add(uri);
    sources.push({ title, uri });
  };

  for (const u of [...homeMiss.sourceUrls, ...awayMiss.sourceUrls]) {
    addSource('SportsGambler Sakat/Cezalı', u);
  }
  if (sgLineup?.sourceUrl) {
    addSource('SportsGambler Muhtemel 11', sgLineup.sourceUrl);
  }
  if (espnSummary.eventUrl) {
    addSource('ESPN Maç Verileri', espnSummary.eventUrl);
  }
  if (news?.source) {
    addSource(news.source.title, news.source.uri);
  }

  return {
    id: m.id,
    missingHome: reconciledMissingHome,
    missingAway: reconciledMissingAway,
    lineupHome,
    lineupAway,
    highlight,
    formHome: espnSummary.formHome,
    formAway: espnSummary.formAway,
    last5Home: espnSummary.last5Home,
    last5Away: espnSummary.last5Away,
    standingsHome: espnSummary.standingsHome,
    standingsAway: espnSummary.standingsAway,
    sources: sources.slice(0, 4),
    provider: 'multi-source'
  };
}

async function fetchEspnSummariesForMatches(
  matches: MatchInput[],
  espnEvents: EspnEventRef[]
): Promise<Map<number, EspnSummaryExtracted>> {
  const summaries = new Map<number, EspnSummaryExtracted>();
  for (let i = 0; i < matches.length; i += 4) {
    const chunk = matches.slice(i, i + 4);
    await Promise.all(
      chunk.map(async (m) => {
        let bestRef: EspnEventRef | null = null;
        let bestScore = 0;
        for (const ev of espnEvents) {
          const sDirect = teamMatchScore(m.home, ev.homeName) + teamMatchScore(m.away, ev.awayName);
          const sSwap = teamMatchScore(m.home, ev.awayName) + teamMatchScore(m.away, ev.homeName);
          const top = Math.max(sDirect, sSwap);
          if (top > bestScore) {
            bestScore = top;
            bestRef = ev;
          }
        }
        const espn =
          bestRef && bestScore >= 130
            ? await fetchEspnMatchSummary(bestRef, m)
            : ({} as EspnSummaryExtracted);
        summaries.set(m.id, espn);
      })
    );
  }
  return summaries;
}

async function fetchGoogleNewsBatch(matches: MatchInput[]): Promise<Map<number, NewsIntel>> {
  const out = new Map<number, NewsIntel>();
  for (let i = 0; i < matches.length; i += 5) {
    const chunk = matches.slice(i, i + 5);
    await Promise.all(
      chunk.map(async (m) => {
        const res = await fetchGoogleNewsForMatch(m);
        if (res.highlight || res.source) {
          out.set(m.id, res);
        }
      })
    );
  }
  return out;
}

async function callGeminiWithSearchFallback(params: {
  prompt: string;
  systemInstruction: string;
  preferLiteFirst?: boolean;
}) {
  if (Date.now() < geminiQuotaCooldownUntil) {
    throw new Error('429 RESOURCE_EXHAUSTED: Gemini kota soğuma süresi aktif.');
  }
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('NO_GEMINI_KEY');
  }
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
  });
  const candidateModels = params.preferLiteFirst
    ? ['gemini-3.1-flash-lite', 'gemini-4-hydrogen']
    : ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];
  let lastErr: unknown = null;
  let allQuotaErrors = true;
  for (const model of candidateModels) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: params.prompt,
        config: {
          systemInstruction: params.systemInstruction,
          tools: [{ googleSearch: {} }],
          ...(model === 'gemini-4-hydrogen'
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {})
        }
      });
      return { response, model };
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
      const isQuota =
        msg.includes('429') || msg.includes('quota') || msg.includes('resource_exhausted');
      if (!isQuota) allQuotaErrors = false;
      if (
        isQuota ||
        msg.includes('404') ||
        msg.includes('not found') ||
        msg.includes('no longer available')
      ) {
        continue;
      }
      throw err;
    }
  }
  if (allQuotaErrors) {
    geminiQuotaCooldownUntil = Date.now() + 90_000;
  }
  throw lastErr ?? new Error('Gemini model unavailable');
}

function parseJsonObjectFromText<T>(raw: string): T | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : raw).trim();
  const first = candidate.indexOf('{');
  const last = candidate.lastIndexOf('}');
  if (first < 0 || last <= first) return null;
  try {
    return JSON.parse(candidate.slice(first, last + 1)) as T;
  } catch {
    return null;
  }
}

async function fetchGeminiSquadBatch(
  matches: MatchInput[],
  knownLineupsById?: Map<number, { hasHome: boolean; hasAway: boolean }>
): Promise<
  Map<
    number,
    {
      missingHome: string;
      missingAway: string;
      lineupHome: string;
      lineupAway: string;
      highlight: string;
      sources: { title: string; uri: string }[];
    }
  >
> {
  const out = new Map<
    number,
    {
      missingHome: string;
      missingAway: string;
      lineupHome: string;
      lineupAway: string;
      highlight: string;
      sources: { title: string; uri: string }[];
    }
  >();

  const todayStr = new Date().toLocaleDateString('tr-TR');
  const systemInstruction = [
    `Tarih: ${todayStr}. Futbol maçları için Google Arama ile resmi sakat/cezalı ve eksik olan muhtemel 11 bilgisini çıkar.`,
    'Kurallar:',
    '1. İlk/Muhtemel 11de yer alan oyuncuyu asla sakat/eksik listesine yazma.',
    '2. Sakat/Cezalı formatı: "Oyuncu [Kesin Yok], Oyuncu2 [Cezalı]" veya "Bildirilen kritik eksik yok".',
    '3. "11 YOK" işaretli takımlar için "Muhtemel 11: ..." (11 ad) yaz; "11 VAR" olanlarda lineup alanını "" bırak.',
    '4. SADECE JSON döndür: {"matches":[{"id":1,"missingHome":"...","missingAway":"...","lineupHome":"","lineupAway":""}]}'
  ].join('\n');

  const matchListText = matches
    .map((m) => {
      const k = knownLineupsById?.get(m.id);
      const hTag = k?.hasHome ? '11 VAR' : '11 YOK';
      const aTag = k?.hasAway ? '11 VAR' : '11 YOK';
      return `${m.id}. ${m.home}(${hTag}) - ${m.away}(${aTag}) [${m.date || '-'}]`;
    })
    .join('\n');

  const prompt = [
    `Tarih: ${todayStr}. Aşağıdaki maçların resmi sakat/cezalı durumunu ve "11 YOK" olan takımların muhtemel 11ini getir:`,
    matchListText
  ].join('\n');

  const { response } = await callGeminiWithSearchFallback({
    prompt,
    systemInstruction,
    preferLiteFirst: true
  });

  const parsed = parseJsonObjectFromText<{
    matches?: Array<{
      id?: unknown;
      missingHome?: unknown;
      missingAway?: unknown;
      lineupHome?: unknown;
      lineupAway?: unknown;
      highlight?: unknown;
    }>;
  }>(response.text || '');

  const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const sources: { title: string; uri: string }[] = [];
  const seen = new Set<string>();
  for (const ch of rawChunks) {
    const uri = ch?.web?.uri;
    if (uri && /^https?:\/\//i.test(uri) && !seen.has(uri)) {
      seen.add(uri);
      sources.push({ title: ch.web?.title || new URL(uri).hostname, uri });
    }
  }

  for (const row of parsed?.matches ?? []) {
    const id = typeof row.id === 'number' ? row.id : parseInt(String(row.id || ''), 10);
    if (!Number.isInteger(id)) continue;
    const lineupHome = typeof row.lineupHome === 'string' ? row.lineupHome.trim() : '';
    const lineupAway = typeof row.lineupAway === 'string' ? row.lineupAway.trim() : '';
    const missingHome = reconcileMissingWithLineup(
      typeof row.missingHome === 'string' ? row.missingHome.trim() : '',
      lineupHome
    );
    const missingAway = reconcileMissingWithLineup(
      typeof row.missingAway === 'string' ? row.missingAway.trim() : '',
      lineupAway
    );
    const highlight = typeof row.highlight === 'string' ? row.highlight.trim() : '';
    out.set(id, {
      missingHome,
      missingAway,
      lineupHome,
      lineupAway,
      highlight,
      sources: sources.slice(0, 4)
    });
  }

  return out;
}

async function collectMultiSourceIntel(
  matches: MatchInput[],
  options?: { preferGemini?: boolean }
): Promise<{
  items: MatchIntelResultItem[];
  provider: IntelProvider;
  warning?: string;
}> {
  const uniqueTeams = Array.from(
    new Set(matches.flatMap((m) => [m.home, m.away]).filter(Boolean))
  );

  const [espnEvents, sgBlocks, sgLineups] = await Promise.all([
    collectEspnEvents(matches),
    fetchSportsGamblerAll(),
    fetchSportsGamblerLineupsForMatches(matches)
  ]);

  const [espnRosterMap, espnSummaries, newsMap] = await Promise.all([
    fetchEspnTeamAppearances(uniqueTeams),
    fetchEspnSummariesForMatches(matches, espnEvents),
    fetchGoogleNewsBatch(matches)
  ]);

  const baseItems = matches.map((m) =>
    buildMatchIntelItem(
      m,
      espnSummaries.get(m.id) ?? {},
      sgBlocks,
      espnRosterMap,
      sgLineups.get(m.id),
      newsMap.get(m.id)
    )
  );

  const hasGeminiKey = Boolean((process.env.GEMINI_API_KEY || '').trim());
  if (!options?.preferGemini || !hasGeminiKey) {
    return { items: baseItems, provider: 'multi-source' };
  }

  try {
    // Query Gemini in a single consolidated request and skip regenerating lineups already found by ESPN/SportsGambler
    const knownLineupsById = new Map<number, { hasHome: boolean; hasAway: boolean }>(
      baseItems.map((it) => [
        it.id,
        {
          hasHome: it.lineupHome.trim().length > 15,
          hasAway: it.lineupAway.trim().length > 15
        }
      ])
    );
    const geminiMerged = await fetchGeminiSquadBatch(matches, knownLineupsById);

    if (geminiMerged.size === 0) {
      return {
        items: baseItems,
        provider: 'multi-source',
        warning: 'Gemini kadro yanıtı ayrıştırılamadığı için çapraz doğrulanmış çoklu kaynak kullanıldı.'
      };
    }

    const enriched = baseItems.map((base) => {
      const g = geminiMerged.get(base.id);
      if (!g) return base;

      // Confirmed ESPN starter roster stays highest priority for İlk 11; otherwise prefer existing or Gemini Muhtemel 11
      const finalLineupHome = base.lineupHome.startsWith('İlk 11')
        ? base.lineupHome
        : base.lineupHome || g.lineupHome;
      const finalLineupAway = base.lineupAway.startsWith('İlk 11')
        ? base.lineupAway
        : base.lineupAway || g.lineupAway;

      const finalMissingHome = reconcileMissingWithLineup(
        g.missingHome || base.missingHome,
        finalLineupHome
      );
      const finalMissingAway = reconcileMissingWithLineup(
        g.missingAway || base.missingAway,
        finalLineupAway
      );

      return {
        ...base,
        missingHome: finalMissingHome,
        missingAway: finalMissingAway,
        lineupHome: finalLineupHome,
        lineupAway: finalLineupAway,
        highlight: g.highlight || base.highlight,
        sources: g.sources.length > 0 ? g.sources : base.sources,
        provider: 'gemini-search' as IntelProvider
      };
    });

    return { items: enriched, provider: 'gemini-search' };
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
    const warning =
      msg.includes('429') || msg.includes('quota') || msg.includes('resource_exhausted')
        ? 'Gemini API kota sınırına takıldığı için kadrolar çapraz doğrulanmış çoklu kaynaktan getirildi.'
        : msg.includes('401') || msg.includes('403') || msg.includes('api key')
          ? 'Gemini API anahtarı geçersiz/yetkisiz olduğu için çapraz doğrulanmış çoklu kaynak kullanıldı.'
          : 'Gemini bağlantısı zaman aşımına uğradığı için çapraz doğrulanmış çoklu kaynak kullanıldı.';
    return { items: baseItems, provider: 'multi-source', warning };
  }
}

async function refreshFreeIntel(matches: MatchInput[]): Promise<void> {
  if (inFlightIntel || matches.length === 0) return inFlightIntel ?? undefined;
  const signature = buildFixtureSignature(matches);

  inFlightIntel = (async () => {
    try {
      // Background sync uses multi-source feeds so Gemini quota is preserved for explicit user actions
      const { items, provider } = await collectMultiSourceIntel(matches, { preferGemini: false });
      cacheState.intel = {
        version: INTEL_CACHE_VERSION,
        signature,
        items,
        updatedAtISO: new Date().toISOString(),
        fetchedAt: Date.now(),
        provider
      };
      saveCacheToDisk();
    } finally {
      inFlightIntel = null;
    }
  })();

  return inFlightIntel;
}

async function runMultiSourceBulletinScan(
  matches: MatchInput[],
  force = false
): Promise<{ updatedCount: number; message: string; provider: IntelProvider }> {
  const sig = buildFixtureSignature(matches);
  const cachedFresh =
    !force &&
    cacheState.intel.version === INTEL_CACHE_VERSION &&
    cacheState.intel.signature === sig &&
    cacheState.intel.provider === 'gemini-search' &&
    cacheState.intel.items.length === 15 &&
    Date.now() - cacheState.intel.fetchedAt < GEMINI_SQUAD_TTL_MS;

  if (cachedFresh) {
    const updatedCount = cacheState.intel.items.filter(
      (it) => it.missingHome || it.missingAway || it.lineupHome || it.lineupAway
    ).length;
    return {
      updatedCount,
      message: `${updatedCount}/15 maç önbellekteki güncel Gemini kadro taramasından yüklendi (0 kota kullanıldı).`,
      provider: 'gemini-search'
    };
  }

  if (inFlightManualScan) return inFlightManualScan;

  inFlightManualScan = (async () => {
    const { items, provider, warning } = await collectMultiSourceIntel(matches, {
      preferGemini: true
    });
    const updatedCount = items.filter(
      (it) => it.missingHome || it.missingAway || it.lineupHome || it.lineupAway
    ).length;

    cacheState.intel = {
      version: INTEL_CACHE_VERSION,
      signature: sig,
      items,
      updatedAtISO: new Date().toISOString(),
      fetchedAt: Date.now(),
      provider
    };
    saveCacheToDisk();

    const message =
      provider === 'gemini-search'
        ? `${updatedCount}/15 maç Gemini Lite + çapraz kadro doğrulaması ile güncellendi.`
        : warning || `${updatedCount}/15 maç çapraz doğrulanmış çoklu kaynaktan güncellendi.`;

    return {
      updatedCount,
      message,
      provider
    };
  })().finally(() => {
    inFlightManualScan = null;
  });

  return inFlightManualScan;
}

async function fetchBulletinFromUpstream(): Promise<Record<string, unknown> | null> {
  if (inFlightBulletin) return inFlightBulletin;
  inFlightBulletin = (async () => {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      const response = await fetch(UPSTREAM_STATE_URL, {
        signal: controller.signal,
        headers: { Accept: 'application/json' }
      });
      clearTimeout(timeout);
      if (!response.ok) return cacheState.bulletin.data;
      const data = (await response.json()) as Record<string, unknown>;
      cacheState.bulletin = { data, fetchedAt: Date.now() };
      saveCacheToDisk();
      return data;
    } catch {
      return cacheState.bulletin.data;
    } finally {
      inFlightBulletin = null;
    }
  })();
  return inFlightBulletin;
}

const LIVE_ESPN_LEAGUES = [
  'uefa.champions',
  'uefa.europa',
  'uefa.europa.conf',
  'tur.1',
  'tur.2',
  'eng.1',
  'eng.2',
  'esp.1',
  'esp.2',
  'ita.1',
  'ita.2',
  'ger.1',
  'ger.2',
  'fra.1',
  'ned.1',
  'por.1',
  'bel.1',
  'gre.1',
  'aut.1',
  'nor.1',
  'den.1',
  'swe.1',
  'sui.1',
  'sco.1'
];

interface ParsedEspnLiveEvent {
  league: string;
  homeName: string;
  awayName: string;
  homeScore: number;
  awayScore: number;
  state: MatchLiveState;
  statusLabel: string;
  kickoffISO?: string;
}

function buildLiveQueryDates(matches: MatchInput[]): string[] {
  const dateSet = new Set<string>();
  const now = new Date();
  const year = now.getUTCFullYear();
  for (let offset = -1; offset <= 3; offset++) {
    const d = new Date(now.getTime() + offset * 86400000);
    dateSet.add(d.toISOString().slice(0, 10).replace(/-/g, ''));
  }
  for (const m of matches) {
    const dt = (m.date || '').match(/^(\d{2})\.(\d{2})/);
    if (dt) {
      dateSet.add(`${year}${dt[2]}${dt[1]}`);
    }
  }
  return Array.from(dateSet).slice(0, 5);
}

async function fetchEspnLiveScoreboard(
  leagues: string[],
  dates: string[]
): Promise<ParsedEspnLiveEvent[]> {
  const events: ParsedEspnLiveEvent[] = [];
  const seenKey = new Set<string>();
  const tasks: Promise<void>[] = [];

  for (const lg of leagues) {
    // Scoreboard without ?dates returns current/upcoming slate; include explicit dates for matchweek coverage
    const queryList = ['', ...dates.slice(0, 3)];
    for (const dt of queryList) {
      const qs = dt ? `?dates=${dt}` : '';
      tasks.push(
        (async () => {
          try {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 5500);
            const r = await fetch(
              `https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard${qs}`,
              { signal: controller.signal }
            );
            clearTimeout(timeout);
            if (!r.ok) return;
            const d = (await r.json()) as {
              events?: Array<{
                id?: string;
                date?: string;
                status?: {
                  displayClock?: string;
                  type?: {
                    state?: string;
                    completed?: boolean;
                    shortDetail?: string;
                  };
                };
                competitions?: Array<{
                  competitors?: Array<{
                    homeAway?: string;
                    score?: string;
                    team?: { displayName?: string };
                  }>;
                }>;
              }>;
            };

            for (const ev of d.events ?? []) {
              const comp = ev.competitions?.[0];
              const homeC = comp?.competitors?.find((c) => c.homeAway === 'home');
              const awayC = comp?.competitors?.find((c) => c.homeAway === 'away');
              const homeName = homeC?.team?.displayName?.trim() || '';
              const awayName = awayC?.team?.displayName?.trim() || '';
              if (!homeName || !awayName) continue;

              const rawState = (ev.status?.type?.state || 'pre').toLowerCase();
              const completed = Boolean(ev.status?.type?.completed);
              const state: MatchLiveState =
                rawState === 'post' || completed
                  ? 'post'
                  : rawState === 'in'
                    ? 'in'
                    : 'pre';

              const key = `${lg}:${ev.id || `${homeName}-${awayName}`}`;
              if (seenKey.has(key)) continue;
              seenKey.add(key);

              const hScore = parseInt(homeC?.score ?? '0', 10);
              const aScore = parseInt(awayC?.score ?? '0', 10);
              const detail = (ev.status?.type?.shortDetail || ev.status?.displayClock || '').trim();
              let statusLabel = '';
              if (state === 'post') {
                statusLabel = 'MS';
              } else if (state === 'in') {
                if (/^ht$/i.test(detail)) statusLabel = 'İY';
                else statusLabel = ev.status?.displayClock?.trim() || detail || 'CANLI';
              }

              events.push({
                league: lg,
                homeName,
                awayName,
                homeScore: Number.isFinite(hScore) ? hScore : 0,
                awayScore: Number.isFinite(aScore) ? aScore : 0,
                state,
                statusLabel,
                kickoffISO: ev.date
              });
            }
          } catch {
            // ignore individual league scoreboard error
          }
        })()
      );
    }
  }

  await Promise.all(tasks);
  return events;
}

async function fetchLiveScoresForMatches(matches: MatchInput[]): Promise<{
  items: LiveScoreItem[];
  hasLive: boolean;
  updatedAtISO: string;
}> {
  const sig = buildFixtureSignature(matches);
  const now = Date.now();
  const ttl = liveScoreCache.hasLive ? LIVE_ACTIVE_TTL_MS : LIVE_IDLE_TTL_MS;

  if (
    liveScoreCache.signature === sig &&
    liveScoreCache.items.length > 0 &&
    now - liveScoreCache.fetchedAt < ttl
  ) {
    return {
      items: liveScoreCache.items,
      hasLive: liveScoreCache.hasLive,
      updatedAtISO: liveScoreCache.updatedAtISO
    };
  }

  if (inFlightLiveScores) return inFlightLiveScores;

  inFlightLiveScores = (async () => {
    try {
      const dates = buildLiveQueryDates(matches);
      const hintFresh =
        cachedLeagueHint &&
        cachedLeagueHint.signature === sig &&
        Date.now() - cachedLeagueHint.discoveredAt < 30 * 60 * 1000 &&
        cachedLeagueHint.leagues.length > 0;

      const targetLeagues = hintFresh ? cachedLeagueHint!.leagues : LIVE_ESPN_LEAGUES;
      const events = await fetchEspnLiveScoreboard(targetLeagues, dates);

      const matchedLeagues = new Set<string>();
      const upstreamMatches = Array.isArray(cacheState.bulletin.data?.matches)
        ? (cacheState.bulletin.data!.matches as Array<{
            id?: number;
            home?: string;
            away?: string;
            live_score?: string;
            live_result?: PickRes | null;
          }>)
        : [];

      const items: LiveScoreItem[] = matches.map((m) => {
        let bestEv: ParsedEspnLiveEvent | null = null;
        let bestScore = 0;
        let swapped = false;

        for (const ev of events) {
          const sDirect = teamMatchScore(m.home, ev.homeName) + teamMatchScore(m.away, ev.awayName);
          const sSwap = teamMatchScore(m.home, ev.awayName) + teamMatchScore(m.away, ev.homeName);
          if (sDirect >= 130 && sDirect > bestScore) {
            bestScore = sDirect;
            bestEv = ev;
            swapped = false;
          } else if (sSwap >= 130 && sSwap > bestScore) {
            bestScore = sSwap;
            bestEv = ev;
            swapped = true;
          }
        }

        if (bestEv) {
          matchedLeagues.add(bestEv.league);
          const hGoals = swapped ? bestEv.awayScore : bestEv.homeScore;
          const aGoals = swapped ? bestEv.homeScore : bestEv.awayScore;
          if (bestEv.state === 'in' || bestEv.state === 'post') {
            const result: PickRes = hGoals > aGoals ? '1' : hGoals < aGoals ? '2' : 'X';
            return {
              id: m.id,
              score: `${hGoals}-${aGoals}`,
              result,
              state: bestEv.state,
              statusLabel: bestEv.statusLabel,
              kickoffISO: bestEv.kickoffISO
            };
          }
          return {
            id: m.id,
            score: '',
            result: null,
            state: 'pre',
            statusLabel: '',
            kickoffISO: bestEv.kickoffISO
          };
        }

        // Secondary fallback: upstream bulletin live_score / live_result if team names match
        const up = upstreamMatches.find(
          (u) =>
            u.id === m.id &&
            u.home &&
            u.away &&
            teamMatchScore(m.home, u.home) >= 80 &&
            teamMatchScore(m.away, u.away) >= 80
        );
        if (up && (up.live_result || up.live_score)) {
          let res: PickRes | null = up.live_result ?? null;
          if (!res && up.live_score) {
            const scMatch = up.live_score.match(/(\d+)\s*[-:]\s*(\d+)/);
            if (scMatch) {
              const hg = parseInt(scMatch[1], 10);
              const ag = parseInt(scMatch[2], 10);
              res = hg > ag ? '1' : hg < ag ? '2' : 'X';
            }
          }
          return {
            id: m.id,
            score: up.live_score || '',
            result: res,
            state: res ? 'post' : 'pre',
            statusLabel: res ? 'MS' : ''
          };
        }

        return {
          id: m.id,
          score: '',
          result: null,
          state: 'pre',
          statusLabel: ''
        };
      });

      if (!hintFresh && matchedLeagues.size > 0) {
        cachedLeagueHint = {
          signature: sig,
          leagues: Array.from(matchedLeagues),
          dates,
          discoveredAt: Date.now()
        };
      }

      const hasLive = items.some((it) => it.state === 'in');
      const updatedAtISO = new Date().toISOString();

      liveScoreCache = {
        signature: sig,
        items,
        hasLive,
        fetchedAt: Date.now(),
        updatedAtISO
      };

      return { items, hasLive, updatedAtISO };
    } finally {
      inFlightLiveScores = null;
    }
  })();

  return inFlightLiveScores;
}

async function runScheduledSync(waitForIntel = false) {
  const now = Date.now();
  const bulletinStale =
    !cacheState.bulletin.data || now - cacheState.bulletin.fetchedAt > BULLETIN_TTL_MS;
  const bulletinData = bulletinStale
    ? await fetchBulletinFromUpstream()
    : cacheState.bulletin.data;

  const rawMatches =
    bulletinData && Array.isArray(bulletinData.matches)
      ? (bulletinData.matches as MatchInput[])
      : [];

  if (rawMatches.length === 15) {
    const sig = buildFixtureSignature(rawMatches);
    const intelExpired =
      cacheState.intel.version !== INTEL_CACHE_VERSION ||
      cacheState.intel.signature !== sig ||
      cacheState.intel.items.length === 0 ||
      now - cacheState.intel.fetchedAt > INTEL_TTL_MS;

    if (intelExpired) {
      const p = refreshFreeIntel(rawMatches);
      if (waitForIntel) {
        await p;
      }
    }
  }
}

async function startServer() {
  loadCacheFromDisk();

  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/auto-data', async (_req, res) => {
    try {
      await runScheduledSync(false);
      res.json({
        bulletin: cacheState.bulletin.data,
        bulletinFetchedAt: cacheState.bulletin.fetchedAt
          ? new Date(cacheState.bulletin.fetchedAt).toISOString()
          : null,
        intel: {
          items: cacheState.intel.items,
          updatedAtISO: cacheState.intel.updatedAtISO || null,
          nextRefreshISO: cacheState.intel.fetchedAt
            ? new Date(cacheState.intel.fetchedAt + INTEL_TTL_MS).toISOString()
            : null,
          pending: Boolean(inFlightIntel),
          provider: cacheState.intel.provider || 'multi-source'
        }
      });
    } catch {
      res.status(502).json({ error: 'Otomatik veri servisine şu an ulaşılamıyor.' });
    }
  });

  const handleBulletinScan = async (req: express.Request, res: express.Response) => {
    try {
      const bodyMatches: MatchInput[] = Array.isArray((req.body as { matches?: unknown })?.matches)
        ? (req.body as { matches: unknown[] }).matches
            .map((raw): MatchInput | null => {
              const r = raw as Partial<MatchInput>;
              const id = typeof r?.id === 'number' && Number.isInteger(r.id) ? r.id : 0;
              const home = typeof r?.home === 'string' ? r.home.trim().slice(0, 80) : '';
              const away = typeof r?.away === 'string' ? r.away.trim().slice(0, 80) : '';
              const date = typeof r?.date === 'string' ? r.date.trim().slice(0, 32) : '';
              const league = r?.league === 'TR' || r?.league === 'EU' ? r.league : 'EU';
              return id >= 1 && id <= 15 && home && away ? { id, home, away, date, league } : null;
            })
            .filter((x): x is MatchInput => x !== null)
        : [];

      const cachedMatches =
        cacheState.bulletin.data && Array.isArray(cacheState.bulletin.data.matches)
          ? (cacheState.bulletin.data.matches as MatchInput[])
          : [];

      const targetMatches = bodyMatches.length === 15 ? bodyMatches : cachedMatches;
      if (targetMatches.length === 0) {
        res.status(400).json({ error: 'Taranacak bülten maçları bulunamadı.' });
        return;
      }

      const forceScan = Boolean((req.body as { force?: unknown })?.force);
      const result = await runMultiSourceBulletinScan(targetMatches, forceScan);
      res.json({
        updatedCount: result.updatedCount,
        message: result.message,
        items: cacheState.intel.items,
        updatedAtISO: cacheState.intel.updatedAtISO || new Date().toISOString(),
        provider: cacheState.intel.provider || 'multi-source'
      });
    } catch {
      res.status(502).json({ error: 'Sakatlık ve kadro taraması tamamlanamadı.' });
    }
  };

  app.post('/api/intel/scan-injuries', handleBulletinScan);
  app.post('/api/intel/sync-api-football', handleBulletinScan);

  app.post('/api/intel/refresh-match', async (req, res) => {
    try {
      const body = req.body as (Partial<MatchInput> & { forceGemini?: unknown }) | null;
      const id = typeof body?.id === 'number' && Number.isInteger(body.id) ? body.id : 0;
      const home = typeof body?.home === 'string' ? body.home.trim().slice(0, 80) : '';
      const away = typeof body?.away === 'string' ? body.away.trim().slice(0, 80) : '';
      const date = typeof body?.date === 'string' ? body.date.trim().slice(0, 32) : '';
      const league = body?.league === 'TR' || body?.league === 'EU' ? body.league : 'EU';

      if (id < 1 || id > 15 || !home || !away) {
        res.status(400).json({ error: 'Geçersiz maç bilgisi.' });
        return;
      }

      const match: MatchInput = { id, home, away, date, league };
      // Single-match refresh uses free multi-source feeds by default (0 Gemini quota) unless explicitly requested
      const { items, warning } = await collectMultiSourceIntel([match], {
        preferGemini: body?.forceGemini === true
      });
      const item = items[0];
      const updatedAtISO = new Date().toISOString();

      if (Array.isArray(cacheState.intel.items)) {
        const idx = cacheState.intel.items.findIndex((x) => x.id === id);
        if (idx >= 0) cacheState.intel.items[idx] = item;
        else cacheState.intel.items.push(item);
        saveCacheToDisk();
      }

      res.json({
        item,
        updatedAtISO,
        warning
      });
    } catch {
      res.status(502).json({ error: 'Maç sakatlık verisi yenilenemedi.' });
    }
  });

  app.get('/api/live-state', async (_req, res) => {
    const now = Date.now();
    const data =
      !cacheState.bulletin.data || now - cacheState.bulletin.fetchedAt > BULLETIN_TTL_MS
        ? await fetchBulletinFromUpstream()
        : cacheState.bulletin.data;
    if (!data) {
      res.status(502).json({ error: 'Upstream state unavailable' });
      return;
    }
    res.json(data);
  });

  const handleLiveScores = async (req: express.Request, res: express.Response) => {
    try {
      const rawBody = req.body as { matches?: unknown } | undefined;
      const bodyMatches: MatchInput[] = Array.isArray(rawBody?.matches)
        ? rawBody.matches
            .map((raw): MatchInput | null => {
              const r = raw as Partial<MatchInput>;
              const id = typeof r?.id === 'number' && Number.isInteger(r.id) ? r.id : 0;
              const home = typeof r?.home === 'string' ? r.home.trim().slice(0, 80) : '';
              const away = typeof r?.away === 'string' ? r.away.trim().slice(0, 80) : '';
              const date = typeof r?.date === 'string' ? r.date.trim().slice(0, 32) : '';
              const league = r?.league === 'TR' || r?.league === 'EU' ? r.league : 'EU';
              return id >= 1 && id <= 15 && home && away ? { id, home, away, date, league } : null;
            })
            .filter((x): x is MatchInput => x !== null)
        : [];

      const cachedMatches =
        cacheState.bulletin.data && Array.isArray(cacheState.bulletin.data.matches)
          ? (cacheState.bulletin.data.matches as MatchInput[])
          : [];

      const targetMatches = bodyMatches.length === 15 ? bodyMatches : cachedMatches;
      if (targetMatches.length === 0) {
        res.json({ items: [], hasLive: false, updatedAtISO: new Date().toISOString() });
        return;
      }

      const result = await fetchLiveScoresForMatches(targetMatches);
      res.json(result);
    } catch {
      res.status(502).json({ error: 'Canlı skorlar şu an alınamıyor.' });
    }
  };

  app.get('/api/live-scores', handleLiveScores);
  app.post('/api/live-scores', handleLiveScores);

  app.get('/api/team-logo', async (req, res) => {
    try {
      const rawName = typeof req.query.name === 'string' ? req.query.name.trim() : '';
      if (!rawName) {
        res.status(400).json({ error: 'Takım adı gerekli.' });
        return;
      }

      const normKey = rawName
        .toLowerCase()
        .replace(/ğ/g, 'g')
        .replace(/ü/g, 'u')
        .replace(/ş/g, 's')
        .replace(/ı/g, 'i')
        .replace(/ö/g, 'o')
        .replace(/ç/g, 'c')
        .replace(/\b(lizbon)\b/g, 'cp')
        .replace(/\b1907\b/g, '')
        .replace(/\s+/g, ' ')
        .trim();

      if (teamLogoMemoryCache.has(normKey)) {
        res.json({ logoUrl: teamLogoMemoryCache.get(normKey) ?? null });
        return;
      }

      const searchUrl = `https://site.api.espn.com/apis/common/v3/search?query=${encodeURIComponent(
        normKey
      )}&limit=3&type=team&sport=soccer`;
      const espnRes = await fetch(searchUrl, {
        headers: { 'User-Agent': 'SporTotoAnaliz/1.0' }
      });

      let logoUrl: string | null = null;
      if (espnRes.ok) {
        const payload = (await espnRes.json()) as {
          items?: Array<{ id?: string; logos?: Array<{ href?: string }> }>;
        };
        const first = payload?.items?.[0];
        if (first?.id) {
          logoUrl =
            first.logos?.[0]?.href ||
            `https://a.espncdn.com/i/teamlogos/soccer/500/${first.id}.png`;
        }
      }

      teamLogoMemoryCache.set(normKey, logoUrl);
      res.json({ logoUrl });
    } catch {
      res.json({ logoUrl: null });
    }
  });

  app.post('/api/gemini/coupon', async (req, res) => {
    let modelName = 'gemini-4-hydrogen';
    try {
      const apiKey = (process.env.GEMINI_API_KEY || '').trim();
      if (!apiKey) {
        res.status(400).json({
          error:
            'GEMINI_API_KEY sunucu ortamında tanımlı değil. Lütfen AI Studio içindeki Settings > Secrets bölümünden GEMINI_API_KEY anahtarını kaydedin.'
        });
        return;
      }

      const body = (req.body || {}) as {
        minTL?: unknown;
        maxTL?: unknown;
        unitPrice?: unknown;
        strategy?: unknown;
        clientDate?: unknown;
        lockedPicks?: unknown;
        filterSummary?: unknown;
        currentMatches?: unknown;
        targetDoubles?: unknown;
        targetTriples?: unknown;
        forceRefresh?: unknown;
      };

      const forceRefresh = body.forceRefresh === true;
      const targetDoubles =
        typeof body.targetDoubles === 'number' &&
        Number.isInteger(body.targetDoubles) &&
        body.targetDoubles >= 0 &&
        body.targetDoubles <= 15
          ? body.targetDoubles
          : null;
      const targetTriples =
        typeof body.targetTriples === 'number' &&
        Number.isInteger(body.targetTriples) &&
        body.targetTriples >= 0 &&
        body.targetTriples <= 15
          ? body.targetTriples
          : null;
      const hasExactStructure =
        targetDoubles !== null &&
        targetTriples !== null &&
        targetDoubles + targetTriples <= 15;
      const targetBankos = hasExactStructure ? 15 - targetDoubles! - targetTriples! : null;

      const unitPrice = 10;
      const rawMin = typeof body.minTL === 'number' && Number.isFinite(body.minTL) ? body.minTL : 300;
      const rawMax = typeof body.maxTL === 'number' && Number.isFinite(body.maxTL) ? body.maxTL : 400;
      const minTL = Math.max(10, Math.min(100000, Math.round(rawMin / 10) * 10));
      const maxTL = Math.max(minTL, Math.min(100000, Math.round(rawMax / 10) * 10));
      const minCols = Math.max(1, Math.floor(minTL / unitPrice));
      const maxCols = Math.max(minCols, Math.floor(maxTL / unitPrice));
      const targetCols = Math.round((minCols + maxCols) / 2);

      const strategy: 'balanced' | 'safe' | 'contrarian' =
        body.strategy === 'safe' || body.strategy === 'contrarian' ? body.strategy : 'balanced';

      const strategyLabels = {
        balanced: 'İdeal Dengeli',
        safe: 'Banko Ağırlıklı',
        contrarian: 'Sürpriz / Yüksek İkramiye'
      };

      const todayStr =
        typeof body.clientDate === 'string' && body.clientDate.trim().length > 0
          ? body.clientDate.trim().slice(0, 32)
          : new Date().toLocaleDateString('tr-TR');

      const normalizePickToken = (p: unknown): PickRes | null => {
        if (p === '1' || p === '2') return p;
        if (p === 'X' || p === 'x' || p === '0' || p === 0) return 'X';
        return null;
      };

      const sanitizedLocks: Record<number, PickRes[]> = {};
      if (body.lockedPicks && typeof body.lockedPicks === 'object') {
        for (const [k, val] of Object.entries(body.lockedPicks as Record<string, unknown>)) {
          const id = parseInt(k, 10);
          if (!Number.isInteger(id) || id < 1 || id > 15 || !Array.isArray(val)) continue;
          const clean = Array.from(
            new Set(val.map(normalizePickToken).filter((x): x is PickRes => x !== null))
          );
          if (clean.length > 0) {
            sanitizedLocks[id] = ['1', 'X', '2'].filter((o) =>
              clean.includes(o as PickRes)
            ) as PickRes[];
          }
        }
      }

      // Helper to apply locks, strategy, and budget structure without spending any Gemini quota
      const buildCustomizedMatches = (sourceMatches: CachedGeminiMatchItem[]) => {
        const cloned: CachedGeminiMatchItem[] = sourceMatches.map((mItem) => ({
          ...mItem,
          pct: { ...mItem.pct },
          picks: [...mItem.picks],
          analysis: [...mItem.analysis]
        }));

        const orderByStrategy = (mItem: CachedGeminiMatchItem): PickRes[] => {
          const scores: Record<PickRes, number> = {
            '1': mItem.pct['1'],
            X: mItem.pct.X,
            '2': mItem.pct['2']
          };
          if (strategy === 'contrarian') {
            scores.X += 14;
            const minSide: PickRes = mItem.pct['1'] <= mItem.pct['2'] ? '1' : '2';
            scores[minSide] += 10;
          } else if (strategy === 'safe') {
            const top: PickRes =
              mItem.pct['1'] >= mItem.pct.X && mItem.pct['1'] >= mItem.pct['2']
                ? '1'
                : mItem.pct['2'] >= mItem.pct.X
                  ? '2'
                  : 'X';
            scores[top] += 12;
          }
          return (['1', 'X', '2'] as PickRes[]).sort((a, b) => scores[b] - scores[a]);
        };

        const uncertaintyScore = (mItem: CachedGeminiMatchItem): number => {
          const s = (['1', 'X', '2'] as PickRes[]).sort((a, b) => mItem.pct[b] - mItem.pct[a]);
          const base = 100 - (mItem.pct[s[0]] - mItem.pct[s[1]]);
          if (strategy === 'contrarian') return base + (mItem.pct.X >= 25 ? 8 : 0);
          return base;
        };

        const setLen = (mItem: CachedGeminiMatchItem, len: 1 | 2 | 3) => {
          const s = orderByStrategy(mItem);
          const chosen = s.slice(0, len);
          mItem.picks = (['1', 'X', '2'] as PickRes[]).filter((o) => chosen.includes(o));
          mItem.status = len === 1 ? 'Banko' : len === 2 ? 'Çifte' : 'Kapalı';
        };

        for (const mItem of cloned) {
          if (sanitizedLocks[mItem.id]) {
            mItem.picks = [...sanitizedLocks[mItem.id]];
            mItem.status =
              mItem.picks.length === 1 ? 'Banko' : mItem.picks.length === 2 ? 'Çifte' : 'Kapalı';
          }
        }

        let desiredDoubles = targetDoubles;
        let desiredTriples = targetTriples;

        if (!hasExactStructure) {
          // Pick optimal (c, k) inside [minCols, maxCols] with 2^c * 3^k <= maxCols
          let bestC = 5;
          let bestK = 0;
          let bestCols = 32;
          let bestDist = Infinity;
          for (let k = 0; k <= 3; k++) {
            for (let c = 0; c <= 10; c++) {
              const cols = Math.pow(2, c) * Math.pow(3, k);
              if (cols >= minCols && cols <= maxCols) {
                const dist = Math.abs(cols - targetCols);
                if (dist < bestDist || (dist === bestDist && k < bestK)) {
                  bestDist = dist;
                  bestC = c;
                  bestK = k;
                  bestCols = cols;
                }
              }
            }
          }
          if (bestDist === Infinity) {
            bestCols = 1;
            bestC = 0;
            bestK = 0;
            for (let c = 1; c <= 8; c++) {
              const cols = Math.pow(2, c);
              if (cols <= maxCols && cols > bestCols) {
                bestCols = cols;
                bestC = c;
              }
            }
          }
          desiredDoubles = bestC;
          desiredTriples = bestK;
        }

        const unlocked = cloned.filter((mItem) => !sanitizedLocks[mItem.id]);
        const lockedDoubles = cloned.filter(
          (mItem) => sanitizedLocks[mItem.id] && mItem.picks.length === 2
        ).length;
        const lockedTriples = cloned.filter(
          (mItem) => sanitizedLocks[mItem.id] && mItem.picks.length === 3
        ).length;

        const needTriples = Math.min(
          unlocked.length,
          Math.max(0, (desiredTriples ?? 0) - lockedTriples)
        );
        const needDoubles = Math.min(
          Math.max(0, unlocked.length - needTriples),
          Math.max(0, (desiredDoubles ?? 0) - lockedDoubles)
        );

        const rankedUnlocked = [...unlocked].sort(
          (a, b) => uncertaintyScore(b) - uncertaintyScore(a)
        );
        rankedUnlocked.forEach((mItem, i) => {
          if (i < needTriples) setLen(mItem, 3);
          else if (i < needTriples + needDoubles) setLen(mItem, 2);
          else setLen(mItem, 1);
        });

        return cloned;
      };

      const cachedWeek = cacheState.geminiWeek;
      const isCachedFresh =
        !forceRefresh &&
        cachedWeek &&
        cachedWeek.searchDateLabel === todayStr &&
        cachedWeek.matches.length === 15 &&
        Date.now() - cachedWeek.fetchedAt < GEMINI_COUPON_TTL_MS;

      if (isCachedFresh && cachedWeek) {
        const customized = buildCustomizedMatches(cachedWeek.matches);
        res.json({
          weekTitle: cachedWeek.weekTitle,
          strategySummary: `${strategyLabels[strategy]} · ${minTL}–${maxTL} TL (Önbellekten 0 kota ile uyarlandı)`,
          searchDateLabel: cachedWeek.searchDateLabel,
          generatedAtISO: new Date().toISOString(),
          modelUsed: cachedWeek.modelUsed,
          fromCache: true,
          cachedAtISO: cachedWeek.generatedAtISO,
          matches: customized,
          groundingSources: cachedWeek.groundingSources
        });
        return;
      }

      if (Date.now() < geminiQuotaCooldownUntil) {
        if (cachedWeek && cachedWeek.matches.length === 15) {
          const customized = buildCustomizedMatches(cachedWeek.matches);
          res.json({
            weekTitle: cachedWeek.weekTitle,
            strategySummary: `${strategyLabels[strategy]} · ${minTL}–${maxTL} TL (Kota koruması nedeniyle son önbellekten hazırlandı)`,
            searchDateLabel: cachedWeek.searchDateLabel,
            generatedAtISO: new Date().toISOString(),
            modelUsed: cachedWeek.modelUsed,
            fromCache: true,
            cachedAtISO: cachedWeek.generatedAtISO,
            matches: customized,
            groundingSources: cachedWeek.groundingSources
          });
          return;
        }
        res.status(429).json({
          error: 'Gemini kota koruma süresi aktif (yaklaşık 90 sn). Lütfen kısa süre sonra tekrar deneyin.'
        });
        return;
      }

      const fetchAndCacheGeminiWeek = async (): Promise<CachedGeminiWeek> => {
        const lockLines = Object.entries(sanitizedLocks).map(([id, picks]) => {
          const display = picks.map((p) => (p === 'X' ? '0 (X)' : p)).join('-');
          return `Maç ${id}: [${display}]`;
        });

        const fsObj =
          body.filterSummary && typeof body.filterSummary === 'object'
            ? (body.filterSummary as Record<string, unknown>)
            : {};
        const filterTextLines: string[] = [];
        if (typeof fsObj.systemMode === 'string') {
          filterTextLines.push(`Sistem: ${fsObj.systemMode}`);
        }
        if (typeof fsObj.totalSurpMin === 'number' && typeof fsObj.totalSurpMax === 'number') {
          filterTextLines.push(`Sürpriz:${fsObj.totalSurpMin}-${fsObj.totalSurpMax}`);
        }
        if (typeof fsObj.drawMin === 'number' && typeof fsObj.drawMax === 'number') {
          filterTextLines.push(`Beraberlik:${fsObj.drawMin}-${fsObj.drawMax}`);
        }

        // Compact seed from free bulletin cache so Google Search verifies fast with minimal queries
        const bulletinSeed = Array.isArray(cacheState.bulletin.data?.matches)
          ? (cacheState.bulletin.data!.matches as Array<{
              id?: number;
              home?: string;
              away?: string;
              league?: string;
              date?: string;
              pct?: { '1'?: number; X?: number; '2'?: number };
            }>)
          : [];
        const compactSeedLines =
          bulletinSeed.length === 15
            ? bulletinSeed
                .map(
                  (m, i) =>
                    `${m.id || i + 1}. ${m.home}-${m.away} (${m.league || 'EU'}, ${m.date || '-'}) %${m.pct?.['1'] ?? 40}/${m.pct?.X ?? 28}/${m.pct?.['2'] ?? 32}`
                )
                .join('\n')
            : '';

        const structureRuleLine = hasExactStructure
          ? `Dağılım: Tam ${targetDoubles} Çifte, ${targetTriples} Kapalı, ${targetBankos} Banko.`
          : `Bütçe: ${minTL}-${maxTL} TL (${minCols}-${maxCols} kolon, hedef ~${targetCols}).`;

        const systemInstruction = [
          `Sen Spor Toto veri analistisin. Bugünün tarihi: ${todayStr}.`,
          '1. Google Arama ile bugünden sonraki en yakın haftanın güncel 15 maçlık Türkiye Spor Toto bültenini ve oynanma yüzdelerini doğrula; daha yeni hafta yoksa referans bülteni kontrol edip güncelle.',
          `2. ${structureRuleLine} Strateji: ${strategyLabels[strategy]}.`,
          '3. Picks formatı: ["1"], ["X"], ["2"], ["1","X"], ["1","2"], ["X","2"], ["1","X","2"]. pct toplamı 100 olsun.',
          '4. SADECE geçerli JSON ver. Her maçta "reason" en fazla 12 kelime, "analysis" ise 2 kısa madde (madde başı max 16 kelime) olsun. Gazete başlığı veya "halkoylamasında %X oy aldı" yazma.',
          'Şema: {"weekTitle":"...","strategySummary":"...","matches":[{"id":1,"home":"...","away":"...","league":"TR"|"EU","date":"GG.AA SS:DD","pct":{"1":55,"X":25,"2":20},"picks":["1"],"reason":"...","analysis":["...","..."]}]}'
        ].join('\n');

        const promptParts = [
          `Bugünün tarihi: ${todayStr}. Asla eski haftaları getirme, Google Arama ile sadece bu tarihten sonraki en yakın haftanın güncel Türkiye Spor Toto 15 maçlık bültenini ve güncel oynanma yüzdelerini bul.`,
          compactSeedLines
            ? `Referans bülten (daha yeni hafta varsa yenisini getir, aynıysa tarih/yüzdeleri doğrula):\n${compactSeedLines}`
            : '',
          `Bütçe: ${minTL}–${maxTL} TL (${minCols}–${maxCols} kolon). ${
            hasExactStructure
              ? `Sistem: ${targetDoubles} Çifte + ${targetTriples} Kapalı + ${targetBankos} Banko.`
              : ''
          } Strateji: ${strategyLabels[strategy]}.`,
          filterTextLines.length > 0 ? `Filtreler: ${filterTextLines.join(', ')}` : '',
          lockLines.length > 0 ? `Kilitler: ${lockLines.join(', ')}` : '',
          'Yalnızca 15 maçlık JSON döndür.'
        ].filter(Boolean);

        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
        });

        const candidateModels = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];
        let chosenModel = candidateModels[0];
        let response: Awaited<ReturnType<typeof ai.models.generateContent>> | null = null;
        let lastErr: unknown = null;
        let allQuotaErrors = true;

        for (const candidate of candidateModels) {
          try {
            chosenModel = candidate;
            response = await ai.models.generateContent({
              model: candidate,
              contents: promptParts.join('\n'),
              config: {
                systemInstruction,
                tools: [{ googleSearch: {} }],
                ...(candidate === 'gemini-4-hydrogen'
                  ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                  : {})
              }
            });
            break;
          } catch (err) {
            lastErr = err;
            const m = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
            const isQuota =
              m.includes('429') || m.includes('quota') || m.includes('resource_exhausted');
            if (!isQuota) allQuotaErrors = false;
            if (
              isQuota ||
              m.includes('404') ||
              m.includes('not found') ||
              m.includes('no longer available')
            ) {
              continue;
            }
            throw err;
          }
        }

        if (!response) {
          if (allQuotaErrors) {
            geminiQuotaCooldownUntil = Date.now() + 90_000;
          }
          throw lastErr ?? new Error('Uygun Gemini modeli bulunamadı.');
        }

        const rawText = (response.text || '').trim();
        if (!rawText) {
          throw new Error('EMPTY_RESPONSE');
        }

        const fenced = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i);
        const stripped = (fenced ? fenced[1] : rawText).trim();
        const firstBrace = stripped.indexOf('{');
        const lastBrace = stripped.lastIndexOf('}');
        const jsonText =
          firstBrace >= 0 && lastBrace > firstBrace ? stripped.slice(firstBrace, lastBrace + 1) : null;
        if (!jsonText) {
          throw new Error('INVALID_JSON');
        }

        const parsed = JSON.parse(jsonText) as {
          weekTitle?: string;
          strategySummary?: string;
          matches?: Array<{
            id?: unknown;
            home?: unknown;
            away?: unknown;
            league?: unknown;
            date?: unknown;
            pct?: Record<string, unknown>;
            picks?: unknown;
            reason?: unknown;
            analysis?: unknown;
          }>;
        };

        if (!Array.isArray(parsed.matches) || parsed.matches.length < 15) {
          throw new Error(
            `INCOMPLETE_MATCHES:${Array.isArray(parsed.matches) ? parsed.matches.length : 0}`
          );
        }

        const normalizedMatches: CachedGeminiMatchItem[] = parsed.matches.slice(0, 15).map((raw, idx) => {
          const id = idx + 1;
          const home =
            typeof raw.home === 'string' && raw.home.trim() ? raw.home.trim() : `Ev Sahibi ${id}`;
          const away =
            typeof raw.away === 'string' && raw.away.trim() ? raw.away.trim() : `Deplasman ${id}`;
          const league: 'TR' | 'EU' = raw.league === 'TR' ? 'TR' : 'EU';
          const date = typeof raw.date === 'string' && raw.date.trim() ? raw.date.trim() : 'Hafta Sonu';

          const pRaw1 = Number(raw.pct?.['1']);
          const pRawX = Number(raw.pct?.['X'] ?? raw.pct?.['0']);
          const pRaw2 = Number(raw.pct?.['2']);
          let p1 = Number.isFinite(pRaw1) && pRaw1 >= 0 ? Math.round(pRaw1) : 40;
          let pX = Number.isFinite(pRawX) && pRawX >= 0 ? Math.round(pRawX) : 28;
          let p2 = Number.isFinite(pRaw2) && pRaw2 >= 0 ? Math.round(pRaw2) : 32;
          const sum = p1 + pX + p2;
          if (sum <= 0) {
            p1 = 40;
            pX = 28;
            p2 = 32;
          } else if (sum !== 100) {
            p1 = Math.round((p1 / sum) * 100);
            pX = Math.round((pX / sum) * 100);
            p2 = Math.max(0, 100 - p1 - pX);
          }

          let picks: PickRes[] = [];
          if (Array.isArray(raw.picks)) {
            const mapped = Array.from(
              new Set(raw.picks.map(normalizePickToken).filter((x): x is PickRes => x !== null))
            );
            picks = (['1', 'X', '2'] as PickRes[]).filter((o) => mapped.includes(o));
          }
          if (picks.length === 0) {
            const topPick: PickRes = p1 >= pX && p1 >= p2 ? '1' : p2 >= pX ? '2' : 'X';
            picks = [topPick];
          }

          const status: 'Banko' | 'Çifte' | 'Kapalı' =
            picks.length === 1 ? 'Banko' : picks.length === 2 ? 'Çifte' : 'Kapalı';
          const reason =
            typeof raw.reason === 'string' && raw.reason.trim()
              ? raw.reason.trim()
              : 'Oynanma yüzdesi ve maç profiline göre seçildi.';
          const rawAnalysis = Array.isArray(raw.analysis)
            ? raw.analysis
                .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
                .map((x) => x.trim())
                .slice(0, 3)
            : [];
          const analysis = rawAnalysis.length > 0 ? rawAnalysis : [reason];

          return {
            id,
            home,
            away,
            league,
            date,
            pct: { '1': p1, X: pX, '2': p2 },
            picks,
            status,
            reason,
            analysis
          };
        });

        const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
        const seenUri = new Set<string>();
        const groundingSources: { title: string; uri: string }[] = [];
        for (const ch of rawChunks) {
          const uri = ch?.web?.uri;
          const title = ch?.web?.title;
          if (uri && /^https?:\/\//i.test(uri) && !seenUri.has(uri)) {
            seenUri.add(uri);
            groundingSources.push({
              title: title || new URL(uri).hostname,
              uri
            });
          }
        }

        const freshWeek: CachedGeminiWeek = {
          searchDateLabel: todayStr,
          weekTitle:
            typeof parsed.weekTitle === 'string' && parsed.weekTitle.trim()
              ? parsed.weekTitle.trim()
              : `Güncel Spor Toto Bülteni (${todayStr})`,
          strategySummary:
            typeof parsed.strategySummary === 'string' && parsed.strategySummary.trim()
              ? parsed.strategySummary.trim()
              : `${strategyLabels[strategy]} stratejisiyle ${minTL}–${maxTL} TL bütçe için hazırlandı.`,
          generatedAtISO: new Date().toISOString(),
          fetchedAt: Date.now(),
          modelUsed: chosenModel,
          matches: normalizedMatches,
          groundingSources: groundingSources.slice(0, 8)
        };

        cacheState.geminiWeek = freshWeek;
        saveCacheToDisk();
        return freshWeek;
      };

      let freshWeek: CachedGeminiWeek;
      if (inFlightGeminiWeekSearch) {
        freshWeek = await inFlightGeminiWeekSearch;
      } else {
        inFlightGeminiWeekSearch = fetchAndCacheGeminiWeek().finally(() => {
          inFlightGeminiWeekSearch = null;
        });
        freshWeek = await inFlightGeminiWeekSearch;
      }

      modelName = freshWeek.modelUsed;
      const customizedMatches = buildCustomizedMatches(freshWeek.matches);

      res.json({
        weekTitle: freshWeek.weekTitle,
        strategySummary: freshWeek.strategySummary,
        searchDateLabel: freshWeek.searchDateLabel,
        generatedAtISO: freshWeek.generatedAtISO,
        modelUsed: freshWeek.modelUsed,
        fromCache: false,
        matches: customizedMatches,
        groundingSources: freshWeek.groundingSources
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const low = msg.toLowerCase();
      if (
        low.includes('api key not valid') ||
        low.includes('api_key_invalid') ||
        low.includes('unauthorized') ||
        low.includes('permission denied') ||
        low.includes('401') ||
        low.includes('403')
      ) {
        res.status(401).json({
          error:
            'GEMINI_API_KEY geçersiz veya yetkisiz görünüyor. Lütfen Settings > Secrets üzerinden geçerli bir Gemini API anahtarı (AIza...) tanımlayın.'
        });
        return;
      }
      if (low.includes('quota') || low.includes('resource_exhausted') || low.includes('429')) {
        res.status(429).json({
          error: 'Gemini API kota sınırına ulaşıldı. Lütfen kısa süre sonra tekrar deneyin.'
        });
        return;
      }
      if (low.includes('404') || low.includes('not found')) {
        res.status(404).json({
          error: `İstenen Gemini modeli (${modelName}) bu anahtar veya bölgede erişilebilir değil: ${msg}`
        });
        return;
      }
      res.status(502).json({
        error: `Gemini bülten araması sırasında hata oluştu: ${msg.slice(0, 220)}`
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
    setTimeout(() => {
      void runScheduledSync(false);
    }, 2000);
    setInterval(() => {
      void runScheduledSync(false);
    }, BULLETIN_TTL_MS);
  });
}

startServer();
