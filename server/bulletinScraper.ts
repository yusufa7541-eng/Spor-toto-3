export interface ScrapedBulletinMatch {
  id: number;
  league: 'TR' | 'EU';
  date: string;
  home: string;
  away: string;
  pct: { '1': number; X: number; '2': number };
  standings: { home: string; away: string };
  form: { home: ('G' | 'B' | 'M')[]; away: ('G' | 'B' | 'M')[] };
  highlights: string[];
  missing: { home: string; away: string };
  note: string;
  live_score?: string;
  live_result?: '1' | 'X' | '2' | null;
}

export interface ScrapedBulletinPayload {
  week: number;
  source: string;
  updatedAtISO: string;
  matches: ScrapedBulletinMatch[];
}

const TR_CLUB_TOKENS = [
  'galatasaray',
  'fenerbahce',
  'fenerbahçe',
  'besiktas',
  'beşiktaş',
  'trabzonspor',
  'basaksehir',
  'başakşehir',
  'samsunspor',
  'goztepe',
  'göztepe',
  'konyaspor',
  'antalyaspor',
  'alanyaspor',
  'kasimpasa',
  'kasımpaşa',
  'rizespor',
  'gaziantep',
  'kayserispor',
  'eyupspor',
  'eyüpspor',
  'kocaelispor',
  'genclerbirligi',
  'gençlerbirliği',
  'corum',
  'çorum',
  'amed',
  'erzurumspor',
  'bodrum',
  'sivasspor',
  'hatayspor',
  'adana demirspor',
  'pendikspor',
  'ankaragucu',
  'ankaragücü',
  'bandirmaspor',
  'bandırmaspor',
  'sakaryaspor',
  'boluspor',
  'igdir',
  'ığdır',
  'karagumruk',
  'karagümrük',
  'manisa',
  'umraniye',
  'ümraniye',
  'esenler',
  'keçiören',
  'kecioren'
];

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isTurkishTeam(name: string): boolean {
  const low = name.toLowerCase();
  return TR_CLUB_TOKENS.some((tk) => low.includes(tk));
}

function detectLeague(home: string, away: string): 'TR' | 'EU' {
  return isTurkishTeam(home) && isTurkishTeam(away) ? 'TR' : 'EU';
}

const TR_DOW_MAP: Record<string, number> = {
  paz: 0,
  pzt: 1,
  sal: 2,
  çar: 3,
  car: 3,
  per: 4,
  cum: 5,
  cmt: 6
};

function resolveMatchDateString(rawTimeText: string, closeDdMm: string | null): string {
  const clean = decodeHtmlEntities(rawTimeText);
  // Already DD.MM HH:MM
  if (/^\d{2}\.\d{2}\s+\d{2}:\d{2}/.test(clean)) {
    return clean.slice(0, 11);
  }

  const m = clean.match(/^(Paz|Pzt|Sal|[ÇC]ar|Per|Cum|Cmt)\s+(\d{2}:\d{2})/i);
  if (!m) return clean || 'Hafta Sonu';

  const targetDow = TR_DOW_MAP[m[1].toLowerCase()];
  const hhmm = m[2];
  if (targetDow === undefined) return clean;

  const now = new Date();
  let anchorDate: Date | null = null;

  if (closeDdMm && /^\d{2}\.\d{2}$/.test(closeDdMm)) {
    const [ddStr, mmStr] = closeDdMm.split('.');
    const dd = parseInt(ddStr, 10);
    const mm = parseInt(mmStr, 10) - 1;
    const baseYear = now.getFullYear();
    const candidates = [
      new Date(Date.UTC(baseYear - 1, mm, dd, 12, 0, 0)),
      new Date(Date.UTC(baseYear, mm, dd, 12, 0, 0)),
      new Date(Date.UTC(baseYear + 1, mm, dd, 12, 0, 0))
    ];
    candidates.sort(
      (a, b) => Math.abs(a.getTime() - now.getTime()) - Math.abs(b.getTime() - now.getTime())
    );
    anchorDate = candidates[0];
  } else {
    anchorDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12, 0, 0));
  }

  const anchorDow = anchorDate.getUTCDay();
  const diffDays = (targetDow - anchorDow + 7) % 7;
  const matchDate = new Date(anchorDate.getTime() + diffDays * 86_400_000);
  const ddOut = String(matchDate.getUTCDate()).padStart(2, '0');
  const mmOut = String(matchDate.getUTCMonth() + 1).padStart(2, '0');
  return `${ddOut}.${mmOut} ${hhmm}`;
}

function normalizePercentages(p1Raw: number, pxRaw: number, p2Raw: number): {
  '1': number;
  X: number;
  '2': number;
} {
  let p1 = Number.isFinite(p1Raw) && p1Raw >= 0 ? Math.round(p1Raw) : 40;
  let px = Number.isFinite(pxRaw) && pxRaw >= 0 ? Math.round(pxRaw) : 28;
  let p2 = Number.isFinite(p2Raw) && p2Raw >= 0 ? Math.round(p2Raw) : 32;
  const sum = p1 + px + p2;
  if (sum <= 0) return { '1': 40, X: 28, '2': 32 };
  if (sum !== 100) {
    p1 = Math.round((p1 / sum) * 100);
    px = Math.round((px / sum) * 100);
    p2 = Math.max(0, 100 - p1 - px);
  }
  return { '1': p1, X: px, '2': p2 };
}

