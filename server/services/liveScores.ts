import { cacheState } from './cacheStore.ts';
import { teamMatchScore } from './teamUtils.ts';
import type { LiveScoreItem, MatchInput, MatchLiveState, PickRes } from '../types.ts';

const LIVE_ACTIVE_TTL_MS = 20 * 1000;
const LIVE_IDLE_TTL_MS = 90 * 1000;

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

const teamLogoMemoryCache = new Map<string, string | null>();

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

function buildFixtureSignature(matches: MatchInput[]): string {
  return matches.map((m) => `${m.id}:${m.home}-${m.away}`).join('|');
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
            // ignore individual scoreboard error
          }
        })()
      );
    }
  }

  await Promise.all(tasks);
  return events;
}

export async function fetchLiveScoresForMatches(matches: MatchInput[]): Promise<{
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

export async function lookupTeamLogoUrl(rawName: string): Promise<string | null> {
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
    return teamLogoMemoryCache.get(normKey) ?? null;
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
  return logoUrl;
}
