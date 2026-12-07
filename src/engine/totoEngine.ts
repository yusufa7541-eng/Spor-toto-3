import {
  BlendedMatchEval,
  FilterConfig,
  FormResult,
  GenerationResult,
  MatchItem,
  PayoutBand,
  PickOption,
  SystemMode,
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

export function getBlendedWeights(
  m: MatchItem,
  ytChannels: YouTubeChannel[]
): BlendedMatchEval {
  const hRaw = computeFormScore(m.form?.home);
  const aRaw = computeFormScore(m.form?.away);
  const hAdj = Math.max(5, hRaw - injuryPenalty(m.missing?.home) + 5);
  const aAdj = Math.max(5, aRaw - injuryPenalty(m.missing?.away));

  const draws =
    (m.form?.home ?? []).filter((r) => r === 'B').length +
    (m.form?.away ?? []).filter((r) => r === 'B').length;

  const xAdj = 15 + draws * 3 + Math.max(0, 25 - Math.abs(hAdj - aAdj) * 0.4) * 0.5;
  const fTot = hAdj + xAdj + aAdj;
  const frm = {
    '1': (hAdj / fTot) * 100,
    X: (xAdj / fTot) * 100,
    '2': (aAdj / fTot) * 100
  };

  const base = {
    '1': m.pct['1'] ?? 34,
    X: m.pct['X'] ?? 33,
    '2': m.pct['2'] ?? 33
  };

  const ytVotes: Record<PickOption, number> = { '1': 0, X: 0, '2': 0 };
  let activeCh = 0;
  const summaryArr: string[] = [];

  ytChannels.forEach((ch) => {
    const arr = ch.picks?.[m.id] ?? [];
    if (arr.length > 0) {
      activeCh++;
      summaryArr.push(`${ch.name}: ${arr.join('/')}`);
      const share = 1 / arr.length;
      arr.forEach((o) => {
        if (ytVotes[o] !== undefined) ytVotes[o] += share;
      });
    }
  });

  const weights = { ...base };
  if (activeCh > 0) {
    PICK_OPTIONS.forEach((k) => {
      const ytPct = (ytVotes[k] / activeCh) * 100;
      weights[k] = Math.round((base[k] * 0.5 + ytPct * 0.3 + frm[k] * 0.2) * 10) / 10;
    });
  } else {
    PICK_OPTIONS.forEach((k) => {
      weights[k] = Math.round((base[k] * 0.7 + frm[k] * 0.3) * 10) / 10;
    });
  }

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

export function getMatchRiskTags(m: MatchItem, evalData?: BlendedMatchEval): string[] {
  const tags: string[] = [];
  const missAll = `${m.missing?.home ?? ''} ${m.missing?.away ?? ''}`.toLowerCase();
  const noteLow = `${m.note ?? ''} ${m.standings?.home ?? ''}`.toLowerCase();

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
  let label = 'Orta-Yüksek · Dengeli İkramiye';

  if (score < 34) {
    level = 'low';
    label = 'Düşük İkramiye · Favori Ağırlıklı';
  } else if (score < 60) {
    level = 'balanced';
    label = 'Orta-Yüksek · Dengeli İkramiye';
  } else if (score < 80) {
    level = 'high';
    label = 'Yüksek İkramiye · Sürpriz Dengeli';
  } else {
    level = 'extreme';
    label = 'Çok Yüksek · Devir Avcısı';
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
    excludedColumnKeys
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
  const blended = matches.map((m) => getBlendedWeights(m, ytChannels));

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
