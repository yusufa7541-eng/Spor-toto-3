export function normalizeText(raw: string): string {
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

export function normalizeTeamName(raw: string): string {
  return normalizeText(raw)
    .replace(/\b(fc|cf|sc|ac|as|rc|rb|fk|sk|sv|afc|bsc|1907|lizbon|cp)\b/g, ' ')
    .replace(/\bb\.\s*/g, 'borussia ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function teamMatchScore(target: string, candidate: string): number {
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
    genclerbirligi: ['genclerbirligi sk', 'natura dunyasi genclerbirligi'],
    ankaragucu: ['mke ankaragucu'],
    pendikspor: ['siltas yapi pendikspor', 'siltaş yapi pendikspor'],
    kocaelispor: ['kocaelispor'],
    amed: ['amedspor', 'amed sk', 'amed sportif faaliyetler'],
    corum: ['corum fk', 'arca corum fk', 'corumspor'],
    erzurumspor: ['erzurumspor fk', 'buyuksehir belediye erzurumspor'],
    marseille: ['marsilya', 'olympique marseille', 'olympique de marseille'],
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

export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .trim();
}

export function normalizePlayerName(name: string): string {
  return normalizeText(name).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}
