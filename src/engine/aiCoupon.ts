import { createDefaultFilters } from '../data/initialWeek21';
import {
  AiCouponData,
  AiCouponVariant,
  AiFilterProfile,
  FilterConfig,
  GeminiCouponData,
  GenerationResult,
  MatchItem,
  PickOption,
  SystemMode,
  YouTubeChannel
} from '../types/toto';
import { generateFilteredColumns, getBlendedWeights, PICK_OPTIONS } from './totoEngine';

export interface AiGenerationParams {
  matches: MatchItem[];
  ytChannels: YouTubeChannel[];
  geminiCoupon?: GeminiCouponData | null;
  unitPrice: number;
  minTL: number;
  maxTL: number;
  strategy: 'balanced' | 'safe' | 'contrarian';
  preferredProfile?: AiFilterProfile;
}

interface MatchUncertaintyInfo {
  m: MatchItem;
  top1: [PickOption, number];
  top2: [PickOption, number];
  top3: [PickOption, number];
  entropy: number;
  margin: number;
  uncertainty: number;
  ytSpread: number;
}

const SYSTEM_MODE_LABELS: Record<SystemMode, string> = {
  exact: 'Tam Filtre',
  g14: '14 Garantili',
  g13: '13 Garantili',
  g12: '12 Garantili'
};

function evaluateMatchUncertainties(
  matches: MatchItem[],
  ytChannels: YouTubeChannel[],
  geminiCoupon?: GeminiCouponData | null
): MatchUncertaintyInfo[] {
  return matches.map((m) => {
    const bw = getBlendedWeights(m, ytChannels, geminiCoupon);
    const total = Math.max(1, bw.weights['1'] + bw.weights.X + bw.weights['2']);
    const probs = [bw.weights['1'] / total, bw.weights.X / total, bw.weights['2'] / total];
    const entropy =
      -probs.reduce((acc, p) => (p > 0.001 ? acc + p * Math.log(p) : acc), 0) /
      Math.log(3);

    const sorted = (
      [
        ['1', bw.weights['1']],
        ['X', bw.weights.X],
        ['2', bw.weights['2']]
      ] as [PickOption, number][]
    ).sort((a, b) => b[1] - a[1]);

    const ytDistinct = new Set<PickOption>();
    ytChannels.forEach((ch) => {
      (ch.picks[m.id] ?? []).forEach((o) => ytDistinct.add(o));
    });

    const margin = sorted[0][1] - sorted[1][1];
    const marginFactor = Math.max(0, 1 - margin / 55);
    const ytFactor = ytDistinct.size >= 3 ? 1 : ytDistinct.size === 2 ? 0.5 : 0;
    const uncertainty = Math.round((entropy * 0.6 + marginFactor * 0.3 + ytFactor * 0.1) * 100);

    return {
      m,
      top1: sorted[0],
      top2: sorted[1],
      top3: sorted[2],
      entropy,
      margin,
      uncertainty,
      ytSpread: ytDistinct.size
    };
  });
}

function buildSelectionsFromCounts(
  byUncertainty: MatchUncertaintyInfo[],
  pickCounts: Map<number, 1 | 2 | 3>
): Record<number, PickOption[]> {
  const selections: Record<number, PickOption[]> = {};
  byUncertainty.forEach((item) => {
    const cnt = pickCounts.get(item.m.id) ?? 1;
    const chosen =
      cnt === 3
        ? [item.top1[0], item.top2[0], item.top3[0]]
        : cnt === 2
          ? [item.top1[0], item.top2[0]]
          : [item.top1[0]];
    selections[item.m.id] = PICK_OPTIONS.filter((o) => chosen.includes(o));
  });
  return selections;
}

function scoreBudgetFit(
  cols: number,
  minCols: number,
  maxCols: number,
  targetCols: number,
  rawCount: number
): number {
  if (cols === 0) return 1e9;
  if (cols >= minCols && cols <= maxCols) {
    // Inside budget range: prefer closer to target and slightly wider raw coverage
    return Math.abs(cols - targetCols) * 0.05 - Math.min(0.04, Math.log10(Math.max(1, rawCount)) * 0.008);
  }
  if (cols > maxCols) {
    return 100 + (cols - maxCols);
  }
  return 100 + (minCols - cols);
}

