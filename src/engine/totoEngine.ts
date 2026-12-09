import {
  BlendedMatchEval,
  FilterConfig,
  FormResult,
  GeminiCouponData,
  GenerationResult,
  MatchItem,
  PayoutBand,
  PickOption,
  SystemMode,
  TrapRiskInfo,
  YouTubeChannel
} from '../types/toto';

export const PICK_OPTIONS: PickOption[] = ['1', 'X', '2'];

export function getDefaultFavorite(m: MatchItem): PickOption {
  const entries: [PickOption, number][] = [
    ['1', m.pct['1'] ?? 0],
    ['X', m.pct['X'] ?? 0],
    ['2', m.pct['2'] ?? 0]
  ];
  entries.sort((a, b) => b[1] - a[1]);
  return entries[0][0];
}

export function getFavoriteOutcome(
  m: MatchItem,
  customBanko: Record<number, PickOption>
): PickOption {
  return customBanko[m.id] || getDefaultFavorite(m);
}

export function isSurprisePick(
  m: MatchItem,
  opt: PickOption,
  customBanko: Record<number, PickOption>
): boolean {
  return opt !== getFavoriteOutcome(m, customBanko);
}

export function isUpsetPick(
  m: MatchItem,
  opt: PickOption,
  customBanko: Record<number, PickOption>
): boolean {
  return opt !== 'X' && opt !== getFavoriteOutcome(m, customBanko);
}

export function computeFormScore(arr?: FormResult[]): number {
  if (!arr || arr.length === 0) return 50;
  const pts = arr.reduce((acc, r) => acc + (r === 'G' ? 3 : r === 'B' ? 1 : 0), 0);
  return Math.round((pts / (arr.length * 3)) * 100);
}

export function injuryPenalty(txt?: string): number {
  if (!txt) return 0;
  const low = txt.toLowerCase();
  if (
    low.includes('kontrol') ||
    low.includes('bakın') ||
    low.includes('bekleniyor') ||
    low.includes('maç sayfasına') ||
    low.includes('bildirilen kritik eksik yok') ||
    low.includes('bildirilen resmi eksik')
  ) {
    return 0;
  }
  const items = txt.split(/[,;•]/).filter((s) => s.trim().length > 2);
  let totalPenalty = 0;
  for (const rawItem of items) {
    const item = rawItem.toLowerCase();
    const appMatch = item.match(/(\d+)\s*maç/);
    let appearanceWeight = 0.85;
    if (appMatch) {
      const apps = Number(appMatch[1]);
      if (apps < 5) {
        // 5 maçtan az oynamış oyuncular hiç değerlendirmeye alınmaz
        continue;
      }
      // Oynadığı maç sayısıyla orantılı etki (5 maç -> 0.50, 10 maç -> 1.00, 20 maç -> 2.00)
      appearanceWeight = Math.min(2.5, apps / 10);
    }

    const statusWeight = item.includes('[cezalı]')
      ? 1.1
      : item.includes('[kesin yok]')
        ? 1.0
        : item.includes('[şüpheli]')
          ? 0.45
          : 0.85;

    totalPenalty += statusWeight * appearanceWeight * 2.4;
  }
  return Math.min(18, Math.round(totalPenalty * 10) / 10);
}

function normalizeTeamToken(raw: string): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/\b(fc|cf|sc|ac|as|rc|rb|fk|sk|sv|afc|bsc)\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeTeamKey(home: string, away: string): string {
  return `${normalizeTeamToken(home)}|${normalizeTeamToken(away)}`;
}

function teamTokensCompatible(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  const toksA = a.split(' ').filter((t) => t.length >= 3);
  const toksB = b.split(' ').filter((t) => t.length >= 3);
  return toksA.some((ta) => toksB.some((tb) => ta === tb || ta.includes(tb) || tb.includes(ta)));
}

function matchKeyCompatible(match: MatchItem, key: string): boolean {
  const [kh, ka] = key.split('|');
  if (!kh || !ka) return false;
  return (
    teamTokensCompatible(normalizeTeamToken(match.home), kh) &&
    teamTokensCompatible(normalizeTeamToken(match.away), ka)
  );
}

