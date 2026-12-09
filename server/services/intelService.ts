import { fetchFromSportotobul } from '../bulletinScraper.ts';
import {
  buildFixtureSignature,
  buildMatchPairSignature,
  cacheState,
  GEMINI_SQUAD_TTL_MS,
  INTEL_CACHE_VERSION,
  persistCacheState,
  saveCacheToDisk
} from './cacheStore.ts';
import { callGeminiWithSearch, getActiveGeminiApiKey } from './geminiClient.ts';
import { decodeHtmlEntities, normalizePlayerName, normalizeTeamName, teamMatchScore } from './teamUtils.ts';
import type {
  AbsenceTag,
  CachedYoutubeChannel,
  CachedYoutubeWeek,
  FormRes,
  IntelProvider,
  MatchInput,
  MatchIntelResultItem,
  PickRes
} from '../types.ts';

const MIN_PLAYER_APPEARANCES = 5;

let inFlightBulletin: Promise<Record<string, unknown> | null> | null = null;
let inFlightManualScan: Promise<{ updatedCount: number; message: string; provider: IntelProvider }> | null = null;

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
              const typeClass = rowHtml.match(/class="inj-type\s+([^"]*)"/)?.[1] || '';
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
    if (best) matched.push({ match: m, ref: best.ref, swapped: best.swapped });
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
          // ignore lineup detail error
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
    if (best) matchedTargets.push({ teamName: tName, league: best.league, id: best.id });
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
    if (dt) dateSet.add(`${year}${dt[2]}${dt[1]}`);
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
            // ignore league scoreboard error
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
      if (Number.isFinite(pubMs) && nowMs - pubMs > 10 * 24 * 60 * 60 * 1000) continue;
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

  if (lastA.length >= 4 && lastA === lastB) {
    if (ta.length === 1 || tb.length === 1) return true;
    if (firstA && firstB && firstA === firstB) return true;
  }

  const longA = ta.filter((t) => t.length >= 5);
  const longB = tb.filter((t) => t.length >= 5);
  const sharedLong = longA.filter((t) => longB.includes(t));
  if (sharedLong.length >= 1 && firstA === firstB) return true;

  return false;
}