function buildVariantForProfile(params: {
  profile: AiFilterProfile;
  matches: MatchItem[];
  evaluated: MatchUncertaintyInfo[];
  byUncertainty: MatchUncertaintyInfo[];
  ytChannels: YouTubeChannel[];
  geminiCoupon?: GeminiCouponData | null;
  minCols: number;
  maxCols: number;
  targetCols: number;
  strategy: 'balanced' | 'safe' | 'contrarian';
}): AiCouponVariant {
  const {
    profile,
    matches,
    evaluated,
    byUncertainty,
    ytChannels,
    geminiCoupon,
    minCols,
    maxCols,
    targetCols,
    strategy
  } = params;

  const meta: Record<AiFilterProfile, { title: string; subtitle: string; mode: SystemMode }> = {
    wide: {
      title: '1. Geniş Filtre',
      subtitle: '1/X/2 seçimi çok · Sadece filtre (indirgemesiz)',
      mode: 'exact'
    },
    medium: {
      title: '2. Orta Filtre',
      subtitle: 'Dengeli 1/X/2 · Sadece filtre (indirgemesiz)',
      mode: 'exact'
    },
    focused: {
      title: '3. Az Filtre',
      subtitle: '1/X/2 seçimi az · Hafif filtre (indirgemesiz)',
      mode: 'exact'
    },
    g14: {
      title: '4. 14 Garantili',
      subtitle: 'Geniş kapsam + filtreleme + 14 garantili indirgeme',
      mode: 'g14'
    },
    g13: {
      title: '5. 13 Garantili',
      subtitle: 'Çok geniş kapsam + filtreleme + 13 garantili indirgeme',
      mode: 'g13'
    },
    g12: {
      title: '6. 12 Garantili',
      subtitle: 'Maksimum kapsam + filtreleme + 12 garantili indirgeme',
      mode: 'g12'
    }
  };

  const fixedMode: SystemMode = meta[profile].mode;

  // 1) Initial organic pick counts per profile
  const pickCounts = new Map<number, 1 | 2 | 3>();
  byUncertainty.forEach((item) => {
    const topProb = item.top1[1];
    const thirdProb = item.top3[1];

    if (profile === 'g12' || profile === 'g13') {
      if (
        topProb < 49 ||
        (item.entropy >= 0.87 && thirdProb >= 14) ||
        (item.ytSpread === 3 && topProb < 56)
      ) {
        pickCounts.set(item.m.id, 3);
      } else if (topProb < 70 || item.margin < 36 || item.ytSpread >= 2) {
        pickCounts.set(item.m.id, 2);
      } else {
        pickCounts.set(item.m.id, 1);
      }
    } else if (profile === 'g14' || profile === 'wide') {
      if (
        topProb < 44 ||
        (item.entropy >= 0.91 && thirdProb >= 17) ||
        (item.ytSpread === 3 && topProb < 52)
      ) {
        pickCounts.set(item.m.id, 3);
      } else if (topProb < 64 || item.margin < 29 || item.ytSpread >= 2) {
        pickCounts.set(item.m.id, 2);
      } else {
        pickCounts.set(item.m.id, 1);
      }
    } else if (profile === 'medium') {
      if (topProb < 40 || (item.entropy >= 0.94 && thirdProb >= 21)) {
        pickCounts.set(item.m.id, 3);
      } else if (topProb < 57 || item.margin < 22 || (item.ytSpread === 3 && topProb < 62)) {
        pickCounts.set(item.m.id, 2);
      } else {
        pickCounts.set(item.m.id, 1);
      }
    } else {
      if (topProb < 36 && item.entropy >= 0.96 && thirdProb >= 24) {
        pickCounts.set(item.m.id, 3);
      } else if (topProb < 50 || item.margin < 15) {
        pickCounts.set(item.m.id, 2);
      } else {
        pickCounts.set(item.m.id, 1);
      }
    }
  });

  const computeRawFromMap = (map: Map<number, 1 | 2 | 3>) =>
    byUncertainty.reduce((acc, item) => acc * (map.get(item.m.id) ?? 1), 1);

  const rawTargets: Record<AiFilterProfile, { min: number; max: number }> = {
    wide: {
      min: Math.max(targetCols * 4, 144),
      max: Math.max(targetCols * 36, 2048)
    },
    medium: {
      min: Math.max(Math.round(targetCols * 1.8), 64),
      max: Math.max(targetCols * 8, 432)
    },
    focused: {
      min: Math.max(minCols, Math.round(targetCols * 1.05)),
      max: Math.max(maxCols * 2, targetCols * 2, 72)
    },
    g14: {
      min: Math.max(targetCols * 5, 160),
      max: Math.max(targetCols * 42, 2916)
    },
    g13: {
      min: Math.max(targetCols * 14, 480),
      max: Math.max(targetCols * 140, 9000)
    },
    g12: {
      min: Math.max(targetCols * 30, 1200),
      max: Math.max(targetCols * 320, 19683)
    }
  };

  const { min: minDesiredRaw, max: maxSafeRaw } = rawTargets[profile];

  if (profile === 'focused') {
    while (computeRawFromMap(pickCounts) > maxSafeRaw) {
      const downgrade3 = [...byUncertainty]
        .reverse()
        .find((item) => (pickCounts.get(item.m.id) ?? 1) === 3);
      if (downgrade3) {
        pickCounts.set(downgrade3.m.id, 2);
        continue;
      }
      const downgrade2 = [...byUncertainty]
        .reverse()
        .find((item) => (pickCounts.get(item.m.id) ?? 1) === 2);
      if (!downgrade2) break;
      pickCounts.set(downgrade2.m.id, 1);
    }
  }

  while (computeRawFromMap(pickCounts) < minDesiredRaw) {
    const candidate =
      profile === 'focused'
        ? [...byUncertainty].find((item) => (pickCounts.get(item.m.id) ?? 1) === 1) ??
          [...byUncertainty].find((item) => (pickCounts.get(item.m.id) ?? 1) < 3)
        : [...byUncertainty].find((item) => (pickCounts.get(item.m.id) ?? 1) < 3);
    if (!candidate) break;
    const cur = pickCounts.get(candidate.m.id) ?? 1;
    pickCounts.set(candidate.m.id, (cur + 1) as 2 | 3);
  }

  while (computeRawFromMap(pickCounts) > maxSafeRaw) {
    const leastUncertain = [...byUncertainty]
      .reverse()
      .find((item) => (pickCounts.get(item.m.id) ?? 1) > 1);
    if (!leastUncertain) break;
    const cur = pickCounts.get(leastUncertain.m.id) ?? 2;
    pickCounts.set(leastUncertain.m.id, (cur - 1) as 1 | 2);
  }

  // 2) Initial statistical filter bounds per profile
  const baseFilters = createDefaultFilters(matches);
  const trCount = matches.filter((m) => m.league === 'TR').length;
  const euCount = matches.filter((m) => m.league === 'EU').length;

  let expSurp = 0;
  let expDraw = 0;
  let expHome = 0;
  let expAway = 0;

  evaluated.forEach((item) => {
    const w = getBlendedWeights(item.m, ytChannels, geminiCoupon).weights;
    const tot = Math.max(1, w['1'] + w.X + w['2']);
    const p1 = w['1'] / tot;
    const pX = w.X / tot;
    const p2 = w['2'] / tot;
    const fav = Object.entries(item.m.pct).sort((a, b) => b[1] - a[1])[0][0] as PickOption;
    const pFav = fav === '1' ? p1 : fav === 'X' ? pX : p2;
    expSurp += 1 - pFav;
    expDraw += pX;
    expHome += p1;
    expAway += p2;
  });

  const uncertainCluster = new Set(byUncertainty.slice(0, 6).map((x) => x.m.id));
  const clusterMultiCount = byUncertainty
    .slice(0, 6)
    .filter((x) => (pickCounts.get(x.m.id) ?? 1) >= 2).length;

  const shift = strategy === 'safe' ? -1 : strategy === 'contrarian' ? 1.5 : 0;

  let activeFilters: FilterConfig;
  if (profile === 'wide' || profile === 'g14' || profile === 'g13' || profile === 'g12') {
    const surpMin = Math.max(1, Math.round(expSurp - 1.2 + shift));
    const surpMax = Math.min(13, Math.max(surpMin + 2, Math.round(expSurp + 1.4 + shift)));
    const drawMin = Math.max(1, Math.round(expDraw - 1.1 + (strategy === 'contrarian' ? 0.5 : 0)));
    const drawMax = Math.min(8, Math.max(drawMin + 1, Math.round(expDraw + 1.2)));
    const upsetMin = strategy === 'contrarian' ? 1 : 0;
    const upsetMax = strategy === 'safe' ? 2 : strategy === 'contrarian' ? 5 : 3;
    const homeMin = Math.max(2, Math.round(expHome - 2.3));
    const homeMax = Math.min(13, Math.max(homeMin + 3, Math.round(expHome + 2.3)));
    const awayMin = Math.max(1, Math.round(expAway - 2.1));
    const awayMax = Math.min(11, Math.max(awayMin + 3, Math.round(expAway + 2.1)));
    const customMin = Math.min(clusterMultiCount, strategy === 'safe' ? 1 : 2);
    const customMax = Math.min(6, Math.max(customMin + 2, 5));

    activeFilters = {
      ...baseFilters,
      totalSurpMin: surpMin,
      totalSurpMax: surpMax,
      drawMin,
      drawMax,
      upsetMin,
      upsetMax,
      homeMin,
      homeMax,
      awayMin,
      awayMax,
      trSurpMin: trCount >= 4 ? 1 : 0,
      trSurpMax: trCount,
      trDrawMin: 0,
      trDrawMax: Math.max(0, Math.min(trCount, drawMax)),
      euSurpMin: euCount >= 6 ? Math.max(1, Math.round(surpMin * (euCount / 15) - 1)) : 0,
      euSurpMax: euCount,
      euDrawMin: 0,
      euDrawMax: Math.max(0, Math.min(euCount, drawMax)),
      maxSeq1: strategy === 'safe' ? 4 : 3,
      maxSeqX: 2,
      maxSeq2: 3,
      seqExcludeBanko: true,
      customMin,
      customMax
    };
  } else if (profile === 'medium') {
    const surpMin = Math.max(0, Math.round(expSurp - 2.0 + shift));
    const surpMax = Math.min(14, Math.max(surpMin + 3, Math.round(expSurp + 2.0 + shift)));
    const drawMin = Math.max(0, Math.round(expDraw - 1.8));
    const drawMax = Math.min(9, Math.max(drawMin + 2, Math.round(expDraw + 1.8)));
    const upsetMin = 0;
    const upsetMax = strategy === 'safe' ? 3 : strategy === 'contrarian' ? 6 : 4;
    const customMin = Math.min(clusterMultiCount, 1);

    activeFilters = {
      ...baseFilters,
      totalSurpMin: surpMin,
      totalSurpMax: surpMax,
      drawMin,
      drawMax,
      upsetMin,
      upsetMax,
      homeMin: Math.max(0, Math.round(expHome - 3.2)),
      homeMax: Math.min(15, Math.round(expHome + 3.2)),
      awayMin: Math.max(0, Math.round(expAway - 3.2)),
      awayMax: Math.min(15, Math.round(expAway + 3.2)),
      trSurpMin: 0,
      trSurpMax: trCount,
      trDrawMin: 0,
      trDrawMax: trCount,
      euSurpMin: 0,
      euSurpMax: euCount,
      euDrawMin: 0,
      euDrawMax: euCount,
      maxSeq1: 4,
      maxSeqX: 3,
      maxSeq2: 4,
      seqExcludeBanko: true,
      customMin,
      customMax: 6
    };
  } else {
    activeFilters = {
      ...baseFilters,
      totalSurpMin: 0,
      totalSurpMax: 15,
      drawMin: 0,
      drawMax: 10,
      upsetMin: 0,
      upsetMax: strategy === 'safe' ? 4 : 7,
      homeMin: 0,
      homeMax: 15,
      awayMin: 0,
      awayMax: 15,
      trSurpMin: 0,
      trSurpMax: trCount,
      trDrawMin: 0,
      trDrawMax: trCount,
      euSurpMin: 0,
      euSurpMax: euCount,
      euDrawMin: 0,
      euDrawMax: euCount,
      maxSeq1: 6,
      maxSeqX: 4,
      maxSeq2: 5,
      seqExcludeBanko: true,
      customMin: 0,
      customMax: 6
    };
  }

  const runEval = (
    sel: Record<number, PickOption[]>,
    flt: FilterConfig
  ): GenerationResult =>
    generateFilteredColumns({
      matches,
      selections: sel,
      filters: flt,
      customBanko: {},
      customGroupIds: uncertainCluster,
      systemMode: fixedMode,
      ytChannels,
      geminiCoupon
    });

  let currentCounts = new Map(pickCounts);
  let selections = buildSelectionsFromCounts(byUncertainty, currentCounts);
  let result = runEval(selections, activeFilters);

  // Guarantee non-empty filtered pool if initial filter was too tight
  if (result.filteredBeforeReduce === 0 || result.columns.length === 0) {
    activeFilters = {
      ...activeFilters,
      customMin: Math.max(0, activeFilters.customMin - 1),
      customMax: 6,
      maxSeq1: Math.max(activeFilters.maxSeq1, 5),
      maxSeqX: Math.max(activeFilters.maxSeqX, 3),
      maxSeq2: Math.max(activeFilters.maxSeq2, 4),
      homeMin: Math.max(0, activeFilters.homeMin - 2),
      homeMax: Math.min(15, activeFilters.homeMax + 2),
      awayMin: Math.max(0, activeFilters.awayMin - 2),
      awayMax: Math.min(15, activeFilters.awayMax + 2),
      totalSurpMin: Math.max(0, activeFilters.totalSurpMin - 1),
      totalSurpMax: Math.min(15, activeFilters.totalSurpMax + 1),
      drawMin: Math.max(0, activeFilters.drawMin - 1),
      drawMax: Math.min(15, activeFilters.drawMax + 1),
      upsetMin: 0,
      upsetMax: Math.max(activeFilters.upsetMax, 5),
      trSurpMin: 0,
      euSurpMin: 0
    };
    result = runEval(selections, activeFilters);
  }

  // Track best candidate seen so far across all valid steps
  let bestState = {
    counts: new Map(currentCounts),
    selections,
    filters: activeFilters,
    result,
    fit: scoreBudgetFit(result.columns.length, minCols, maxCols, targetCols, result.rawTotal)
  };

  // Multi-step budget calibration loop (filters first to preserve wide picks, then controlled pick scaling)
  const MAX_STEPS = 24;
  for (let step = 0; step < MAX_STEPS; step++) {
    const curCols = result.columns.length;
    if (curCols >= minCols && curCols <= maxCols) break;

    type CandidateMove = {
      counts: Map<number, 1 | 2 | 3>;
      selections: Record<number, PickOption[]>;
      filters: FilterConfig;
      res: GenerationResult;
      fit: number;
    };

    const moves: CandidateMove[] = [];
    const tryMove = (flt: FilterConfig, nextMap: Map<number, 1 | 2 | 3>) => {
      const sel = nextMap === currentCounts ? selections : buildSelectionsFromCounts(byUncertainty, nextMap);
      const res = runEval(sel, flt);
      if (res.columns.length === 0) return;
      moves.push({
        counts: nextMap,
        selections: sel,
        filters: flt,
        res,
        fit: scoreBudgetFit(res.columns.length, minCols, maxCols, targetCols, res.rawTotal)
      });
    };

    if (curCols > maxCols) {
      // A) Try tightening individual filter bounds first (preserves wide 1/X/2 coverage)
      if (activeFilters.totalSurpMax > activeFilters.totalSurpMin + 1) {
        tryMove({ ...activeFilters, totalSurpMax: activeFilters.totalSurpMax - 1 }, currentCounts);
      }
      if (profile !== 'focused' && activeFilters.totalSurpMin + 1 < activeFilters.totalSurpMax) {
        tryMove({ ...activeFilters, totalSurpMin: activeFilters.totalSurpMin + 1 }, currentCounts);
      }
      if (activeFilters.drawMax > activeFilters.drawMin + 1) {
        tryMove({ ...activeFilters, drawMax: activeFilters.drawMax - 1 }, currentCounts);
      }
      if (activeFilters.upsetMax > activeFilters.upsetMin) {
        tryMove({ ...activeFilters, upsetMax: activeFilters.upsetMax - 1 }, currentCounts);
      }
      if (profile !== 'focused' && activeFilters.homeMax > activeFilters.homeMin + 2) {
        tryMove({ ...activeFilters, homeMax: activeFilters.homeMax - 1 }, currentCounts);
      }
      if (profile !== 'focused' && activeFilters.awayMax > activeFilters.awayMin + 2) {
        tryMove({ ...activeFilters, awayMax: activeFilters.awayMax - 1 }, currentCounts);
      }
      if (profile !== 'focused' && activeFilters.customMin < 4) {
        tryMove({ ...activeFilters, customMin: activeFilters.customMin + 1 }, currentCounts);
      }
      if (profile !== 'focused' && activeFilters.customMax > activeFilters.customMin + 1) {
        tryMove({ ...activeFilters, customMax: activeFilters.customMax - 1 }, currentCounts);
      }
      if (activeFilters.maxSeq1 > 2) {
        tryMove({ ...activeFilters, maxSeq1: activeFilters.maxSeq1 - 1 }, currentCounts);
      }
      if (activeFilters.maxSeq2 > 2) {
        tryMove({ ...activeFilters, maxSeq2: activeFilters.maxSeq2 - 1 }, currentCounts);
      }

      // B) Also evaluate stepping down the least uncertain 2->1 or 3->2 pick
      const leastUncertain = [...byUncertainty]
        .reverse()
        .find((item) => (currentCounts.get(item.m.id) ?? 1) > 1);
      if (leastUncertain) {
        const nextMap = new Map(currentCounts);
        const cur = nextMap.get(leastUncertain.m.id) ?? 2;
        nextMap.set(leastUncertain.m.id, (cur - 1) as 1 | 2);
        tryMove(activeFilters, nextMap);
      }

      // Prefer a filter-tightening move if one strictly improves fit AND gets meaningfully closer
      // Only prefer pick reduction when filter-only moves can't reach [minCols, maxCols] or stalls
      const curFit = scoreBudgetFit(curCols, minCols, maxCols, targetCols, result.rawTotal);
      moves.sort((a, b) => a.fit - b.fit);
      const bestMove = moves[0];
      if (!bestMove || bestMove.fit >= curFit - 0.01) {
        // If no move improved fit directly (e.g. pick downgrade went slightly below minCols),
        // pick the move that got below maxCols with closest count so the next step can relax filters cleanly
        const belowMax = moves.filter((m) => m.res.columns.length <= maxCols);
        if (belowMax.length > 0) {
          belowMax.sort((a, b) => b.res.columns.length - a.res.columns.length);
          const jump = belowMax[0];
          currentCounts = jump.counts;
          selections = jump.selections;
          activeFilters = jump.filters;
          result = jump.res;
        } else {
          break;
        }
      } else {
        currentCounts = bestMove.counts;
        selections = bestMove.selections;
        activeFilters = bestMove.filters;
        result = bestMove.res;
      }
    } else {
      // curCols < minCols:
      // A) Try relaxing filters first when pool has filtered combinations excluded
      if (activeFilters.totalSurpMax < 15) {
        tryMove({ ...activeFilters, totalSurpMax: activeFilters.totalSurpMax + 1 }, currentCounts);
      }
      if (activeFilters.totalSurpMin > 0) {
        tryMove({ ...activeFilters, totalSurpMin: activeFilters.totalSurpMin - 1 }, currentCounts);
      }
      if (activeFilters.drawMax < 12) {
        tryMove({ ...activeFilters, drawMax: activeFilters.drawMax + 1 }, currentCounts);
      }
      if (activeFilters.drawMin > 0) {
        tryMove({ ...activeFilters, drawMin: activeFilters.drawMin - 1 }, currentCounts);
      }
      if (activeFilters.upsetMax < 10) {
        tryMove({ ...activeFilters, upsetMax: activeFilters.upsetMax + 1 }, currentCounts);
      }
      if (activeFilters.customMin > 0) {
        tryMove({ ...activeFilters, customMin: activeFilters.customMin - 1 }, currentCounts);
      }
      if (activeFilters.customMax < 6) {
        tryMove({ ...activeFilters, customMax: activeFilters.customMax + 1 }, currentCounts);
      }
      if (activeFilters.trSurpMin > 0) {
        tryMove({ ...activeFilters, trSurpMin: activeFilters.trSurpMin - 1 }, currentCounts);
      }
      if (activeFilters.euSurpMin > 0) {
        tryMove({ ...activeFilters, euSurpMin: activeFilters.euSurpMin - 1 }, currentCounts);
      }
      if (activeFilters.maxSeq1 < 6) {
        tryMove({ ...activeFilters, maxSeq1: activeFilters.maxSeq1 + 1 }, currentCounts);
      }
      if (activeFilters.maxSeqX < 4) {
        tryMove({ ...activeFilters, maxSeqX: activeFilters.maxSeqX + 1 }, currentCounts);
      }
      if (activeFilters.maxSeq2 < 5) {
        tryMove({ ...activeFilters, maxSeq2: activeFilters.maxSeq2 + 1 }, currentCounts);
      }
      if (activeFilters.homeMax < 15 || activeFilters.homeMin > 0) {
        tryMove(
          {
            ...activeFilters,
            homeMin: Math.max(0, activeFilters.homeMin - 1),
            homeMax: Math.min(15, activeFilters.homeMax + 1)
          },
          currentCounts
        );
      }
      if (activeFilters.awayMax < 15 || activeFilters.awayMin > 0) {
        tryMove(
          {
            ...activeFilters,
            awayMin: Math.max(0, activeFilters.awayMin - 1),
            awayMax: Math.min(15, activeFilters.awayMax + 1)
          },
          currentCounts
        );
      }

      // B) Promote an uncertain match (1->2 preferred for focused, 1->2 or 2->3 for others)
      const promote =
        profile === 'focused'
          ? [...byUncertainty].find((item) => (currentCounts.get(item.m.id) ?? 1) === 1) ??
            [...byUncertainty].find((item) => (currentCounts.get(item.m.id) ?? 1) < 3)
          : [...byUncertainty].find((item) => (currentCounts.get(item.m.id) ?? 1) < 3);

      if (promote) {
        const nextMap = new Map(currentCounts);
        const cur = nextMap.get(promote.m.id) ?? 1;
        nextMap.set(promote.m.id, (cur + 1) as 2 | 3);
        tryMove(activeFilters, nextMap);
      }

      moves.sort((a, b) => a.fit - b.fit);
      const bestMove = moves[0];
      const curFit = scoreBudgetFit(curCols, minCols, maxCols, targetCols, result.rawTotal);

      if (!bestMove) break;
      if (bestMove.fit < curFit) {
        currentCounts = bestMove.counts;
        selections = bestMove.selections;
        activeFilters = bestMove.filters;
        result = bestMove.res;
      } else {
        // Accept a promote/relax move that lifts columns above minCols so next iteration can trim into range
        const aboveMin = moves.filter((m) => m.res.columns.length >= minCols);
        if (aboveMin.length > 0) {
          aboveMin.sort((a, b) => a.res.columns.length - b.res.columns.length);
          const lift = aboveMin[0];
          currentCounts = lift.counts;
          selections = lift.selections;
          activeFilters = lift.filters;
          result = lift.res;
        } else {
          break;
        }
      }
    }

    const newFit = scoreBudgetFit(
      result.columns.length,
      minCols,
      maxCols,
      targetCols,
      result.rawTotal
    );
    if (newFit < bestState.fit) {
      bestState = {
        counts: new Map(currentCounts),
        selections,
        filters: activeFilters,
        result,
        fit: newFit
      };
    }
  }

  selections = bestState.selections;
  activeFilters = bestState.filters;
  result = bestState.result;

  const finalCols = result.columns;
  const rawCount = result.rawTotal || computeRawFromMap(bestState.counts);
  const filteredCount = result.filteredBeforeReduce;

  const finalKapali = matches.filter((m) => selections[m.id]?.length === 3).length;
  const finalCifte = matches.filter((m) => selections[m.id]?.length === 2).length;
  const finalBanko = matches.filter((m) => selections[m.id]?.length === 1).length;

  const eliminatedPct =
    rawCount > 0 ? Math.max(0, Math.round(((rawCount - filteredCount) / rawCount) * 1000) / 10) : 0;

  const modeLabel = SYSTEM_MODE_LABELS[fixedMode];
  const appliedFiltersSummary =
    profile === 'focused'
      ? `Mod: ${modeLabel} · ${finalKapali}K · ${finalCifte}Ç · ${finalBanko}B | Hafif Filtre: Sürpriz ${activeFilters.totalSurpMin}–${activeFilters.totalSurpMax} · Beraberlik ≤${activeFilters.drawMax} · Ardışık (1≤${activeFilters.maxSeq1}, X≤${activeFilters.maxSeqX}, 2≤${activeFilters.maxSeq2})`
      : `Mod: ${modeLabel} · ${finalKapali}K · ${finalCifte}Ç · ${finalBanko}B | Sürpriz ${activeFilters.totalSurpMin}–${activeFilters.totalSurpMax} · Beraberlik ${activeFilters.drawMin}–${activeFilters.drawMax} · Ters ${activeFilters.upsetMin}–${activeFilters.upsetMax} · Ardışık (1≤${activeFilters.maxSeq1}, X≤${activeFilters.maxSeqX}, 2≤${activeFilters.maxSeq2})`;

  return {
    profile,
    title: meta[profile].title,
    subtitle: meta[profile].subtitle,
    selections,
    columns: finalCols,
    appliedFilters: { ...activeFilters },
    systemMode: fixedMode,
    customGroupIds: Array.from(uncertainCluster),
    stats: {
      rawCount,
      filteredCount,
      eliminatedPct,
      kapaliCount: finalKapali,
      cifteCount: finalCifte,
      bankoCount: finalBanko,
      appliedFiltersSummary
    }
  };
}