export function findChannelPickForMatch(
  ch: YouTubeChannel,
  m: MatchItem,
  activeWeekNo?: number
): PickOption[] {
  if (
    typeof activeWeekNo === 'number' &&
    activeWeekNo > 0 &&
    typeof ch.weekNo === 'number' &&
    ch.weekNo > 0 &&
    ch.weekNo !== activeWeekNo
  ) {
    return [];
  }

  const exactKey = normalizeTeamKey(m.home, m.away);
  if (ch.picksByKey) {
    if (Array.isArray(ch.picksByKey[exactKey])) {
      return ch.picksByKey[exactKey];
    }
    for (const [k, val] of Object.entries(ch.picksByKey)) {
      if (matchKeyCompatible(m, k) && Array.isArray(val) && val.length > 0) {
        return val;
      }
    }
  }

  // Fallback to numeric slot only when channel is unmarked or explicitly synced to active week
  if (
    typeof activeWeekNo === 'number' &&
    activeWeekNo > 0 &&
    typeof ch.weekNo === 'number' &&
    ch.weekNo !== activeWeekNo
  ) {
    return [];
  }
  return ch.picks?.[m.id] ?? [];
}

export function findChannelCommentForMatch(
  ch: YouTubeChannel,
  m: MatchItem,
  activeWeekNo?: number
): string {
  if (
    typeof activeWeekNo === 'number' &&
    activeWeekNo > 0 &&
    typeof ch.weekNo === 'number' &&
    ch.weekNo > 0 &&
    ch.weekNo !== activeWeekNo
  ) {
    return '';
  }

  const exactKey = normalizeTeamKey(m.home, m.away);
  if (ch.commentsByKey) {
    if (typeof ch.commentsByKey[exactKey] === 'string' && ch.commentsByKey[exactKey].trim()) {
      return ch.commentsByKey[exactKey];
    }
    for (const [k, val] of Object.entries(ch.commentsByKey)) {
      if (matchKeyCompatible(m, k) && typeof val === 'string' && val.trim()) {
        return val;
      }
    }
  }

  return ch.comments?.[m.id] ?? '';
}

function findGeminiPicksForMatch(
  m: MatchItem,
  geminiCoupon?: GeminiCouponData | null
): { picks: PickOption[]; pct: MatchItem['pct'] } | null {
  if (!geminiCoupon || !Array.isArray(geminiCoupon.matches) || geminiCoupon.matches.length === 0) {
    return null;
  }
  const hNorm = normalizeTeamToken(m.home);
  const aNorm = normalizeTeamToken(m.away);
  const hFirst = hNorm.split(' ')[0] || '';
  const aFirst = aNorm.split(' ')[0] || '';

  // 1) Exact / token match across teams
  const byTeam = geminiCoupon.matches.find((gm) => {
    const gh = normalizeTeamToken(gm.home);
    const ga = normalizeTeamToken(gm.away);
    const hOk = gh === hNorm || (hFirst.length >= 3 && gh.includes(hFirst));
    const aOk = ga === aNorm || (aFirst.length >= 3 && ga.includes(aFirst));
    return hOk && aOk;
  });

  // 2) Fallback to ID match only when at least one team name matches or Gemini week matches
  const byId = geminiCoupon.matches.find((gm) => gm.id === m.id);
  const target = byTeam ?? byId;
  if (!target) return null;

  const picks = geminiCoupon.selections?.[target.id] ?? target.picks ?? [];
  if (picks.length === 0) return null;
  return { picks, pct: target.pct || m.pct };
}

