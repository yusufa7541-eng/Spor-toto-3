import { createDefaultFilters } from '../data/initialWeek21';
import {
  AiCouponData,
  AiCouponVariant,
  AiFilterProfile,
  FilterConfig,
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
  ytChannels: YouTubeChannel[]
): MatchUncertaintyInfo[] {
  return matches.map((m) => {
    const bw = getBlendedWeights(m, ytChannels);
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

function buildVariantForProfile(params: {
  profile: AiFilterProfile;
  matches: MatchItem[];
  evaluated: MatchUncertaintyInfo[];
  byUncertainty: MatchUncertaintyInfo[];
  ytChannels: YouTubeChannel[];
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
    minCols,
    maxCols,
    targetCols,
    strategy
  } = params;

  const meta: Record<AiFilterProfile, { title: string; subtitle: string }> = {
    wide: {
      title: '1. Geniş Kapsam · Çoklu Filtre',
      subtitle: '1/X/2 seçimi çok, geniş ham havuz, derin istatistiksel eleme ve sistem indirgeme'
    },
    medium: {
      title: '2. Ortalama · Dengeli Filtre',
      subtitle: 'Orta düzey çifte/kapalı dağılımı ve dengeli filtre + sistem indirgeme'
    },
    focused: {
      title: '3. Dar Çekirdek · Az Filtre',
      subtitle: '1/X/2 seçimi az, net banko/çifte omurgası ve hafif filtre koruması'
    }
  };

  // 1) Profile-specific organic base pick counts
  const pickCounts = new Map<number, 1 | 2 | 3>();
  byUncertainty.forEach((item) => {
    const topProb = item.top1[1];
    const thirdProb = item.top3[1];

    if (profile === 'wide') {
      if (
        topProb < 47 ||
        (item.entropy >= 0.89 && thirdProb >= 15) ||
        (item.ytSpread === 3 && topProb < 55)
      ) {
        pickCounts.set(item.m.id, 3);
      } else if (topProb < 68 || item.margin < 34 || item.ytSpread >= 2) {
        pickCounts.set(item.m.id, 2);
      } else {
        pickCounts.set(item.m.id, 1);
      }
    } else if (profile === 'medium') {
      if (topProb < 41 || (item.entropy >= 0.93 && thirdProb >= 20)) {
        pickCounts.set(item.m.id, 3);
      } else if (topProb < 59 || item.margin < 24 || (item.ytSpread === 3 && topProb < 64)) {
        pickCounts.set(item.m.id, 2);
      } else {
        pickCounts.set(item.m.id, 1);
      }
    } else {
      if (topProb < 37 && item.entropy >= 0.96 && thirdProb >= 24) {
        pickCounts.set(item.m.id, 3);
      } else if (topProb < 51 || item.margin < 16) {
        pickCounts.set(item.m.id, 2);
      } else {
        pickCounts.set(item.m.id, 1);
      }
    }
  });

  const computeRaw = () =>
    byUncertainty.reduce((acc, item) => acc * (pickCounts.get(item.m.id) ?? 1), 1);

  const minDesiredRaw =
    profile === 'wide'
      ? Math.max(targetCols * 40, 1200)
      : profile === 'medium'
        ? Math.max(targetCols * 4, 140)
        : Math.max(minCols, Math.round(targetCols * 1.1));

  const maxSafeRaw =
    profile === 'wide'
      ? Math.max(targetCols * 300, 16000)
      : profile === 'medium'
        ? Math.max(targetCols * 16, 700)
        : Math.max(maxCols * 2, targetCols * 2, 72);

  if (profile === 'focused') {
    while (computeRaw() > maxSafeRaw) {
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

  while (computeRaw() < minDesiredRaw) {
    const candidate =
      profile === 'focused'
        ? [...byUncertainty].find((item) => (pickCounts.get(item.m.id) ?? 1) === 1) ??
          [...byUncertainty].find((item) => (pickCounts.get(item.m.id) ?? 1) < 3)
        : [...byUncertainty].find((item) => (pickCounts.get(item.m.id) ?? 1) < 3);
    if (!candidate) break;
    const cur = pickCounts.get(candidate.m.id) ?? 1;
    pickCounts.set(candidate.m.id, (cur + 1) as 2 | 3);
  }

  while (computeRaw() > maxSafeRaw) {
    const leastUncertain = [...byUncertainty]
      .reverse()
      .find((item) => (pickCounts.get(item.m.id) ?? 1) > 1);
    if (!leastUncertain) break;
    const cur = pickCounts.get(leastUncertain.m.id) ?? 2;
    pickCounts.set(leastUncertain.m.id, (cur - 1) as 1 | 2);
  }

  // 2) Calibrate filter tightness per profile
  const baseFilters = createDefaultFilters(matches);
  const trCount = matches.filter((m) => m.league === 'TR').length;
  const euCount = matches.filter((m) => m.league === 'EU').length;

  let expSurp = 0;
  let expDraw = 0;
  let expHome = 0;
  let expAway = 0;

  evaluated.forEach((item) => {
    const w = getBlendedWeights(item.m, ytChannels).weights;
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
  if (profile === 'wide') {
    const surpMin = Math.max(1, Math.round(expSurp - 1.2 + shift));
    const surpMax = Math.min(13, Math.max(surpMin + 2, Math.round(expSurp + 1.3 + shift)));
    const drawMin = Math.max(1, Math.round(expDraw - 1.1 + (strategy === 'contrarian' ? 0.5 : 0)));
    const drawMax = Math.min(8, Math.max(drawMin + 1, Math.round(expDraw + 1.0)));
    const upsetMin = strategy === 'contrarian' ? 1 : 0;
    const upsetMax = strategy === 'safe' ? 2 : strategy === 'contrarian' ? 5 : 3;
    const homeMin = Math.max(2, Math.round(expHome - 2.2));
    const homeMax = Math.min(13, Math.max(homeMin + 3, Math.round(expHome + 2.2)));
    const awayMin = Math.max(1, Math.round(expAway - 2.0));
    const awayMax = Math.min(11, Math.max(awayMin + 3, Math.round(expAway + 2.0)));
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
    flt: FilterConfig,
    mode: SystemMode
  ): GenerationResult =>
    generateFilteredColumns({
      matches,
      selections: sel,
      filters: flt,
      customBanko: {},
      customGroupIds: uncertainCluster,
      systemMode: mode,
      ytChannels
    });

  // Candidate system modes ordered from preferred to fallback for each profile
  const candidateModes: SystemMode[] =
    profile === 'wide'
      ? ['g13', 'g12', 'g14', 'exact']
      : profile === 'medium'
        ? ['g14', 'exact', 'g13', 'g12']
        : ['exact', 'g14'];

  let selections = buildSelectionsFromCounts(byUncertainty, pickCounts);
  let chosenMode: SystemMode = candidateModes[0];
  let result = runEval(selections, activeFilters, chosenMode);

  // First guarantee non-empty filtered pool if initial filter was too tight
  if (result.filteredBeforeReduce === 0 || result.columns.length < Math.min(minCols, 3)) {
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
    result = runEval(selections, activeFilters, chosenMode);
  }

  // Pick the systemMode that hits closest to [minCols, maxCols] naturally
  const pickBestMode = (
    sel: Record<number, PickOption[]>,
    flt: FilterConfig
  ): { mode: SystemMode; res: GenerationResult } => {
    let bestMode = candidateModes[0];
    let bestRes = runEval(sel, flt, bestMode);
    let bestDist =
      bestRes.columns.length >= minCols && bestRes.columns.length <= maxCols
        ? Math.abs(bestRes.columns.length - targetCols) * 0.1
        : bestRes.columns.length < minCols
          ? minCols - bestRes.columns.length + 50
          : bestRes.columns.length - maxCols;

    for (let i = 1; i < candidateModes.length; i++) {
      const m = candidateModes[i];
      const r = runEval(sel, flt, m);
      if (r.columns.length === 0) continue;
      const inRange = r.columns.length >= minCols && r.columns.length <= maxCols;
      const dist = inRange
        ? Math.abs(r.columns.length - targetCols) * 0.1
        : r.columns.length < minCols
          ? minCols - r.columns.length + 50
          : r.columns.length - maxCols;
      if (dist < bestDist) {
        bestDist = dist;
        bestMode = m;
        bestRes = r;
      }
    }
    return { mode: bestMode, res: bestRes };
  };

  ({ mode: chosenMode, res: result } = pickBestMode(selections, activeFilters));

  // Fine-tune filter bounds and/or picks naturally so columns fit [minCols, maxCols] WITHOUT any price cap
  let safetyCounter = 0;
  while (
    (result.columns.length > maxCols || result.columns.length < minCols) &&
    safetyCounter < 8
  ) {
    safetyCounter++;
    let nextFilters = activeFilters;
    let nextSelections = selections;

    if (result.columns.length > maxCols) {
      if (profile !== 'focused' && activeFilters.totalSurpMax - activeFilters.totalSurpMin > 2) {
        nextFilters = {
          ...activeFilters,
          totalSurpMax: activeFilters.totalSurpMax - 1,
          drawMax: Math.max(activeFilters.drawMin + 1, activeFilters.drawMax - 1)
        };
      } else if (
        profile !== 'focused' &&
        activeFilters.upsetMax > activeFilters.upsetMin + 1
      ) {
        nextFilters = {
          ...activeFilters,
          upsetMax: activeFilters.upsetMax - 1
        };
      } else {
        const leastUncertain = [...byUncertainty]
          .reverse()
          .find((item) => (pickCounts.get(item.m.id) ?? 1) > 1);
        if (!leastUncertain) break;
        const cur = pickCounts.get(leastUncertain.m.id) ?? 2;
        pickCounts.set(leastUncertain.m.id, (cur - 1) as 1 | 2);
        nextSelections = buildSelectionsFromCounts(byUncertainty, pickCounts);
      }
    } else {
      const promote =
        profile === 'focused'
          ? [...byUncertainty].find((item) => (pickCounts.get(item.m.id) ?? 1) === 1) ??
            [...byUncertainty].find((item) => (pickCounts.get(item.m.id) ?? 1) < 3)
          : [...byUncertainty].find((item) => (pickCounts.get(item.m.id) ?? 1) < 3);

      if (promote) {
        const cur = pickCounts.get(promote.m.id) ?? 1;
        pickCounts.set(promote.m.id, (cur + 1) as 2 | 3);
        nextSelections = buildSelectionsFromCounts(byUncertainty, pickCounts);
      } else {
        nextFilters = {
          ...activeFilters,
          totalSurpMin: Math.max(0, activeFilters.totalSurpMin - 1),
          totalSurpMax: Math.min(15, activeFilters.totalSurpMax + 1),
          drawMin: Math.max(0, activeFilters.drawMin - 1),
          drawMax: Math.min(15, activeFilters.drawMax + 1)
        };
      }
    }

    const best = pickBestMode(nextSelections, nextFilters);
    if (best.res.columns.length > 0) {
      selections = nextSelections;
      activeFilters = nextFilters;
      chosenMode = best.mode;
      result = best.res;
    } else {
      break;
    }
  }

  const finalCols = result.columns;
  const rawCount = result.rawTotal || computeRaw();
  const filteredCount = result.filteredBeforeReduce;

  const finalKapali = matches.filter((m) => selections[m.id]?.length === 3).length;
  const finalCifte = matches.filter((m) => selections[m.id]?.length === 2).length;
  const finalBanko = matches.filter((m) => selections[m.id]?.length === 1).length;

  const eliminatedPct =
    rawCount > 0 ? Math.max(0, Math.round(((rawCount - filteredCount) / rawCount) * 1000) / 10) : 0;

  const modeLabel = SYSTEM_MODE_LABELS[chosenMode];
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
    systemMode: chosenMode,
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
 * Generates 3 uncertainty-driven AI coupon options strictly through (selections, filters, systemMode)
 * with NO hidden column/price cap so transferring to BulletinTab stays 100% reproducible and freely editable.
 */
export function buildAiCoupon(params: AiGenerationParams): AiCouponData {
  const { matches, ytChannels, unitPrice, minTL, maxTL, strategy, preferredProfile = 'wide' } = params;

  const safeUnit = Math.max(1, unitPrice);
  const minCols = Math.max(1, Math.floor(minTL / safeUnit));
  const maxCols = Math.max(minCols, Math.floor(maxTL / safeUnit));
  const targetCols = Math.round((minCols + maxCols) / 2);

  const evaluated = evaluateMatchUncertainties(matches, ytChannels);
  const byUncertainty = [...evaluated].sort((a, b) => b.uncertainty - a.uncertainty);

  const wide = buildVariantForProfile({
    profile: 'wide',
    matches,
    evaluated,
    byUncertainty,
    ytChannels,
    minCols,
    maxCols,
    targetCols,
    strategy
  });

  const medium = buildVariantForProfile({
    profile: 'medium',
    matches,
    evaluated,
    byUncertainty,
    ytChannels,
    minCols,
    maxCols,
    targetCols,
    strategy
  });

  const focused = buildVariantForProfile({
    profile: 'focused',
    matches,
    evaluated,
    byUncertainty,
    ytChannels,
    minCols,
    maxCols,
    targetCols,
    strategy
  });

  const variants: Record<AiFilterProfile, AiCouponVariant> = {
    wide,
    medium,
    focused
  };
  const active = variants[preferredProfile] ?? wide;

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