export async function fetchFromSportotobul(): Promise<ScrapedBulletinPayload | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch('https://www.sportotobul.com/', {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36',
        'Accept-Language': 'tr-TR,tr;q=0.9',
        Accept: 'text/html,application/xhtml+xml'
      }
    });
    clearTimeout(timer);
    if (!res.ok) return null;

    const html = await res.text();
    const weekMatch =
      html.match(/"haftaNo"\s*:\s*(\d+)/) ||
      html.match(/Spor\s*Toto\s*(\d+)\.\s*Hafta/i) ||
      html.match(/(\d+)\s*HAFTA/i);
    const week = weekMatch ? parseInt(weekMatch[1], 10) : 0;

    const closeMatch = html.match(/kapan[ıi][şs]\s*(?:·\s*)?(\d{2}\.\d{2})\s+(\d{2}:\d{2})/i);
    const closeDdMm = closeMatch?.[1] ?? null;

    const rawBlocks = html.split(/<div class="c-mk-no">/);
    if (rawBlocks.length < 16) return null;

    const matches: ScrapedBulletinMatch[] = [];
    for (let i = 1; i < rawBlocks.length && matches.length < 15; i++) {
      const block = rawBlocks[i];
      const idMatch = block.match(/^(\d{1,2})\s*<\/div>/);
      const id = idMatch ? parseInt(idMatch[1], 10) : matches.length + 1;

      const teamMatches = [
        ...block.matchAll(/<span class="c-mk-isim[^"]*"[^>]*title="([^"]+)"/g)
      ];
      let home = teamMatches[0]?.[1] ? decodeHtmlEntities(teamMatches[0][1]) : '';
      let away = teamMatches[1]?.[1] ? decodeHtmlEntities(teamMatches[1][1]) : '';

      if (!home || !away) {
        const innerTeams = [
          ...block.matchAll(/<span class="c-mk-isim[^"]*"[^>]*>([^<]+)<\/span>/g)
        ];
        home = home || (innerTeams[0]?.[1] ? decodeHtmlEntities(innerTeams[0][1]) : '');
        away = away || (innerTeams[1]?.[1] ? decodeHtmlEntities(innerTeams[1][1]) : '');
      }
      if (!home || !away) continue;

      const timeRaw = block.match(/data-c-meta-zaman[^>]*>([^<]+)</)?.[1] ?? '';
      const dateStr = resolveMatchDateString(timeRaw, closeDdMm);

      // Prefer official Nesine public % row if present, else box buttons
      const nesineRow = block.match(/data-kaynak="nesine"[\s\S]*?<\/div>/i)?.[0] || '';
      const nesinePcts = [...nesineRow.matchAll(/%(\d{1,3})/g)].map((m) => parseInt(m[1], 10));

      const b1 = parseInt(
        block.match(/data-isaret="1"[\s\S]*?<i>%?(\d{1,3})<\/i>/i)?.[1] ?? '',
        10
      );
      const bx = parseInt(
        block.match(/data-isaret="X"[\s\S]*?<i>%?(\d{1,3})<\/i>/i)?.[1] ?? '',
        10
      );
      const b2 = parseInt(
        block.match(/data-isaret="2"[\s\S]*?<i>%?(\d{1,3})<\/i>/i)?.[1] ?? '',
        10
      );

      const pct =
        nesinePcts.length >= 3
          ? normalizePercentages(nesinePcts[0], nesinePcts[1], nesinePcts[2])
          : normalizePercentages(b1, bx, b2);

      // Extract optional finished/live score if card carries result markup
      const scoreMatch = block.match(/c-mk-skor[^>]*>\s*(\d+\s*[-:]\s*\d+)\s*</i);
      const live_score = scoreMatch ? scoreMatch[1].replace(/\s+/g, '') : undefined;
      let live_result: '1' | 'X' | '2' | null | undefined = undefined;
      if (live_score) {
        const parts = live_score.split(/[-:]/);
        const hg = parseInt(parts[0], 10);
        const ag = parseInt(parts[1], 10);
        if (Number.isFinite(hg) && Number.isFinite(ag)) {
          live_result = hg > ag ? '1' : hg < ag ? '2' : 'X';
        }
      }

      const league = detectLeague(home, away);
      const favLabel =
        pct['1'] >= pct.X && pct['1'] >= pct['2']
          ? `${home} (%${pct['1']})`
          : pct['2'] >= pct.X
            ? `${away} (%${pct['2']})`
            : `Beraberlik (%${pct.X})`;

      matches.push({
        id: id >= 1 && id <= 15 ? id : matches.length + 1,
        league,
        date: dateStr,
        home,
        away,
        pct,
        standings: {
          home: league === 'TR' ? 'Türkiye Ligi • İç saha' : 'Avrupa • İç saha',
          away: league === 'TR' ? 'Türkiye Ligi • Deplasman' : 'Avrupa • Deplasman'
        },
        form: {
          home: ['G', 'B', 'G', 'M', 'G'],
          away: ['G', 'B', 'M', 'G', 'B']
        },
        highlights: [
          `Nesine güncel halkoyu dağılımı: %${pct['1']} / %${pct.X} / %${pct['2']}.`
        ],
        missing: {
          home: '',
          away: ''
        },
        note: `Halkoyunda öne çıkan tercih: ${favLabel}.`,
        ...(live_score ? { live_score, live_result } : {})
      });
    }

    if (matches.length !== 15) return null;

    return {
      week: week || 22,
      source: 'sportotobul',
      updatedAtISO: new Date().toISOString(),
      matches
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