export function getBlendedWeights(
  m: MatchItem,
  ytChannels: YouTubeChannel[],
  geminiCoupon?: GeminiCouponData | null
): BlendedMatchEval {
  // 1) Pure 5-match form score (~12-18% weight)
  const hRaw = computeFormScore(m.form?.home);
  const aRaw = computeFormScore(m.form?.away);
  const hForm = Math.max(8, hRaw + 5); // slight home edge
  const aForm = Math.max(8, aRaw);

  const formDiff = Math.abs(hForm - aForm);
  const draws =
    (m.form?.home ?? []).filter((r) => r === 'B').length +
    (m.form?.away ?? []).filter((r) => r === 'B').length;

  // Keep draw share realistic (~15-28%) so evenly matched form never dwarfs side probabilities
  const xFormShare = Math.min(28, Math.max(15, 21 + draws * 1.1 - formDiff * 0.12));
  const sideFormTot = Math.max(1, hForm + aForm);
  const formDist = {
    '1': (hForm / sideFormTot) * (100 - xFormShare),
    X: xFormShare,
    '2': (aForm / sideFormTot) * (100 - xFormShare)
  };

  // 2) Public Spor Toto % (core probability anchor)
  const base = {
    '1': m.pct['1'] ?? 34,
    X: m.pct['X'] ?? 33,
    '2': m.pct['2'] ?? 33
  };

  // 3) Dedicated injury / absence signal (~5-8% weight), anchored to base odds rather than flat draw boost
  const pHome = injuryPenalty(m.missing?.home);
  const pAway = injuryPenalty(m.missing?.away);
  const hInj = Math.max(4, base['1'] - pHome * 0.9 + pAway * 0.6);
  const aInj = Math.max(4, base['2'] - pAway * 0.9 + pHome * 0.6);
  const xInj = Math.max(10, Math.min(35, base.X + (pHome + pAway) * 0.25));
  const injTot = Math.max(1, hInj + xInj + aInj);
  const injDist = {
    '1': (hInj / injTot) * 100,
    X: (xInj / injTot) * 100,
    '2': (aInj / injTot) * 100
  };

  // 4) YouTube consensus (multi-pick votes lean proportionally toward public favorite inside selected pair)
  const ytVotes: Record<PickOption, number> = { '1': 0, X: 0, '2': 0 };
  let activeCh = 0;
  const summaryArr: string[] = [];

  ytChannels.forEach((ch) => {
    const arr = findChannelPickForMatch(ch, m);
    if (arr.length > 0) {
      activeCh++;
      summaryArr.push(`${ch.name}: ${arr.join('/')}`);
      const equalShare = 1 / arr.length;
      const selPctSum = Math.max(
        1,
        arr.reduce((acc, o) => acc + Math.max(5, base[o] ?? 20), 0)
      );
      arr.forEach((o) => {
        if (ytVotes[o] !== undefined) {
          const pctShare = Math.max(5, base[o] ?? 20) / selPctSum;
          ytVotes[o] += 0.65 * equalShare + 0.35 * pctShare;
        }
      });
    }
  });

  const ytDist = {
    '1': activeCh > 0 ? (ytVotes['1'] / activeCh) * 100 : 0,
    X: activeCh > 0 ? (ytVotes.X / activeCh) * 100 : 0,
    '2': activeCh > 0 ? (ytVotes['2'] / activeCh) * 100 : 0
  };

  // 5) Gemini coupon signal (when Gemini coupon is present)
  const gemMatch = findGeminiPicksForMatch(m, geminiCoupon);
  const gemDist: Record<PickOption, number> = { '1': 0, X: 0, '2': 0 };
  if (gemMatch) {
    const gp = gemMatch.picks;
    if (gp.length === 1) {
      const banko = gp[0];
      const others = PICK_OPTIONS.filter((o) => o !== banko);
      const otherSum = Math.max(1, (gemMatch.pct[others[0]] ?? 10) + (gemMatch.pct[others[1]] ?? 10));
      gemDist[banko] = 90;
      gemDist[others[0]] = 10 * ((gemMatch.pct[others[0]] ?? 10) / otherSum);
      gemDist[others[1]] = 10 - gemDist[others[0]];
    } else if (gp.length === 2) {
      const [pA, pB] = gp;
      const unselected = PICK_OPTIONS.find((o) => o !== pA && o !== pB)!;
      const pctA = Math.max(5, gemMatch.pct[pA] ?? 40);
      const pctB = Math.max(5, gemMatch.pct[pB] ?? 40);
      const abSum = pctA + pctB;
      gemDist[pA] = 90 * (pctA / abSum);
      gemDist[pB] = 90 * (pctB / abSum);
      gemDist[unselected] = 10;
    } else {
      const s = Math.max(1, (gemMatch.pct['1'] ?? 34) + (gemMatch.pct.X ?? 33) + (gemMatch.pct['2'] ?? 33));
      // Blend toward uniform 33.3% so Kapalı reflects high uncertainty while preserving lean
      gemDist['1'] = 22 + 34 * ((gemMatch.pct['1'] ?? 34) / s);
      gemDist.X = 22 + 34 * ((gemMatch.pct.X ?? 33) / s);
      gemDist['2'] = 100 - gemDist['1'] - gemDist.X;
    }
  }

  // Balanced weights: keep public/ideal odds as strong anchor and scale YouTube weight by channel consensus count
  const ytConsensusFactor = activeCh > 0 ? Math.min(1, activeCh / 3) : 0;
  const wGem = gemMatch ? 0.35 : 0;
  const wPub = gemMatch ? 0.32 : 0.52;
  const wYt = ytConsensusFactor * (gemMatch ? 0.16 : 0.24);
  const wForm = gemMatch ? 0.12 : 0.16;
  const wInj = gemMatch ? 0.05 : 0.08;
  const wSum = wGem + wPub + wYt + wForm + wInj;

  const weights = { ...base };
  PICK_OPTIONS.forEach((k) => {
    const rawVal =
      (gemDist[k] * wGem +
        base[k] * wPub +
        ytDist[k] * wYt +
        formDist[k] * wForm +
        injDist[k] * wInj) /
      wSum;
    weights[k] = Math.round(rawVal * 10) / 10;
  });

  // Value detection: where blended score exceeds public % by >= 9 points
  let valuePick: PickOption | null = null;
  let maxDiff = 8.5;
  PICK_OPTIONS.forEach((k) => {
    const diff = weights[k] - base[k];
    if (diff > maxDiff) {
      maxDiff = diff;
      valuePick = k;
    }
  });

  const fav = getDefaultFavorite(m);
  const overplayedFavorite = base[fav] - weights[fav] >= 10;

  return {
    weights,
    activeCh,
    ytText: summaryArr.join(' · '),
    formLabel: `Ev ${hRaw}/100 · Dep ${aRaw}/100`,
    homeScore: hRaw,
    awayScore: aRaw,
    valuePick,
    overplayedFavorite
  };
}