export function reconcileMissingWithLineup(missingText?: string, lineupText?: string): string {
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
    highlight: '',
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
    `Tarih: ${todayStr}. Futbol maçları için Google Arama ile resmi sakat/cezalı, eksik olan muhtemel 11 ve kısa maç yorumu çıkar.`,
    'Kurallar:',
    '1. İlk/Muhtemel 11de yer alan oyuncuyu asla sakat/eksik listesine yazma.',
    '2. Sakat/Cezalı formatı: "Oyuncu [Kesin Yok], Oyuncu2 [Cezalı]" veya "Bildirilen kritik eksik yok".',
    '3. "11 YOK" işaretli takımlar için "Muhtemel 11: ..." (11 ad) yaz; "11 VAR" olanlarda lineup alanını "" bırak.',
    '4. "highlight": Maç önü kısa taktik/kadro yorumu yaz (max 16 kelime; halkoyu yüzdesi yazma).',
    '5. SADECE JSON döndür: {"matches":[{"id":1,"missingHome":"...","missingAway":"...","lineupHome":"","lineupAway":"","highlight":"..."}]}'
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

  const { response } = await callGeminiWithSearch({
    prompt,
    systemInstruction,
    preferLiteFirst: false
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

export async function collectMultiSourceIntel(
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

  const hasGeminiKey = Boolean(getActiveGeminiApiKey());
  if (!options?.preferGemini || !hasGeminiKey) {
    if (options?.preferGemini && !hasGeminiKey) {
      return {
        items: baseItems,
        provider: 'multi-source',
        warning:
          'GEMINI_API_KEY tanımlı olmadığı için çapraz doğrulanmış çoklu kaynak kullanıldı.'
      };
    }
    return { items: baseItems, provider: 'multi-source' };
  }

  try {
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
          ? 'GEMINI_API_KEY anahtarı geçersiz/yetkisiz olduğu için çapraz doğrulanmış çoklu kaynak kullanıldı.'
          : 'Gemini bağlantısı zaman aşımına uğradığı için çapraz doğrulanmış çoklu kaynak kullanıldı.';
    return { items: baseItems, provider: 'multi-source', warning };
  }
}

export async function runMultiSourceBulletinScan(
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

    const updatedAtISO = new Date().toISOString();
    cacheState.intel = {
      version: INTEL_CACHE_VERSION,
      signature: sig,
      items,
      updatedAtISO,
      fetchedAt: Date.now(),
      provider
    };
    await persistCacheState(['intel']);

    const message =
      provider === 'gemini-search'
        ? `${updatedCount}/15 maç Gemini + çapraz kadro doğrulaması ile güncellendi.`
        : warning || `${updatedCount}/15 maç çapraz doğrulanmış çoklu kaynaktan güncellendi.`;

    return { updatedCount, message, provider };
  })().finally(() => {
    inFlightManualScan = null;
  });

  return inFlightManualScan;
}

export function buildTemplateBulletin(): Record<string, unknown> {
  return {
    week: 0,
    source: 'template',
    isTemplate: true,
    updatedAtISO: new Date().toISOString(),
    matches: Array.from({ length: 15 }, (_, idx) => {
      const id = idx + 1;
      return {
        id,
        league: id <= 9 ? 'TR' : 'EU',
        date: 'Bülten Bekleniyor',
        home: `${id}. Maç Ev Sahibi`,
        away: `${id}. Maç Deplasman`,
        pct: { '1': 40, X: 28, '2': 32 },
        standings: { home: '', away: '' },
        form: { home: [], away: [] },
        highlights: [],
        missing: { home: '', away: '' },
        note: 'Güncel bülten çekilmedi.'
      };
    })
  };
}

const YOUTUBE_CHANNEL_SPECS = [
  { id: 1, name: 'Asistics', handle: '@atisticstv', url: 'https://www.youtube.com/@atisticstv' },
  { id: 2, name: 'Bankobey', handle: '@bankobey', url: 'https://www.youtube.com/@bankobey' },
  { id: 3, name: 'Sinan Serper', handle: '@sinanserpen', url: 'https://www.youtube.com/@sinanserpen' },
  { id: 4, name: 'İddabilir TV', handle: '@iddaabilirtv', url: 'https://www.youtube.com/@iddaabilirtv' }
] as const;

interface YoutubeVideoCandidate {
  channelId: number;
  channelName: string;
  ytChannelId?: string;
  url: string;
  videoId: string;
  videoUrl: string;
  title: string;
  publishedAt: string;
}

function videoTitleMatchesActiveWeek(title: string, weekNo: number): boolean {
  const low = title.toLowerCase();
  const isTotoTopic =
    low.includes('toto') || low.includes('15 maç') || low.includes('15 mac') || low.includes('bülten') || low.includes('bulten');
  if (!isTotoTopic) return false;
  if (weekNo <= 0) return true;

  // Extract explicit week references like "22. hafta", "22 hafta", "hafta 22"
  const m1 = low.match(/\b(\d{1,2})\s*\.?\s*hafta\b/);
  const m2 = low.match(/\bhafta\s*\.?\s*(\d{1,2})\b/);
  const foundWeek = m1 ? parseInt(m1[1], 10) : m2 ? parseInt(m2[1], 10) : null;
  if (foundWeek !== null && Number.isFinite(foundWeek)) {
    return foundWeek === weekNo;
  }
  return true;
}

async function resolveYoutubeChannelRssVideo(
  spec: (typeof YOUTUBE_CHANNEL_SPECS)[number],
  weekNo: number
): Promise<YoutubeVideoCandidate | null> {
  try {
    const ctrl1 = new AbortController();
    const t1 = setTimeout(() => ctrl1.abort(), 7000);
    const pageRes = await fetch(spec.url, {
      signal: ctrl1.signal,
      headers: { 'User-Agent': 'Mozilla/5.0', 'Accept-Language': 'tr-TR,tr;q=0.9' }
    });
    clearTimeout(t1);
    if (!pageRes.ok) return null;
    const pageHtml = await pageRes.text();
    const ucMatch =
      pageHtml.match(/https:\/\/www\.youtube\.com\/channel\/(UC[A-Za-z0-9_-]{20,})/i) ||
      pageHtml.match(/"channelId"\s*:\s*"(UC[A-Za-z0-9_-]{20,})"/i);
    const ytChannelId = ucMatch?.[1];
    if (!ytChannelId) return null;

    const ctrl2 = new AbortController();
    const t2 = setTimeout(() => ctrl2.abort(), 7000);
    const rssRes = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${ytChannelId}`, {
      signal: ctrl2.signal,
      headers: { 'User-Agent': 'Mozilla/5.0' }
    });
    clearTimeout(t2);
    if (!rssRes.ok) return null;
    const xml = await rssRes.text();
    const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map((m) => m[1]);
    const tenDaysAgoMs = Date.now() - 10 * 24 * 60 * 60 * 1000;

    for (const entry of entries.slice(0, 12)) {
      const videoId = entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1]?.trim() || '';
      const rawTitle = entry.match(/<title>([\s\S]*?)<\/title>/)?.[1]?.trim() || '';
      const publishedAt = entry.match(/<published>([^<]+)<\/published>/)?.[1]?.trim() || '';
      if (!videoId || !rawTitle) continue;
      const pubMs = publishedAt ? Date.parse(publishedAt) : NaN;
      if (Number.isFinite(pubMs) && pubMs < tenDaysAgoMs) continue;

      const title = decodeHtmlEntities(rawTitle);
      if (!videoTitleMatchesActiveWeek(title, weekNo)) continue;

      return {
        channelId: spec.id,
        channelName: spec.name,
        ytChannelId,
        url: spec.url,
        videoId,
        videoUrl: `https://www.youtube.com/watch?v=${videoId}`,
        title,
        publishedAt
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function fetchWeeklyYoutubeIntel(
  matches: MatchInput[],
  weekNo: number
): Promise<CachedYoutubeWeek> {
  const fixtureSig = buildMatchPairSignature(matches);
  const nowISO = new Date().toISOString();
  const candidates = await Promise.all(
    YOUTUBE_CHANNEL_SPECS.map((spec) => resolveYoutubeChannelRssVideo(spec, weekNo))
  );
  const foundVideos = candidates.filter((c): c is YoutubeVideoCandidate => c !== null);

  const channels: CachedYoutubeChannel[] = YOUTUBE_CHANNEL_SPECS.map((spec) => {
    const cand = foundVideos.find((v) => v.channelId === spec.id);
    return {
      id: spec.id,
      name: spec.name,
      handle: spec.handle,
      channelId: cand?.ytChannelId,
      url: spec.url,
      videoUrl: cand?.videoUrl || '',
      video_id: cand?.videoId,
      videoPublishedAt: cand?.publishedAt,
      weekNo,
      fixtureSig,
      summary: cand
        ? `${cand.title}`
        : weekNo > 0
          ? `${weekNo}. hafta için güncel video henüz tespit edilmedi`
          : 'Güncel hafta videosu henüz tespit edilmedi',
      picksByKey: {},
      commentsByKey: {},
      picks: {},
      comments: {}
    };
  });

  if (foundVideos.length > 0 && getActiveGeminiApiKey()) {
    try {
      const fixtureListText = matches.map((m) => `${m.home} - ${m.away}`).join('\n');
      const videoListText = foundVideos
        .map((v) => `channelId=${v.channelId} (${v.channelName}): "${v.title}" (${v.videoUrl})`)
        .join('\n');

      const prompt = [
        `Bugünün tarihi: ${new Date().toLocaleDateString('tr-TR')}.`,
        weekNo > 0
          ? `Yalnızca Spor Toto ${weekNo}. hafta için yayınlanmış aşağıdaki son günlerin YouTube videolarını ve analizlerini ara:`
          : 'Yalnızca güncel hafta Spor Toto için yayınlanmış aşağıdaki son günlerin YouTube videolarını ara:',
        videoListText,
        '',
        'Güncel fikstürdeki Ev Sahibi - Deplasman maç adları (sıra numarasına değil takım adlarına göre eşleştir):',
        fixtureListText,
        '',
        'KESİN KURALLAR:',
        '1. Eski haftalara ait tahminleri KESİNLİKLE alma; yalnızca bu hafta/bu maçlar için paylaşılan tahminleri çıkar.',
        '2. Tahmin bulunamayan kanal veya maç için boş bırak, uydurma.',
        '3. JSON dışında hiçbir metin yazma.',
        'Şema: {"channels":[{"channelId":1,"matches":[{"home":"...","away":"...","picks":["1"],"comment":"max 12 kelimelik yorum"}]}]}'
      ].join('\n');

      const { response } = await callGeminiWithSearch({
        prompt,
        systemInstruction:
          'Sen Spor Toto YouTube video tahmin özetleyicisisin. Her maçı Ev Sahibi ve Deplasman takım adlarıyla döndür; sadece kesin JSON üret.'
      });

      const raw = (response.text || '').trim();
      const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
      const stripped = (fenced ? fenced[1] : raw).trim();
      const firstB = stripped.indexOf('{');
      const lastB = stripped.lastIndexOf('}');
      if (firstB >= 0 && lastB > firstB) {
        const parsed = JSON.parse(
          stripped.slice(firstB, lastB + 1).replace(/,\s*([}\]])/g, '$1')
        ) as {
          channels?: Array<{
            channelId?: unknown;
            matches?: Array<{
              home?: unknown;
              away?: unknown;
              picks?: unknown;
              comment?: unknown;
            }>;
          }>;
        };

        const normPick = (p: unknown): PickRes | null => {
          if (p === '1' || p === '2') return p;
          if (p === 'X' || p === 'x' || p === '0' || p === 0) return 'X';
          return null;
        };

        for (const chRow of parsed.channels || []) {
          const cid = typeof chRow.channelId === 'number' ? chRow.channelId : 0;
          const targetCh = channels.find((c) => c.id === cid);
          if (!targetCh || !Array.isArray(chRow.matches)) continue;

          for (const mr of chRow.matches) {
            const rHome = typeof mr.home === 'string' ? mr.home.trim() : '';
            const rAway = typeof mr.away === 'string' ? mr.away.trim() : '';
            if (!rHome || !rAway) continue;

            // Match strictly by Home + Away team names (never 1..15 index)
            let bestMatch: MatchInput | null = null;
            let bestScore = 0;
            for (const m of matches) {
              const s = teamMatchScore(m.home, rHome) + teamMatchScore(m.away, rAway);
              if (s > bestScore) {
                bestScore = s;
                bestMatch = m;
              }
            }
            if (!bestMatch || bestScore < 130) continue;

            const cleanPicks = Array.isArray(mr.picks)
              ? (['1', 'X', '2'] as PickRes[]).filter((o) =>
                  mr.picks && (mr.picks as unknown[]).map(normPick).includes(o)
                )
              : [];
            const cleanComment =
              typeof mr.comment === 'string' ? mr.comment.trim().slice(0, 220) : '';
            const normKey = `${normalizeTeamName(bestMatch.home)}|${normalizeTeamName(bestMatch.away)}`;

            if (cleanPicks.length > 0) {
              targetCh.picks[bestMatch.id] = cleanPicks;
              targetCh.picksByKey[normKey] = cleanPicks;
            }
            if (cleanComment) {
              targetCh.comments[bestMatch.id] = cleanComment;
              targetCh.commentsByKey[normKey] = cleanComment;
            }
          }
        }
      }
    } catch {
      // Non-fatal: quota/429 or parse issue keeps clean video metadata with zero stale old-week picks
    }
  }

  const nextYtWeek: CachedYoutubeWeek = {
    weekNo,
    fixtureSignature: fixtureSig,
    updatedAtISO: nowISO,
    fetchedAt: Date.now(),
    channels
  };
  cacheState.youtubeWeek = nextYtWeek;
  return nextYtWeek;
}

export async function fetchIndependentBulletin(): Promise<Record<string, unknown> | null> {
  if (inFlightBulletin) return inFlightBulletin;
  inFlightBulletin = (async () => {
    try {
      const scraped = await fetchFromSportotobul();
      if (scraped && scraped.matches.length === 15) {
        const data: Record<string, unknown> = {
          week: scraped.week,
          source: scraped.source,
          updatedAtISO: scraped.updatedAtISO,
          matches: scraped.matches
        };
        cacheState.bulletin = { data, fetchedAt: Date.now() };
        await persistCacheState(['bulletin']);
        return data;
      }
      return cacheState.bulletin.data;
    } catch {
      return cacheState.bulletin.data;
    } finally {
      inFlightBulletin = null;
    }
  })();
  return inFlightBulletin;
}

// Admin-only full manual refresh: fetches latest bulletin/odds + squad/injury + active-week YouTube analyses & persists to Neon
export async function runManualFullDataUpdate(fallbackMatches?: MatchInput[]): Promise<{
  bulletin: Record<string, unknown> | null;
  items: MatchIntelResultItem[];
  youtubeWeek: CachedYoutubeWeek | null;
  updatedAtISO: string;
  updatedCount: number;
  provider: IntelProvider;
  message: string;
}> {
  const freshBulletin = await fetchIndependentBulletin();
  const bulletinMatches =
    freshBulletin && Array.isArray(freshBulletin.matches)
      ? (freshBulletin.matches as MatchInput[])
      : Array.isArray(cacheState.bulletin.data?.matches)
        ? (cacheState.bulletin.data!.matches as MatchInput[])
        : fallbackMatches || [];

  if (bulletinMatches.length !== 15) {
    throw new Error('Güncellenecek 15 maçlık bülten bulunamadı.');
  }

  const weekVal =
    typeof freshBulletin?.week === 'number'
      ? freshBulletin.week
      : typeof cacheState.bulletin.data?.week === 'number'
        ? (cacheState.bulletin.data.week as number)
        : 0;
  const newSig = buildMatchPairSignature(bulletinMatches);

  // Immediately invalidate cached weekly Gemini & YouTube data if fixture changed
  if (cacheState.geminiWeek && cacheState.geminiWeek.fixtureSignature !== newSig) {
    cacheState.geminiWeek = null;
  }
  if (
    cacheState.youtubeWeek &&
    (cacheState.youtubeWeek.fixtureSignature !== newSig ||
      (weekVal > 0 && cacheState.youtubeWeek.weekNo !== weekVal))
  ) {
    cacheState.youtubeWeek = null;
  }

  const scanRes = await runMultiSourceBulletinScan(bulletinMatches, true);
  let youtubeWeek: CachedYoutubeWeek | null = cacheState.youtubeWeek ?? null;
  try {
    youtubeWeek = await fetchWeeklyYoutubeIntel(bulletinMatches, weekVal);
  } catch {
    // Non-fatal: YouTube refresh failure never aborts bulletin/squad update
  }

  const nowMs = Date.now();
  const updatedAtISO = new Date(nowMs).toISOString();

  cacheState.manualUpdateMeta = {
    updatedAtISO,
    fetchedAt: nowMs,
    week: weekVal || undefined,
    updatedCount: scanRes.updatedCount,
    provider: scanRes.provider
  };

  saveCacheToDisk('manual_update_meta');
  await persistCacheState(['bulletin', 'intel', 'youtube_week', 'manual_update_meta']);

  return {
    bulletin: freshBulletin ?? cacheState.bulletin.data,
    items: cacheState.intel.items,
    youtubeWeek,
    updatedAtISO,
    updatedCount: scanRes.updatedCount,
    provider: scanRes.provider,
    message: `${weekVal ? `${weekVal}. hafta bülteni, oranlar, YouTube ve ` : ''}${scanRes.message}`
  };
}
