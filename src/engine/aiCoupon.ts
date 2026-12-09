import { createDefaultFilters } from '../data/defaultBulletin';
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
import {
  evaluateColumnsPayout,
  generateFilteredColumns,
  getBlendedWeights,
  getDefaultFavorite,
  PICK_OPTIONS
} from './totoEngine';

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
  idealFav: PickOption;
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

const PROFILE_META: Record<
  AiFilterProfile,
  { title: string; subtitle: string; mode: SystemMode }
> = {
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

function evaluateMatchUncertainties(
  matches: MatchItem[],
  ytChannels: YouTubeChannel[],
  geminiCoupon?: GeminiCouponData | null,
  strategy: 'balanced' | 'safe' | 'contrarian' = 'balanced'
): MatchUncertaintyInfo[] {
  return matches.map((m) => {
    const bw = getBlendedWeights(m, ytChannels, geminiCoupon);
    const pubFav = getDefaultFavorite(m);

    // Strategy-aware ranking that still keeps ideal/most-played option prominent
    const adj: Record<PickOption, number> = {
      '1': bw.weights['1'],
      X: bw.weights.X,
      '2': bw.weights['2']
    };

    if (strategy === 'safe') {
      adj[pubFav] += 10;
      if (pubFav !== 'X') adj.X = Math.max(4, adj.X - 4);
    } else if (strategy === 'contrarian') {
      // Gentle boost to non-favorite value pick without letting draws swamp sides
      if (bw.valuePick && bw.valuePick !== 'X') {
        adj[bw.valuePick] += 5;
      } else {
        const altSide: PickOption = pubFav === '1' ? '2' : '1';
        if (m.pct[altSide] >= 22) adj[altSide] += 4;
      }
      if (m.pct.X >= 25) adj.X += 3;
    }

    const total = Math.max(1, adj['1'] + adj.X + adj['2']);
    const probs = [adj['1'] / total, adj.X / total, adj['2'] / total];
    const entropy =
      -probs.reduce((acc, p) => (p > 0.001 ? acc + p * Math.log(p) : acc), 0) /
      Math.log(3);

    const sorted = (
      [
        ['1', adj['1']],
        ['X', adj.X],
        ['2', adj['2']]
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
      idealFav: pubFav,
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

function evaluateColumnsDistributionQuality(
  matches: MatchItem[],
  selections: Record<number, PickOption[]>,
  columns: PickOption[][],
  evaluated: MatchUncertaintyInfo[],
  strategy: 'balanced' | 'safe' | 'contrarian'
): { avgDraws: number; dominanceViolations: number; qualityPenalty: number } {
  if (columns.length === 0) {
    return { avgDraws: 0, dominanceViolations: 0, qualityPenalty: 1000 };
  }

  let totalDraws = 0;
  const colCounts = matches.map(() => ({ '1': 0, X: 0, '2': 0 }));

  for (let c = 0; c < columns.length; c++) {
    const col = columns[c];
    for (let i = 0; i < matches.length; i++) {
      const pick = col[i];
      colCounts[i][pick]++;
      if (pick === 'X') totalDraws++;
    }
  }

  const avgDraws = totalDraws / columns.length;
  let dominanceViolations = 0;
  let penalty = 0;

  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const sel = selections[m.id] ?? [];
    if (sel.length < 2) continue;

    const info = evaluated[i];
    const ideal = info.top1[0]; // top blended/public pick
    const pubFav = info.idealFav;
    const counts = colCounts[i];

    // Check if draw beats the ideal side when ideal !== 'X'
    if (ideal !== 'X' && sel.includes(ideal) && sel.includes('X')) {
      if (counts.X > counts[ideal]) {
        dominanceViolations++;
        penalty += strategy === 'contrarian' ? 2.4 : 3.5;
      }
    }
    // Check if public favorite itself (when clearly >= 42%) is behind X
    if (pubFav !== 'X' && (m.pct[pubFav] ?? 0) >= 42 && sel.includes(pubFav) && sel.includes('X')) {
      if (counts.X > counts[pubFav]) {
        dominanceViolations++;
        penalty += strategy === 'contrarian' ? 2.8 : 4.0;
      }
    }
    // Check if top1 is trailing any alternative when top1 has a clear edge
    if (sel.includes(ideal) && info.margin >= 6) {
      const maxOther = Math.max(
        ...PICK_OPTIONS.filter((o) => o !== ideal && sel.includes(o)).map((o) => counts[o]),
        0
      );
      if (maxOther > counts[ideal]) {
        penalty += strategy === 'contrarian' ? 0.6 : 1.8;
      }
    }
  }

  const drawSoftCap = strategy === 'safe' ? 2.1 : strategy === 'balanced' ? 2.5 : 3.2;
  if (avgDraws > drawSoftCap) {
    penalty += (avgDraws - drawSoftCap) * (strategy === 'contrarian' ? 1.0 : 2.5);
  }

  return { avgDraws, dominanceViolations, qualityPenalty: penalty };
}

function scoreBudgetFit(
  cols: number,
  minCols: number,
  maxCols: number,
  targetCols: number,
  rawCount: number,
  qualityPenalty: number,
  minDesiredRaw = 0
): number {
  if (cols === 0) return 1e9;
  if (cols >= minCols && cols <= maxCols) {
    const rawBonus =
      minDesiredRaw > 0 && rawCount >= minDesiredRaw
        ? 0.35
        : Math.min(0.15, Math.log10(Math.max(1, rawCount)) * 0.04);
    // Inside budget: reward quality dominance & anti-draw balance first, then wide coverage & target proximity
    return qualityPenalty + Math.abs(cols - targetCols) * 0.04 - rawBonus;
  }
  const dist = cols > maxCols ? cols - maxCols : minCols - cols;
  return 100 + dist + qualityPenalty * 0.5;
}

/**
 * Computes conditional expectations ONLY inside the currently selected options
 * so banko matches contribute 0/1 deterministically and draw/surprise bounds
 * never force draws onto remaining matches.
 */
function computeSelectionConditionals(
  matches: MatchItem[],
  selections: Record<number, PickOption[]>,
  ytChannels: YouTubeChannel[],
  geminiCoupon?: GeminiCouponData | null
) {
  let selExpSurp = 0;
  let selExpDraw = 0;
  let selExpHome = 0;
  let selExpAway = 0;
  let possibleSurp = 0;
  let possibleDraw = 0;
  let possibleUpset = 0;
  let possibleHome = 0;
  let possibleAway = 0;

  matches.forEach((m) => {
    const sel = selections[m.id] ?? [];
    if (sel.length === 0) return;

    const fav = getDefaultFavorite(m);
    const bw = getBlendedWeights(m, ytChannels, geminiCoupon).weights;
    const selSum = Math.max(
      1,
      sel.reduce((acc, o) => acc + Math.max(2, bw[o]), 0)
    );

    if (sel.some((o) => o !== fav)) possibleSurp++;
    if (sel.includes('X')) possibleDraw++;
    if (sel.some((o) => o !== 'X' && o !== fav)) possibleUpset++;
    if (sel.includes('1')) possibleHome++;
    if (sel.includes('2')) possibleAway++;

    sel.forEach((o) => {
      const p = Math.max(2, bw[o]) / selSum;
      if (o !== fav) selExpSurp += p;
      if (o === 'X') selExpDraw += p;
      if (o === '1') selExpHome += p;
      if (o === '2') selExpAway += p;
    });
  });

  return {
    selExpSurp,
    selExpDraw,
    selExpHome,
    selExpAway,
    possibleSurp,
    possibleDraw,
    possibleUpset,
    possibleHome,
    possibleAway
  };
}

export function formatAppliedFiltersSummary(
  profile: AiFilterProfile,
  systemMode: SystemMode,
  activeFilters: FilterConfig,
  counts: { kapali: number; cifte: number; banko: number }
): string {
  const modeLabel = SYSTEM_MODE_LABELS[systemMode];
  return profile === 'focused'
    ? `Mod: ${modeLabel} · ${counts.kapali}K · ${counts.cifte}Ç · ${counts.banko}B | Hafif Filtre: Sürpriz ${activeFilters.totalSurpMin}–${activeFilters.totalSurpMax} · Beraberlik ${activeFilters.drawMin}–${activeFilters.drawMax} · Ardışık (1≤${activeFilters.maxSeq1}, X≤${activeFilters.maxSeqX}, 2≤${activeFilters.maxSeq2})`
    : `Mod: ${modeLabel} · ${counts.kapali}K · ${counts.cifte}Ç · ${counts.banko}B | Sürpriz ${activeFilters.totalSurpMin}–${activeFilters.totalSurpMax} · Beraberlik ${activeFilters.drawMin}–${activeFilters.drawMax} · Ters ${activeFilters.upsetMin}–${activeFilters.upsetMax} · Ardışık (1≤${activeFilters.maxSeq1}, X≤${activeFilters.maxSeqX}, 2≤${activeFilters.maxSeq2})`;
}

function buildProfileStrategyComment(params: {
  profile: AiFilterProfile;
  systemMode: SystemMode;
  strategy: 'balanced' | 'safe' | 'contrarian';
  matches: MatchItem[];
  selections: Record<number, PickOption[]>;
  columns: PickOption[][];
  filters: FilterConfig;
  byUncertainty: MatchUncertaintyInfo[];
  geminiCoupon?: GeminiCouponData | null;
}): string {
  const {
    profile,
    systemMode,
    strategy,
    matches,
    selections,
    columns,
    filters,
    byUncertainty,
    geminiCoupon
  } = params;

  const bankoList: string[] = [];
  const riskList: string[] = [];
  for (const item of byUncertainty) {
    const sel = selections[item.m.id] ?? [];
    if (sel.length === 1 && bankoList.length < 3) {
      bankoList.push(`${item.m.home}–${item.m.away} (${sel[0]})`);
    } else if (sel.length >= 2 && riskList.length < 3) {
      riskList.push(`${item.m.home}–${item.m.away} (${sel.join('/')})`);
    }
  }

  const stratLabel =
    strategy === 'safe'
      ? 'favori koruma odaklı güvenli'
      : strategy === 'contrarian'
        ? 'sürpriz ve yüksek ikramiye hedefli'
        : 'risk-bütçe dengeli';

  const modeLabel = SYSTEM_MODE_LABELS[systemMode];
  const payout = evaluateColumnsPayout(matches, columns);

  const avgDraws =
    columns.length > 0
      ? (
          columns.reduce(
            (acc, c) => acc + c.filter((o) => o === 'X').length,
            0
          ) / columns.length
        ).toFixed(1)
      : '0';

  const parts: string[] = [];
  parts.push(
    `Genel Görüş (${PROFILE_META[profile].title}): ${stratLabel} yaklaşımla ${modeLabel} modunda ${columns.length} kolona optimize edildi.`
  );
  if (bankoList.length > 0) {
    parts.push(`Ana banko dayanakları: ${bankoList.join(', ')}.`);
  }
  if (riskList.length > 0) {
    parts.push(`Kritik belirsizlik/sürpriz koruması: ${riskList.join(', ')}.`);
  }
  parts.push(
    `Kolon başına ortalama ${avgDraws} beraberlik, sürpriz bandı ${filters.totalSurpMin}–${filters.totalSurpMax} ve ikramiye profili "${payout.label}".`
  );
  if (geminiCoupon?.strategySummary) {
    parts.push('Gemini (%35) ve YouTube analiz ağırlıkları karışıma dahil edildi.');
  }
  return parts.join(' ');
}

export function recalculateAiVariantWithFilters(params: {
  aiCoupon: AiCouponData;
  matches: MatchItem[];
  ytChannels: YouTubeChannel[];
  geminiCoupon?: GeminiCouponData | null;
  nextFilters: FilterConfig;
  nextSystemMode?: SystemMode;
}): AiCouponData {
  const { aiCoupon, matches, ytChannels, geminiCoupon, nextFilters, nextSystemMode } = params;
  const activeProfile: AiFilterProfile = aiCoupon.activeProfile || 'wide';
  const curVariant = aiCoupon.variants?.[activeProfile];
  const selections = curVariant?.selections ?? aiCoupon.selections;
  const customGroupIds = curVariant?.customGroupIds ?? aiCoupon.customGroupIds ?? [];
  const systemMode = nextSystemMode ?? curVariant?.systemMode ?? aiCoupon.systemMode ?? 'exact';

  const result = generateFilteredColumns({
    matches,
    selections,
    filters: nextFilters,
    customBanko: {},
    customGroupIds: new Set(customGroupIds),
    systemMode,
    ytChannels,
    geminiCoupon
  });

  const kapaliCount = matches.filter((m) => selections[m.id]?.length === 3).length;
  const cifteCount = matches.filter((m) => selections[m.id]?.length === 2).length;
  const bankoCount = matches.filter((m) => selections[m.id]?.length === 1).length;
  const rawCount = result.rawTotal || curVariant?.stats.rawCount || 0;
  const filteredCount = result.filteredBeforeReduce;
  const eliminatedPct =
    rawCount > 0 ? Math.max(0, Math.round(((rawCount - filteredCount) / rawCount) * 1000) / 10) : 0;

  const nextStats = {
    rawCount,
    filteredCount,
    eliminatedPct,
    kapaliCount,
    cifteCount,
    bankoCount,
    appliedFiltersSummary: formatAppliedFiltersSummary(activeProfile, systemMode, nextFilters, {
      kapali: kapaliCount,
      cifte: cifteCount,
      banko: bankoCount
    })
  };

  const evaluated = evaluateMatchUncertainties(
    matches,
    ytChannels,
    geminiCoupon,
    aiCoupon.strategy || 'balanced'
  );
  const byUncertainty = [...evaluated].sort((a, b) => b.uncertainty - a.uncertainty);
  const nextComment = buildProfileStrategyComment({
    profile: activeProfile,
    systemMode,
    strategy: aiCoupon.strategy || 'balanced',
    matches,
    selections,
    columns: result.columns,
    filters: nextFilters,
    byUncertainty,
    geminiCoupon
  });

  const nextVariants = aiCoupon.variants
    ? {
        ...aiCoupon.variants,
        [activeProfile]: {
          ...aiCoupon.variants[activeProfile],
          comment: nextComment,
          columns: result.columns,
          appliedFilters: { ...nextFilters },
          systemMode,
          stats: nextStats
        }
      }
    : undefined;

  return {
    ...aiCoupon,
    comment: nextComment,
    columns: result.columns,
    appliedFilters: { ...nextFilters },
    systemMode,
    stats: nextStats,
    variants: nextVariants
  };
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

  const fixedMode: SystemMode = PROFILE_META[profile].mode;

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
      min: Math.max(targetCols * 3, 108),
      max: Math.max(targetCols * 18, 768)
    },
    medium: {
      min: Math.max(Math.round(targetCols * 1.4), 48),
      max: Math.max(targetCols * 2.5, 81)
    },
    focused: {
      min: Math.max(minCols, Math.round(targetCols * 1.0)),
      max: Math.max(maxCols * 2, targetCols * 2, 64)
    },
    g14: {
      min: Math.max(targetCols * 4, 144),
      max: Math.max(targetCols * 28, 1728)
    },
    g13: {
      min: Math.max(targetCols * 12, 384),
      max: Math.max(targetCols * 110, 6912)
    },
    g12: {
      min: Math.max(targetCols * 24, 960),
      max: Math.max(targetCols * 240, 13824)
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

  // 2) Initial transparent, draw-safe filter bounds calibrated on the actual selections
  const baseFilters = createDefaultFilters(matches);
  const trCount = matches.filter((m) => m.league === 'TR').length;
  const euCount = matches.filter((m) => m.league === 'EU').length;
  const uncertainCluster = new Set(byUncertainty.slice(0, 6).map((x) => x.m.id));

  let currentCounts = new Map(pickCounts);
  let selections = buildSelectionsFromCounts(byUncertainty, currentCounts);
  const cond = computeSelectionConditionals(matches, selections, ytChannels, geminiCoupon);

  const buildInitialFiltersForProfile = (): FilterConfig => {
    const drawCapDefault = strategy === 'safe' ? 2 : strategy === 'balanced' ? 3 : 4;
    const surpShift = strategy === 'safe' ? -1 : strategy === 'contrarian' ? 1 : 0;

    if (profile === 'focused') {
      return {
        ...baseFilters,
        totalSurpMin: 0,
        totalSurpMax: Math.min(15, Math.max(3, cond.possibleSurp)),
        drawMin: 0,
        drawMax: Math.min(Math.max(1, cond.possibleDraw), strategy === 'contrarian' ? 5 : 4),
        upsetMin: 0,
        upsetMax: Math.min(15, Math.max(3, cond.possibleUpset)),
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
        maxSeq1: 5,
        maxSeqX: 2,
        maxSeq2: 4,
        seqExcludeBanko: true,
        customMin: 0,
        customMax: 15
      };
    }

    const totalSurpMin =
      strategy === 'contrarian'
        ? Math.min(Math.max(0, cond.possibleSurp - 2), Math.max(1, Math.floor(cond.selExpSurp)))
        : strategy === 'balanced' && cond.possibleSurp >= 4
          ? 1
          : 0;
    const totalSurpMax = Math.min(
      cond.possibleSurp,
      Math.max(totalSurpMin + 2, Math.round(cond.selExpSurp + 2.2 + surpShift))
    );

    const drawMin = 0;
    const drawMax = Math.max(
      1,
      Math.min(cond.possibleDraw || 1, Math.max(drawCapDefault, Math.round(cond.selExpDraw + 0.8)))
    );

    const upsetMin = 0;
    // Always keep upsetMax generous relative to totalSurpMax so non-draw upsets are NOT forced into X
    const upsetMax = Math.min(
      Math.max(2, cond.possibleUpset),
      Math.max(strategy === 'safe' ? 3 : 4, totalSurpMax)
    );

    const homeMin = Math.max(0, Math.floor(cond.selExpHome - 3));
    const homeMax = Math.min(15, Math.max(homeMin + 3, Math.ceil(cond.selExpHome + 3)));
    const awayMin = Math.max(0, Math.floor(cond.selExpAway - 3));
    const awayMax = Math.min(15, Math.max(awayMin + 3, Math.ceil(cond.selExpAway + 3)));

    // Keep hidden league/custom bounds open so user-facing filter edits work directly and never hit hidden floors
    return {
      ...baseFilters,
      totalSurpMin,
      totalSurpMax: Math.max(totalSurpMin, totalSurpMax),
      drawMin,
      drawMax,
      upsetMin,
      upsetMax,
      homeMin,
      homeMax,
      awayMin,
      awayMax,
      trSurpMin: 0,
      trSurpMax: trCount,
      trDrawMin: 0,
      trDrawMax: trCount,
      euSurpMin: 0,
      euSurpMax: euCount,
      euDrawMin: 0,
      euDrawMax: euCount,
      maxSeq1: strategy === 'safe' ? 5 : 4,
      maxSeqX: 2,
      maxSeq2: strategy === 'safe' ? 4 : 3,
      seqExcludeBanko: true,
      customMin: 0,
      customMax: 15
    };
  };

  let activeFilters = buildInitialFiltersForProfile();

  const runEval = (
    sel: Record<number, PickOption[]>,
    flt: FilterConfig
  ): { res: GenerationResult; fit: number } => {
    const res = generateFilteredColumns({
      matches,
      selections: sel,
      filters: flt,
      customBanko: {},
      customGroupIds: uncertainCluster,
      systemMode: fixedMode,
      ytChannels,
      geminiCoupon
    });
    const qual = evaluateColumnsDistributionQuality(matches, sel, res.columns, evaluated, strategy);
    const fit = scoreBudgetFit(
      res.columns.length,
      minCols,
      maxCols,
      targetCols,
      res.rawTotal,
      qual.qualityPenalty
    );
    return { res, fit };
  };

  let evaluatedRun = runEval(selections, activeFilters);
  let result = evaluatedRun.res;
  let currentFit = evaluatedRun.fit;

  // Guarantee non-empty filtered pool if initial filter was too tight
  if (result.filteredBeforeReduce === 0 || result.columns.length === 0) {
    activeFilters = {
      ...activeFilters,
      totalSurpMin: 0,
      totalSurpMax: 15,
      drawMin: 0,
      drawMax: 15,
      upsetMin: 0,
      upsetMax: 15,
      homeMin: 0,
      homeMax: 15,
      awayMin: 0,
      awayMax: 15,
      maxSeq1: 6,
      maxSeqX: 3,
      maxSeq2: 5,
      customMin: 0,
      customMax: 15
    };
    evaluatedRun = runEval(selections, activeFilters);
    result = evaluatedRun.res;
    currentFit = evaluatedRun.fit;
  }

  let bestState = {
    counts: new Map(currentCounts),
    selections,
    filters: activeFilters,
    result,
    fit: currentFit
  };

  // Multi-step budget + quality calibration loop:
  // Strictly avoids raising totalSurpMin / drawMin / customMin when tightening,
  // prioritizing drawMax / extreme surprise upper bounds / pick reductions that keep ideal favorites dominant.
  const MAX_STEPS = 24;
  for (let step = 0; step < MAX_STEPS; step++) {
    const curCols = result.columns.length;
    const curQual = evaluateColumnsDistributionQuality(
      matches,
      selections,
      result.columns,
      evaluated,
      strategy
    );
    const inBudget = curCols >= minCols && curCols <= maxCols;
    if (inBudget && curQual.dominanceViolations === 0 && curQual.qualityPenalty < 1.0) {
      break;
    }

    type CandidateMove = {
      counts: Map<number, 1 | 2 | 3>;
      selections: Record<number, PickOption[]>;
      filters: FilterConfig;
      res: GenerationResult;
      fit: number;
    };

    const moves: CandidateMove[] = [];
    const tryMove = (flt: FilterConfig, nextMap: Map<number, 1 | 2 | 3>) => {
      const sel =
        nextMap === currentCounts ? selections : buildSelectionsFromCounts(byUncertainty, nextMap);
      const { res, fit } = runEval(sel, flt);
      if (res.columns.length === 0) return;
      moves.push({
        counts: nextMap,
        selections: sel,
        filters: flt,
        res,
        fit
      });
    };

    if (curCols > maxCols || (inBudget && curQual.qualityPenalty >= 1.0)) {
      // Measure actual maxima in surviving columns so tightening steps always target active bounds (no no-ops)
      let actMaxSurp = 0;
      let actMaxDraw = 0;
      let actMaxUpset = 0;
      let actMaxHome = 0;
      let actMaxAway = 0;
      for (const col of result.columns) {
        let s = 0;
        let d = 0;
        let u = 0;
        let h = 0;
        let a = 0;
        for (let i = 0; i < matches.length; i++) {
          const o = col[i];
          const fav = getDefaultFavorite(matches[i]);
          if (o !== fav) s++;
          if (o === 'X') d++;
          if (o !== 'X' && o !== fav) u++;
          if (o === '1') h++;
          if (o === '2') a++;
        }
        if (s > actMaxSurp) actMaxSurp = s;
        if (d > actMaxDraw) actMaxDraw = d;
        if (u > actMaxUpset) actMaxUpset = u;
        if (h > actMaxHome) actMaxHome = h;
        if (a > actMaxAway) actMaxAway = a;
      }

      // Protect headroom for every match where 1 or 2 is the public/ideal favorite
      let minSafeHomeCap = 2;
      let minSafeAwayCap = 2;
      for (const m of matches) {
        const sel = selections[m.id] ?? [];
        const fav = getDefaultFavorite(m);
        if (sel.includes('1') && (sel.length === 1 || fav === '1')) minSafeHomeCap++;
        if (sel.includes('2') && (sel.length === 1 || fav === '2')) minSafeAwayCap++;
      }

      // Tighten excessive draws (> 2) and non-favorite surprises first, keeping ideal favorites unharmed
      const minDrawCap = 2;
      const nextDrawMax = Math.min(activeFilters.drawMax - 1, Math.max(0, actMaxDraw - 1));
      if (nextDrawMax >= Math.max(activeFilters.drawMin, minDrawCap) && nextDrawMax < activeFilters.drawMax) {
        tryMove({ ...activeFilters, drawMax: nextDrawMax }, currentCounts);
      }
      if (curQual.dominanceViolations > 0 && activeFilters.totalSurpMin > 0) {
        tryMove(
          { ...activeFilters, totalSurpMin: activeFilters.totalSurpMin - 1 },
          currentCounts
        );
      }
      const nextUpsetMax = Math.min(activeFilters.upsetMax - 1, Math.max(0, actMaxUpset - 1));
      if (nextUpsetMax >= Math.max(activeFilters.upsetMin + 1, 1) && nextUpsetMax < activeFilters.upsetMax) {
        tryMove({ ...activeFilters, upsetMax: nextUpsetMax }, currentCounts);
      }
      const nextSurpMax = Math.min(activeFilters.totalSurpMax - 1, Math.max(0, actMaxSurp - 1));
      if (nextSurpMax >= Math.max(activeFilters.totalSurpMin + 1, 2) && nextSurpMax < activeFilters.totalSurpMax) {
        tryMove({ ...activeFilters, totalSurpMax: nextSurpMax }, currentCounts);
      }
      if (activeFilters.maxSeqX > 1) {
        tryMove({ ...activeFilters, maxSeqX: activeFilters.maxSeqX - 1 }, currentCounts);
      }
      const nextHomeMax = Math.min(activeFilters.homeMax - 1, Math.max(0, actMaxHome - 1));
      if (nextHomeMax >= Math.max(activeFilters.homeMin + 2, minSafeHomeCap) && nextHomeMax < activeFilters.homeMax) {
        tryMove({ ...activeFilters, homeMax: nextHomeMax }, currentCounts);
      }
      const nextAwayMax = Math.min(activeFilters.awayMax - 1, Math.max(0, actMaxAway - 1));
      if (nextAwayMax >= Math.max(activeFilters.awayMin + 2, minSafeAwayCap) && nextAwayMax < activeFilters.awayMax) {
        tryMove({ ...activeFilters, awayMax: nextAwayMax }, currentCounts);
      }
      if (activeFilters.maxSeq1 > 4) {
        tryMove({ ...activeFilters, maxSeq1: activeFilters.maxSeq1 - 1 }, currentCounts);
      }
      if (activeFilters.maxSeq2 > 3) {
        tryMove({ ...activeFilters, maxSeq2: activeFilters.maxSeq2 - 1 }, currentCounts);
      }
      // Fallback: only allow drawMax = 1 if still over budget or draw dominance persists
      if (
        (curCols > maxCols || curQual.dominanceViolations > 0) &&
        activeFilters.drawMax > Math.max(activeFilters.drawMin, 1)
      ) {
        tryMove({ ...activeFilters, drawMax: activeFilters.drawMax - 1 }, currentCounts);
      }

      // If over maxCols, also evaluate stepping down the least uncertain multi-pick match
      // (for 'wide', give filter-based trimming 4 steps first so wide keeps broader 1/X/2 coverage than medium)
      if (curCols > maxCols && (profile !== 'wide' || step >= 4 || moves.length === 0)) {
        const leastUncertain = [...byUncertainty]
          .reverse()
          .find((item) => (currentCounts.get(item.m.id) ?? 1) > 1);
        if (leastUncertain) {
          const nextMap = new Map(currentCounts);
          const cur = nextMap.get(leastUncertain.m.id) ?? 2;
          nextMap.set(leastUncertain.m.id, (cur - 1) as 1 | 2);
          tryMove(activeFilters, nextMap);
        }
      }

      moves.sort((a, b) => a.fit - b.fit);
      const bestMove = moves[0];
      if (!bestMove) break;

      if (bestMove.fit < currentFit - 0.01) {
        currentCounts = bestMove.counts;
        selections = bestMove.selections;
        activeFilters = bestMove.filters;
        result = bestMove.res;
        currentFit = bestMove.fit;
      } else if (curCols > maxCols) {
        const belowMax = moves.filter((m) => m.res.columns.length <= maxCols);
        if (belowMax.length > 0) {
          belowMax.sort((a, b) => a.fit - b.fit);
          const jump = belowMax[0];
          currentCounts = jump.counts;
          selections = jump.selections;
          activeFilters = jump.filters;
          result = jump.res;
          currentFit = jump.fit;
        } else {
          break;
        }
      } else {
        break;
      }
    } else {
      // curCols < minCols: relax tight bounds or promote an uncertain match
      if (activeFilters.totalSurpMax < 15) {
        tryMove({ ...activeFilters, totalSurpMax: activeFilters.totalSurpMax + 1 }, currentCounts);
      }
      if (activeFilters.totalSurpMin > 0) {
        tryMove({ ...activeFilters, totalSurpMin: activeFilters.totalSurpMin - 1 }, currentCounts);
      }
      if (activeFilters.drawMax < (strategy === 'contrarian' ? 6 : 4)) {
        tryMove({ ...activeFilters, drawMax: activeFilters.drawMax + 1 }, currentCounts);
      }
      if (activeFilters.drawMin > 0) {
        tryMove({ ...activeFilters, drawMin: activeFilters.drawMin - 1 }, currentCounts);
      }
      if (activeFilters.upsetMax < 10) {
        tryMove({ ...activeFilters, upsetMax: activeFilters.upsetMax + 1 }, currentCounts);
      }
      if (activeFilters.maxSeq1 < 6) {
        tryMove({ ...activeFilters, maxSeq1: activeFilters.maxSeq1 + 1 }, currentCounts);
      }
      if (activeFilters.maxSeqX < 3) {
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
      if (!bestMove) break;

      if (bestMove.fit < currentFit) {
        currentCounts = bestMove.counts;
        selections = bestMove.selections;
        activeFilters = bestMove.filters;
        result = bestMove.res;
        currentFit = bestMove.fit;
      } else {
        const aboveMin = moves.filter((m) => m.res.columns.length >= minCols);
        if (aboveMin.length > 0) {
          aboveMin.sort((a, b) => a.fit - b.fit);
          const lift = aboveMin[0];
          currentCounts = lift.counts;
          selections = lift.selections;
          activeFilters = lift.filters;
          result = lift.res;
          currentFit = lift.fit;
        } else {
          break;
        }
      }
    }

    if (currentFit < bestState.fit) {
      bestState = {
        counts: new Map(currentCounts),
        selections,
        filters: activeFilters,
        result,
        fit: currentFit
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

  const appliedFiltersSummary = formatAppliedFiltersSummary(profile, fixedMode, activeFilters, {
    kapali: finalKapali,
    cifte: finalCifte,
    banko: finalBanko
  });

  const comment = buildProfileStrategyComment({
    profile,
    systemMode: fixedMode,
    strategy,
    matches,
    selections,
    columns: finalCols,
    filters: activeFilters,
    byUncertainty,
    geminiCoupon
  });

  return {
    profile,
    title: PROFILE_META[profile].title,
    subtitle: PROFILE_META[profile].subtitle,
    comment,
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
    comment: chosen.comment ?? data.comment,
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

  const evaluated = evaluateMatchUncertainties(matches, ytChannels, geminiCoupon, strategy);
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
    comment: active.comment,
    activeProfile: active.profile,
    variants,
    appliedFilters: active.appliedFilters,
    systemMode: active.systemMode,
    customGroupIds: active.customGroupIds,
    generatedAtISO: new Date().toISOString(),
    stats: active.stats
  };
}