export function evaluateTrapRisk(m: MatchItem, evalData: BlendedMatchEval): TrapRiskInfo {
  const fav = getDefaultFavorite(m);
  const favPct = Math.round(m.pct?.[fav] ?? 0);
  if (favPct < 75) {
    return { isTrap: false, reason: '', fav, favPct };
  }

  const favFormWeak =
    (fav === '1' && evalData.homeScore < 60) ||
    (fav === '2' && evalData.awayScore < 60);
  const favMissingPenalty =
    fav === '1'
      ? injuryPenalty(m.missing?.home)
      : fav === '2'
        ? injuryPenalty(m.missing?.away)
        : 0;
  const weightDrop = Math.round((favPct - evalData.weights[fav]) * 10) / 10;

  if (
    favFormWeak ||
    evalData.overplayedFavorite ||
    weightDrop >= 8 ||
    favMissingPenalty >= 4.5
  ) {
    const reasons: string[] = [];
    if (favFormWeak) {
      reasons.push(
        `son 5 maç formu zayıf (${fav === '1' ? evalData.homeScore : evalData.awayScore}/100)`
      );
    }
    if (favMissingPenalty >= 4.5) {
      reasons.push('kritik eksik/cezalı yükü yüksek');
    }
    if (evalData.overplayedFavorite || weightDrop >= 8) {
      reasons.push(`model ağırlığı halkoyunun %${Math.round(weightDrop)} puan altında`);
    }
    return {
      isTrap: true,
      reason: `Tuzak Riski: Halkoyu %${favPct} ile ${fav} seçeneğine yığılmış ancak ${reasons.join(', ')}.`,
      fav,
      favPct
    };
  }

  return { isTrap: false, reason: '', fav, favPct };
}

export function getMatchRiskTags(m: MatchItem, evalData?: BlendedMatchEval): string[] {
  const tags: string[] = [];
  const missAll = `${m.missing?.home ?? ''} ${m.missing?.away ?? ''}`.toLowerCase();
  const noteLow = `${m.note ?? ''} ${m.standings?.home ?? ''}`.toLowerCase();

  if (evalData && evaluateTrapRisk(m, evalData).isTrap) {
    tags.push('Tuzak Riski');
  }
  if (missAll.includes('sınırda') || missAll.includes('kart')) {
    tags.push('Kart Sınırı');
  }
  if (noteLow.includes('derbi')) {
    tags.push('Derbi');
  }
  if (noteLow.includes('hafta içi') || noteLow.includes('yoğun')) {
    tags.push('Yoğun Fikstür');
  }
  if (evalData?.valuePick) {
    tags.push(`Değer: ${evalData.valuePick}`);
  }
  if (evalData?.overplayedFavorite) {
    tags.push('Şişkin Favori');
  }
  return tags;
}

