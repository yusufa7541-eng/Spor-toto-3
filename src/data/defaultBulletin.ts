import { FilterConfig, MatchItem, YouTubeChannel } from '../types/toto';

export const DEFAULT_WEEK_NO = 0;

export function createDefaultMatches(weekNo = DEFAULT_WEEK_NO): MatchItem[] {
  return Array.from({ length: 15 }, (_, idx) => {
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
      note: weekNo > 0 ? `${weekNo}. hafta bülteni yükleniyor.` : 'Güncel bülten yükleniyor.'
    };
  });
}

export const DEFAULT_YOUTUBE_CHANNELS: YouTubeChannel[] = [
  {
    id: 1,
    name: 'Asistics',
    handle: '@atisticstv',
    url: 'https://www.youtube.com/@atisticstv',
    videoUrl: '',
    summary: '',
    picks: {},
    comments: {},
    picksByKey: {},
    commentsByKey: {}
  },
  {
    id: 2,
    name: 'Bankobey',
    handle: '@bankobey',
    url: 'https://www.youtube.com/@bankobey',
    videoUrl: '',
    summary: '',
    picks: {},
    comments: {},
    picksByKey: {},
    commentsByKey: {}
  },
  {
    id: 3,
    name: 'Sinan Serper',
    handle: '@sinanserpen',
    url: 'https://www.youtube.com/@sinanserpen',
    videoUrl: '',
    summary: '',
    picks: {},
    comments: {},
    picksByKey: {},
    commentsByKey: {}
  },
  {
    id: 4,
    name: 'İddabilir TV',
    handle: '@iddaabilirtv',
    url: 'https://www.youtube.com/@iddaabilirtv',
    videoUrl: '',
    summary: '',
    picks: {},
    comments: {},
    picksByKey: {},
    commentsByKey: {}
  }
];

export function createDefaultFilters(matches: MatchItem[]): FilterConfig {
  const trCount = matches.filter((m) => m.league === 'TR').length;
  const euCount = matches.filter((m) => m.league === 'EU').length;

  return {
    totalSurpMin: 2,
    totalSurpMax: 8,
    drawMin: 1,
    drawMax: 5,
    upsetMin: 0,
    upsetMax: 4,
    homeMin: 3,
    homeMax: 11,
    awayMin: 1,
    awayMax: 8,
    trSurpMin: trCount > 0 ? Math.min(1, trCount) : 0,
    trSurpMax: trCount,
    trDrawMin: 0,
    trDrawMax: trCount,
    euSurpMin: euCount >= 4 ? 1 : 0,
    euSurpMax: euCount,
    euDrawMin: 0,
    euDrawMax: euCount,
    maxSeq1: 4,
    maxSeqX: 2,
    maxSeq2: 3,
    seqExcludeBanko: true,
    customMin: 0,
    customMax: matches.length,
    excludePlayedColumns: false
  };
}

const TR_TEAMS = [
  'galatasaray', 'fenerbahçe', 'fenerbahce', 'beşiktaş', 'besiktas', 'trabzonspor',
  'başakşehir', 'basaksehir', 'samsunspor', 'göztepe', 'goztepe', 'konyaspor',
  'antalyaspor', 'alanyaspor', 'kasımpaşa', 'kasimpasa', 'rizespor', 'gaziantep',
  'kayserispor', 'eyüpspor', 'eyupspor', 'kocaelispor', 'gençlerbirliği',
  'genclerbirligi', 'amed', 'erzurumspor', 'çorum', 'corum', 'bodrum', 'sivasspor',
  'hatayspor', 'adana demirspor', 'pendikspor', 'ankaragücü', 'ankaragucu'
];

export function detectLeague(home: string, away: string, index: number): 'TR' | 'EU' {
  const h = home.toLowerCase();
  const a = away.toLowerCase();
  const hTr = TR_TEAMS.some((t) => h.includes(t));
  const aTr = TR_TEAMS.some((t) => a.includes(t));
  if (hTr && aTr) return 'TR';
  if (hTr || aTr) return 'EU';
  return index < 9 && hTr ? 'TR' : 'EU';
}

export function parseBulletinText(raw: string): MatchItem[] | null {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 15) return null;

  const parsed: MatchItem[] = [];
  for (let i = 0; i < 15; i++) {
    let line = lines[i].replace(/^\d+[.)\-:\s]+/, '').trim();

    let pct = { '1': 40, X: 28, '2': 32 };
    const pctMatch = line.match(/(?:%?\s*(\d{1,2}))\s+(?:%?\s*(\d{1,2}))\s+(?:%?\s*(\d{1,2}))\s*$/);
    if (pctMatch) {
      const p1 = parseInt(pctMatch[1], 10);
      const px = parseInt(pctMatch[2], 10);
      const p2 = parseInt(pctMatch[3], 10);
      if (p1 + px + p2 >= 95 && p1 + px + p2 <= 105) {
        pct = { '1': p1, X: px, '2': p2 };
        line = line.slice(0, pctMatch.index).trim();
      }
    }

    let dateStr = 'Hafta Sonu';
    const dtMatch = line.match(/(\d{1,2}\.\d{1,2}(?:\s+\d{1,2}:\d{2})?)\s*$/);
    if (dtMatch) {
      dateStr = dtMatch[1];
      line = line.slice(0, dtMatch.index).trim();
    }

    const parts = line.split(/\s*[-–—]\s*|\s+vs\.?\s+/i);
    if (parts.length < 2) return null;

    const home = parts[0].trim();
    const away = parts.slice(1).join(' - ').trim();
    if (!home || !away) return null;

    parsed.push({
      id: i + 1,
      league: detectLeague(home, away, i),
      date: dateStr,
      home,
      away,
      pct,
      standings: { home: 'Güncel bülten', away: 'Güncel bülten' },
      form: { home: ['G', 'B', 'G', 'M', 'B'], away: ['B', 'M', 'G', 'B', 'G'] },
      highlights: [`${home} – ${away} karşılaşması özel bültenden eklendi.`],
      missing: { home: '', away: '' },
      note: `${home} ile ${away} arasındaki karşılaşma için oran ve form dağılımı.`
    });
  }

  return parsed;
}