export function selectAiProfile(
  data: AiCouponData,
  profile: AiFilterProfile
): AiCouponData {
  const chosen = data.variants?.[profile];
  if (!chosen) return { ...data, activeProfile: profile };
  return {
    ...data,
    activeProfile: profile,
    selections: chosen.selections,
    columns: chosen.columns,
    appliedFilters: chosen.appliedFilters,
    systemMode: chosen.systemMode,
    customGroupIds: chosen.customGroupIds,
    stats: chosen.stats
  };
}

/**
 * Generates 6 distinct AI coupon options:
 * - 3 pure-filter options (wide / medium / focused) using ONLY 'exact' (no guarantee reduction)
 * - 3 separate guarantee-system options (g14 / g13 / g12) calibrated strictly inside [minTL, maxTL]
 */
export function buildAiCoupon(params: AiGenerationParams): AiCouponData {
  const {
    matches,
    ytChannels,
    geminiCoupon,
    unitPrice,
    minTL,
    maxTL,
    strategy,
    preferredProfile = 'wide'
  } = params;

  const safeUnit = Math.max(1, unitPrice);
  const minCols = Math.max(1, Math.floor(minTL / safeUnit));
  const maxCols = Math.max(minCols, Math.floor(maxTL / safeUnit));
  const targetCols = Math.round((minCols + maxCols) / 2);

  const evaluated = evaluateMatchUncertainties(matches, ytChannels, geminiCoupon);
  const byUncertainty = [...evaluated].sort((a, b) => b.uncertainty - a.uncertainty);

  const make = (profile: AiFilterProfile) =>
    buildVariantForProfile({
      profile,
      matches,
      evaluated,
      byUncertainty,
      ytChannels,
      geminiCoupon,
      minCols,
      maxCols,
      targetCols,
      strategy
    });

  const variants: Record<AiFilterProfile, AiCouponVariant> = {
    wide: make('wide'),
    medium: make('medium'),
    focused: make('focused'),
    g14: make('g14'),
    g13: make('g13'),
    g12: make('g12')
  };
  const active = variants[preferredProfile] ?? variants.wide;

  return {
    selections: active.selections,
    columns: active.columns,
    unitPrice: safeUnit,
    minTL,
    maxTL,
    strategy,
    activeProfile: active.profile,
    variants,
    appliedFilters: active.appliedFilters,
    systemMode: active.systemMode,
    customGroupIds: active.customGroupIds,
    generatedAtISO: new Date().toISOString(),
    stats: active.stats
  };
}