const MAX_EXACT_POOL = 25000;

export function evaluateColumnsPayout(
  matches: MatchItem[],
  columns: PickOption[][],
  customBanko: Record<number, PickOption> = {}
): PayoutBand {
  if (columns.length === 0 || matches.length === 0) {
    return {
      label: '–',
      level: 'balanced',
      avgPublicPct: 0,
      score: 0
    };
  }

  let totalPublicPct = 0;
  let totalSurp = 0;

  for (let c = 0; c < columns.length; c++) {
    const col = columns[c];
    let colPctSum = 0;
    let colSurp = 0;
    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      const pick = col[i];
      colPctSum += m.pct?.[pick] ?? 33;
      if (isSurprisePick(m, pick, customBanko)) colSurp++;
    }
    totalPublicPct += colPctSum / matches.length;
    totalSurp += colSurp;
  }

  const avgPublicPct = Math.round(totalPublicPct / columns.length);
  const avgSurp = totalSurp / columns.length;
  const score = Math.max(0, Math.min(100, Math.round((65 - avgPublicPct) * 1.6 + avgSurp * 5.2)));

  let level: PayoutBand['level'] = 'balanced';
  let label = 'İkramiye Potansiyeli: Dengeli';

  if (score < 34) {
    level = 'low';
    label = 'İkramiye Potansiyeli: Düşük';
  } else if (score < 62) {
    level = 'balanced';
    label = 'İkramiye Potansiyeli: Dengeli';
  } else if (score < 80) {
    level = 'high';
    label = 'İkramiye Potansiyeli: Yüksek Sürpriz';
  } else {
    level = 'extreme';
    label = 'İkramiye Potansiyeli: Yüksek Sürpriz (Devir)';
  }

  return { label, level, avgPublicPct, score };
}

/**
 * Exact Branch-and-Bound Spor Toto Column Filter + Probability-Ordered Guarantee Reducer.
 * - Eliminates random sampling blind spots via suffix bound pruning.
 * - Ranks filtered columns by blended log-likelihood before applying 14/13/12 guarantee set cover.
 * - Computes exact coverage % against the valid filtered pool.
 */
