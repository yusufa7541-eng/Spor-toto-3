import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const UPSTREAM_STATE_URL = 'https://spor-toto-pq4n.onrender.com/api/state';
const CACHE_DIR = path.join(__dirname, '.cache');
const CACHE_FILE = path.join(CACHE_DIR, 'auto-sync-cache.json');

const BULLETIN_TTL_MS = 15 * 60 * 1000; // 15 minutes (percentages, live scores, YT)
const INTEL_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours (multi-source cache)
const MIN_PLAYER_APPEARANCES = 5;
const INTEL_CACHE_VERSION = 4;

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
  }
};

let inFlightBulletin: Promise<Record<string, unknown> | null> | null = null;
let inFlightIntel: Promise<void> | null = null;
let inFlightManualScan: Promise<{ updatedCount: number; message: string }> | null = null;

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
  const highlight = news?.highlight || '';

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
    missingHome: homeMiss.text,
    missingAway: awayMiss.text,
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

async function collectMultiSourceIntel(matches: MatchInput[]): Promise<MatchIntelResultItem[]> {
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

  return matches.map((m) =>
    buildMatchIntelItem(
      m,
      espnSummaries.get(m.id) ?? {},
      sgBlocks,
      espnRosterMap,
      sgLineups.get(m.id),
      newsMap.get(m.id)
    )
  );
}

async function refreshFreeIntel(matches: MatchInput[]): Promise<void> {
  if (inFlightIntel || matches.length === 0) return inFlightIntel ?? undefined;
  const signature = buildFixtureSignature(matches);

  inFlightIntel = (async () => {
    try {
      const items = await collectMultiSourceIntel(matches);
      cacheState.intel = {
        version: INTEL_CACHE_VERSION,
        signature,
        items,
        updatedAtISO: new Date().toISOString(),
        fetchedAt: Date.now(),
        provider: 'multi-source'
      };
      saveCacheToDisk();
    } finally {
      inFlightIntel = null;
    }
  })();

  return inFlightIntel;
}

async function runMultiSourceBulletinScan(
  matches: MatchInput[]
): Promise<{ updatedCount: number; message: string }> {
  if (inFlightManualScan) return inFlightManualScan;

  inFlightManualScan = (async () => {
    const items = await collectMultiSourceIntel(matches);
    const updatedCount = items.filter(
      (it) => it.missingHome || it.missingAway || it.lineupHome || it.lineupAway
    ).length;

    cacheState.intel = {
      version: INTEL_CACHE_VERSION,
      signature: buildFixtureSignature(matches),
      items,
      updatedAtISO: new Date().toISOString(),
      fetchedAt: Date.now(),
      provider: 'multi-source'
    };
    saveCacheToDisk();

    return {
      updatedCount,
      message: `${updatedCount}/15 maç çoklu kaynaktan (5+ maç filtreli, key gerektirmez) güncellendi.`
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

      const result = await runMultiSourceBulletinScan(targetMatches);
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
      const body = req.body as Partial<MatchInput> | null;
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
      const [item] = await collectMultiSourceIntel([match]);
      const updatedAtISO = new Date().toISOString();

      if (Array.isArray(cacheState.intel.items)) {
        const idx = cacheState.intel.items.findIndex((x) => x.id === id);
        if (idx >= 0) cacheState.intel.items[idx] = item;
        else cacheState.intel.items.push(item);
        saveCacheToDisk();
      }

      res.json({
        item,
        updatedAtISO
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