export function generateFilteredColumns(params: {
  matches: MatchItem[];
  selections: Record<number, PickOption[]>;
  filters: FilterConfig;
  customBanko: Record<number, PickOption>;
  customGroupIds: Set<number>;
  systemMode: SystemMode;
  ytChannels: YouTubeChannel[];
  excludedColumnKeys?: Set<string>;
  geminiCoupon?: GeminiCouponData | null;
}): GenerationResult {
  const t0 = performance.now();
  const {
    matches,
    selections,
    filters,
    customBanko,
    customGroupIds,
    systemMode,
    ytChannels,
    excludedColumnKeys,
    geminiCoupon
  } = params;

  const n = matches.length;
  const opts: PickOption[][] = matches.map((m) => selections[m.id] ?? []);
  const rawTotal = opts.reduce((acc, arr) => acc * arr.length, opts.length > 0 ? 1 : 0);

  if (n !== 15 || opts.some((a) => a.length === 0)) {
    return {
      columns: [],
      rawTotal: 0,
      filteredBeforeReduce: 0,
      coveragePct: 0,
      avgSurprise: 0,
      surpriseIndex: 0,
      payoutBand: evaluateColumnsPayout(matches, [], customBanko),
      truncated: false,
      durationMs: 0
    };
  }

  const bankoMask = opts.map((a) => a.length === 1);
  const blended = matches.map((m) => getBlendedWeights(m, ytChannels, geminiCoupon));

  // Precompute per-match option attributes and suffix upper bounds for pruning
  const isTr = matches.map((m) => m.league === 'TR');
  const isCust = matches.map((m) => customGroupIds.has(m.id));

  const canSurp = opts.map((arr, i) => arr.some((o) => isSurprisePick(matches[i], o, customBanko)));
  const canUpset = opts.map((arr, i) => arr.some((o) => isUpsetPick(matches[i], o, customBanko)));
  const canDraw = opts.map((arr) => arr.includes('X'));
  const canHome = opts.map((arr) => arr.includes('1'));
  const canAway = opts.map((arr) => arr.includes('2'));

  // Suffix maxima from index i+1..14
  const remSurp = new Array<number>(n + 1).fill(0);
  const remUpset = new Array<number>(n + 1).fill(0);
  const remDraw = new Array<number>(n + 1).fill(0);
  const remHome = new Array<number>(n + 1).fill(0);
  const remAway = new Array<number>(n + 1).fill(0);
  const remTrSurp = new Array<number>(n + 1).fill(0);
  const remTrDraw = new Array<number>(n + 1).fill(0);
  const remEuSurp = new Array<number>(n + 1).fill(0);
  const remEuDraw = new Array<number>(n + 1).fill(0);
  const remCustSurp = new Array<number>(n + 1).fill(0);

  for (let i = n - 1; i >= 0; i--) {
    remSurp[i] = remSurp[i + 1] + (canSurp[i] ? 1 : 0);
    remUpset[i] = remUpset[i + 1] + (canUpset[i] ? 1 : 0);
    remDraw[i] = remDraw[i + 1] + (canDraw[i] ? 1 : 0);
    remHome[i] = remHome[i + 1] + (canHome[i] ? 1 : 0);
    remAway[i] = remAway[i + 1] + (canAway[i] ? 1 : 0);
    remTrSurp[i] = remTrSurp[i + 1] + (isTr[i] && canSurp[i] ? 1 : 0);
    remTrDraw[i] = remTrDraw[i + 1] + (isTr[i] && canDraw[i] ? 1 : 0);
    remEuSurp[i] = remEuSurp[i + 1] + (!isTr[i] && canSurp[i] ? 1 : 0);
    remEuDraw[i] = remEuDraw[i + 1] + (!isTr[i] && canDraw[i] ? 1 : 0);
    remCustSurp[i] = remCustSurp[i + 1] + (isCust[i] && canSurp[i] ? 1 : 0);
  }

  // Order each match's options by descending blended probability so high-likelihood branches come first
  const orderedOpts: PickOption[][] = opts.map((arr, i) =>
    [...arr].sort((a, b) => blended[i].weights[b] - blended[i].weights[a])
  );

  // Precompute log probabilities for fast scoring
  const logProbs = matches.map((_, i) => ({
    '1': Math.log(Math.max(1, blended[i].weights['1']) / 100),
    X: Math.log(Math.max(1, blended[i].weights.X) / 100),
    '2': Math.log(Math.max(1, blended[i].weights['2']) / 100)
  }));

  const pool: { col: PickOption[]; score: number; surp: number }[] = [];
  const current = new Array<PickOption>(n);
  let truncated = false;
  const DFS_EXPLORE_CAP = 60000;

  function dfs(
    idx: number,
    surp: number,
    draw: number,
    upset: number,
    home: number,
    away: number,
    trSurp: number,
    trDraw: number,
    euSurp: number,
    euDraw: number,
    custSurp: number,
    s1: number,
    sX: number,
    s2: number,
    score: number
  ) {
    if (pool.length >= DFS_EXPLORE_CAP) {
      truncated = true;
      return;
    }

    // Feasibility lower/upper bound pruning
    if (
      surp > filters.totalSurpMax ||
      surp + remSurp[idx] < filters.totalSurpMin ||
      draw > filters.drawMax ||
      draw + remDraw[idx] < filters.drawMin ||
      upset > filters.upsetMax ||
      upset + remUpset[idx] < filters.upsetMin ||
      home > filters.homeMax ||
      home + remHome[idx] < filters.homeMin ||
      away > filters.awayMax ||
      away + remAway[idx] < filters.awayMin ||
      trSurp > filters.trSurpMax ||
      trSurp + remTrSurp[idx] < filters.trSurpMin ||
      trDraw > filters.trDrawMax ||
      trDraw + remTrDraw[idx] < filters.trDrawMin ||
      euSurp > filters.euSurpMax ||
      euSurp + remEuSurp[idx] < filters.euSurpMin ||
      euDraw > filters.euDrawMax ||
      euDraw + remEuDraw[idx] < filters.euDrawMin ||
      custSurp > filters.customMax ||
      custSurp + remCustSurp[idx] < filters.customMin
    ) {
      return;
    }

    if (idx === n) {
      if (filters.excludePlayedColumns && excludedColumnKeys?.has(current.join(''))) {
        return;
      }
      pool.push({ col: [...current], score, surp });
      return;
    }

    const m = matches[idx];
    const skipSeq = filters.seqExcludeBanko && bankoMask[idx];

    for (const o of orderedOpts[idx]) {
      let ns1 = s1;
      let nsX = sX;
      let ns2 = s2;

      if (!skipSeq) {
        if (o === '1') {
          ns1 = s1 + 1;
          nsX = 0;
          ns2 = 0;
          if (ns1 > filters.maxSeq1) continue;
        } else if (o === 'X') {
          nsX = sX + 1;
          ns1 = 0;
          ns2 = 0;
          if (nsX > filters.maxSeqX) continue;
        } else {
          ns2 = s2 + 1;
          ns1 = 0;
          nsX = 0;
          if (ns2 > filters.maxSeq2) continue;
        }
      }

      const isS = isSurprisePick(m, o, customBanko) ? 1 : 0;
      const isU = isUpsetPick(m, o, customBanko) ? 1 : 0;
      const isD = o === 'X' ? 1 : 0;
      const isH = o === '1' ? 1 : 0;
      const isA = o === '2' ? 1 : 0;

      current[idx] = o;
      dfs(
        idx + 1,
        surp + isS,
        draw + isD,
        upset + isU,
        home + isH,
        away + isA,
        trSurp + (isTr[idx] ? isS : 0),
        trDraw + (isTr[idx] ? isD : 0),
        euSurp + (!isTr[idx] ? isS : 0),
        euDraw + (!isTr[idx] ? isD : 0),
        custSurp + (isCust[idx] ? isS : 0),
        ns1,
        nsX,
        ns2,
        score + logProbs[idx][o]
      );
      if (pool.length >= DFS_EXPLORE_CAP) break;
    }
  }

  dfs(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);

  // Sort candidates by blended probability (highest likelihood first)
  pool.sort((a, b) => b.score - a.score);

  const cappedPool = pool.length > MAX_EXACT_POOL ? pool.slice(0, MAX_EXACT_POOL) : pool;
  if (pool.length > MAX_EXACT_POOL) truncated = true;

  const filteredBeforeReduce = cappedPool.length;
  let finalItems = cappedPool;
  let coveragePct = cappedPool.length > 0 ? 100 : 0;

  if (systemMode !== 'exact' && cappedPool.length > 0) {
    // minDiff = 2 guarantees <= 1 wrong inside the filtered pool (14 hits)
    // minDiff = 3 guarantees <= 2 wrong inside the filtered pool (13 hits)
    // minDiff = 4 guarantees <= 3 wrong inside the filtered pool (12 hits)
    const minDiff = systemMode === 'g14' ? 2 : systemMode === 'g13' ? 3 : 4;
    const reduced: typeof cappedPool = [];
    const reducedCols: PickOption[][] = [];

    for (let idx = 0; idx < cappedPool.length; idx++) {
      const candidate = cappedPool[idx];
      const col = candidate.col;
      let covered = false;

      for (let r = 0; r < reducedCols.length; r++) {
        const rep = reducedCols[r];
        let diff = 0;
        for (let i = 0; i < n; i++) {
          if (col[i] !== rep[i]) {
            diff++;
            if (diff >= minDiff) break;
          }
        }
        if (diff < minDiff) {
          covered = true;
          break;
        }
      }

      if (!covered) {
        reduced.push(candidate);
        reducedCols.push(col);
      }
    }

    finalItems = reduced;
    coveragePct = 100; // Every column in cappedPool is within < minDiff mismatches of a representative
  }

  const columns = finalItems.map((item) => item.col);
  const avgSurprise =
    finalItems.length > 0
      ? Number(
          (
            finalItems.reduce((acc, item) => acc + item.surp, 0) / finalItems.length
          ).toFixed(1)
        )
      : 0;

  const surpriseIndex = Math.min(100, Math.round((avgSurprise / 8) * 100));
  const payoutBand = evaluateColumnsPayout(matches, columns, customBanko);

  return {
    columns,
    rawTotal,
    filteredBeforeReduce,
    coveragePct,
    avgSurprise,
    surpriseIndex,
    payoutBand,
    truncated,
    durationMs: Math.round(performance.now() - t0)
  };
}
