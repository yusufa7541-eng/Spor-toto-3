import express from 'express';
import {
  cacheState,
  ensureCacheHydrated,
  GEMINI_COUPON_TTL_MS,
  persistCacheState
} from '../services/cacheStore.ts';
import {
  callGeminiFastJson,
  getActiveGeminiApiKey,
  getEnvGeminiModel,
  getGeminiCooldowns
} from '../services/geminiClient.ts';
import {
  collectMultiSourceIntel,
  runManualFullDataUpdate,
  runMultiSourceBulletinScan
} from '../services/intelService.ts';
import type {
  CachedGeminiMatchItem,
  CachedGeminiWeek,
  MatchInput,
  PickRes
} from '../types.ts';

interface ExistingMatchSeed {
  id: number;
  home: string;
  away: string;
  league: 'TR' | 'EU';
  date: string;
  pct?: { '1': number; X: number; '2': number };
  standings?: { home?: string; away?: string };
  missing?: { home?: string; away?: string };
  lineups?: { home?: string; away?: string };
  note?: string;
}

function normalizeExistingMatches(rawList: unknown): ExistingMatchSeed[] {
  if (!Array.isArray(rawList) || rawList.length !== 15) return [];
  const parsedList = rawList
    .map((raw, idx): ExistingMatchSeed | null => {
      const r = raw as {
        id?: unknown;
        home?: unknown;
        away?: unknown;
        league?: unknown;
        date?: unknown;
        pct?: Record<string, unknown>;
        standings?: { home?: unknown; away?: unknown };
        missing?: { home?: unknown; away?: unknown };
        lineups?: { home?: unknown; away?: unknown };
        note?: unknown;
      };
      const id = typeof r?.id === 'number' && Number.isInteger(r.id) ? r.id : idx + 1;
      const home = typeof r?.home === 'string' ? r.home.trim().slice(0, 80) : '';
      const away = typeof r?.away === 'string' ? r.away.trim().slice(0, 80) : '';
      if (!home || !away) return null;
      const league: 'TR' | 'EU' = r?.league === 'TR' ? 'TR' : 'EU';
      const date =
        typeof r?.date === 'string' && r.date.trim() ? r.date.trim().slice(0, 32) : '-';

      let pct: { '1': number; X: number; '2': number } | undefined;
      if (r?.pct && typeof r.pct === 'object') {
        const p1 = Number(r.pct['1']);
        const pX = Number(r.pct['X'] ?? r.pct['0']);
        const p2 = Number(r.pct['2']);
        if (Number.isFinite(p1) && Number.isFinite(pX) && Number.isFinite(p2) && p1 + pX + p2 > 0) {
          pct = { '1': Math.round(p1), X: Math.round(pX), '2': Math.round(p2) };
        }
      }

      return {
        id,
        home,
        away,
        league,
        date,
        pct,
        standings:
          r?.standings && typeof r.standings === 'object'
            ? {
                home: typeof r.standings.home === 'string' ? r.standings.home.slice(0, 80) : '',
                away: typeof r.standings.away === 'string' ? r.standings.away.slice(0, 80) : ''
              }
            : undefined,
        missing:
          r?.missing && typeof r.missing === 'object'
            ? {
                home: typeof r.missing.home === 'string' ? r.missing.home.slice(0, 140) : '',
                away: typeof r.missing.away === 'string' ? r.missing.away.slice(0, 140) : ''
              }
            : undefined,
        lineups:
          r?.lineups && typeof r.lineups === 'object'
            ? {
                home: typeof r.lineups.home === 'string' ? r.lineups.home.slice(0, 180) : '',
                away: typeof r.lineups.away === 'string' ? r.lineups.away.slice(0, 180) : ''
              }
            : undefined,
        note: typeof r?.note === 'string' ? r.note.slice(0, 140) : undefined
      };
    })
    .filter((x): x is ExistingMatchSeed => x !== null);
  return parsedList.length === 15 ? parsedList : [];
}

// All routes in createGeminiRouter MUST be mounted after authMiddleware (Admin-only!)
export function createGeminiRouter(): express.Router {
  const router = express.Router();
  let inFlightGeminiCoupon: Promise<CachedGeminiWeek> | null = null;

  // 1. Admin-only manual full data refresh ("Verileri Güncelle"): bulletin + odds + squad/injury search
  router.post('/admin/update-data', async (req, res) => {
    try {
      await ensureCacheHydrated();
      const rawMatches = (req.body as { matches?: unknown } | undefined)?.matches;
      const fallbackMatches: MatchInput[] = Array.isArray(rawMatches)
        ? rawMatches
            .map((raw): MatchInput | null => {
              const r = raw as Partial<MatchInput>;
              const id = typeof r?.id === 'number' && Number.isInteger(r.id) ? r.id : 0;
              const home = typeof r?.home === 'string' ? r.home.trim().slice(0, 80) : '';
              const away = typeof r?.away === 'string' ? r.away.trim().slice(0, 80) : '';
              const date = typeof r?.date === 'string' ? r.date.trim().slice(0, 32) : '';
              const league = r?.league === 'TR' || r?.league === 'EU' ? r.league : 'EU';
              return id >= 1 && id <= 15 && home && away ? { id, home, away, date, league } : null;
            })
            .filter((x): x is MatchInput => x !== null)
        : [];

      const result = await runManualFullDataUpdate(fallbackMatches);
      res.json({
        ok: true,
        bulletin: result.bulletin,
        items: result.items,
        updatedAtISO: result.updatedAtISO,
        updatedCount: result.updatedCount,
        provider: result.provider,
        message: result.message
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Veriler güncellenemedi.';
      const low = msg.toLowerCase();
      if (low.includes('429') || low.includes('quota') || low.includes('resource_exhausted')) {
        res.status(429).json({ error: msg });
        return;
      }
      res.status(502).json({ error: msg });
    }
  });

  // 2. Admin-only injury & lineup scans
  const handleBulletinScan = async (req: express.Request, res: express.Response) => {
    try {
      await ensureCacheHydrated();
      const bodyMatches: MatchInput[] = Array.isArray((req.body as { matches?: unknown })?.matches)
        ? (req.body as { matches: unknown[] }).matches
            .map((raw): MatchInput | null => {
              const r = raw as Partial<MatchInput>;
              const id = typeof r?.id === 'number' && Number.isInteger(r.id) ? r.id : 0;
              const home = typeof r?.home === 'string' ? r.home.trim().slice(0, 80) : '';
              const away = typeof r?.away === 'string' ? r.away.trim().slice(0, 80) : '';
              const date = typeof r?.date === 'string' ? r.date.trim().slice(0, 32) : '';
              const league = r?.league === 'TR' || r?.league === 'EU' ? r.league : 'EU';
              return id >= 1 && id <= 15 && home && away ? { id, home, away, date, league } : null;
            })
            .filter((x): x is MatchInput => x !== null)
        : [];

      const cachedMatches =
        cacheState.bulletin.data && Array.isArray(cacheState.bulletin.data.matches)
          ? (cacheState.bulletin.data.matches as MatchInput[])
          : [];

      const targetMatches = bodyMatches.length === 15 ? bodyMatches : cachedMatches;
      if (targetMatches.length === 0) {
        res.status(400).json({ error: 'Taranacak bülten maçları bulunamadı.' });
        return;
      }

      const forceScan = Boolean((req.body as { force?: unknown })?.force);
      const result = await runMultiSourceBulletinScan(targetMatches, forceScan);
      res.json({
        updatedCount: result.updatedCount,
        message: result.message,
        items: cacheState.intel.items,
        updatedAtISO: cacheState.intel.updatedAtISO || new Date().toISOString(),
        provider: cacheState.intel.provider || 'multi-source'
      });
    } catch {
      res.status(502).json({ error: 'Sakatlık ve kadro taraması tamamlanamadı.' });
    }
  };

  router.post('/intel/scan-injuries', handleBulletinScan);
  router.post('/intel/sync-api-football', handleBulletinScan);

  router.post('/intel/refresh-match', async (req, res) => {
    try {
      await ensureCacheHydrated();
      const body = req.body as (Partial<MatchInput> & { forceGemini?: unknown }) | null;
      const id = typeof body?.id === 'number' && Number.isInteger(body.id) ? body.id : 0;
      const home = typeof body?.home === 'string' ? body.home.trim().slice(0, 80) : '';
      const away = typeof body?.away === 'string' ? body.away.trim().slice(0, 80) : '';
      const date = typeof body?.date === 'string' ? body.date.trim().slice(0, 32) : '';
      const league = body?.league === 'TR' || body?.league === 'EU' ? body.league : 'EU';

      if (id < 1 || id > 15 || !home || !away) {
        res.status(400).json({ error: 'Geçersiz maç bilgisi.' });
        return;
      }

      const match: MatchInput = { id, home, away, date, league };
      const { items, warning } = await collectMultiSourceIntel([match], {
        preferGemini: body?.forceGemini === true
      });
      const item = items[0];
      const updatedAtISO = new Date().toISOString();

      if (Array.isArray(cacheState.intel.items)) {
        const idx = cacheState.intel.items.findIndex((x) => x.id === id);
        if (idx >= 0) cacheState.intel.items[idx] = item;
        else cacheState.intel.items.push(item);
        await persistCacheState(['intel']);
      }

      res.json({
        item,
        updatedAtISO,
        warning
      });
    } catch {
      res.status(502).json({ error: 'Maç sakatlık verisi yenilenemedi.' });
    }
  });

  // 3. Admin-only fast cached-DB Gemini coupon generator (NO googleSearch, 1 queued JSON call)
  router.post('/gemini/coupon', async (req, res) => {
    let modelName = getEnvGeminiModel();
    let usedManualMode = false;
    try {
      await ensureCacheHydrated();
      const apiKey = getActiveGeminiApiKey();
      if (!apiKey) {
        res.status(400).json({
          error:
            'GEMINI_API_KEY sunucu ortamında tanımlı değil. Lütfen sunucu ortam değişkenlerinden GEMINI_API_KEY ekleyin.'
        });
        return;
      }

      const body = (req.body || {}) as {
        minTL?: unknown;
        maxTL?: unknown;
        unitPrice?: unknown;
        strategy?: unknown;
        clientDate?: unknown;
        lockedPicks?: unknown;
        filterSummary?: unknown;
        currentMatches?: unknown;
        targetDoubles?: unknown;
        targetTriples?: unknown;
        forceRefresh?: unknown;
        manualBulletinText?: unknown;
      };

      const manualBulletinText =
        typeof body.manualBulletinText === 'string' ? body.manualBulletinText.trim().slice(0, 12000) : '';
      const hasManualBulletin = manualBulletinText.length >= 20;
      usedManualMode = hasManualBulletin;
      const forceRefresh = body.forceRefresh === true || hasManualBulletin;

      const targetDoubles =
        typeof body.targetDoubles === 'number' &&
        Number.isInteger(body.targetDoubles) &&
        body.targetDoubles >= 0 &&
        body.targetDoubles <= 15
          ? body.targetDoubles
          : null;
      const targetTriples =
        typeof body.targetTriples === 'number' &&
        Number.isInteger(body.targetTriples) &&
        body.targetTriples >= 0 &&
        body.targetTriples <= 15
          ? body.targetTriples
          : null;
      const hasExactStructure =
        targetDoubles !== null && targetTriples !== null && targetDoubles + targetTriples <= 15;
      const targetBankos = hasExactStructure ? 15 - targetDoubles! - targetTriples! : null;

      const unitPrice = 10;
      const rawMin = typeof body.minTL === 'number' && Number.isFinite(body.minTL) ? body.minTL : 300;
      const rawMax = typeof body.maxTL === 'number' && Number.isFinite(body.maxTL) ? body.maxTL : 400;
      const minTL = Math.max(10, Math.min(100000, Math.round(rawMin / 10) * 10));
      const maxTL = Math.max(minTL, Math.min(100000, Math.round(rawMax / 10) * 10));
      const minCols = Math.max(1, Math.floor(minTL / unitPrice));
      const maxCols = Math.max(minCols, Math.floor(maxTL / unitPrice));
      const targetCols = Math.round((minCols + maxCols) / 2);

      const strategy: 'balanced' | 'safe' | 'contrarian' =
        body.strategy === 'safe' || body.strategy === 'contrarian' ? body.strategy : 'balanced';

      const strategyLabels = {
        balanced: 'İdeal Dengeli',
        safe: 'Banko Ağırlıklı',
        contrarian: 'Sürpriz / Yüksek İkramiye'
      };

      const todayStr = new Date().toLocaleDateString('tr-TR');

      const normalizePickToken = (p: unknown): PickRes | null => {
        if (p === '1' || p === '2') return p;
        if (p === 'X' || p === 'x' || p === '0' || p === 0) return 'X';
        return null;
      };

      const sanitizedLocks: Record<number, PickRes[]> = {};
      if (body.lockedPicks && typeof body.lockedPicks === 'object') {
        for (const [k, val] of Object.entries(body.lockedPicks as Record<string, unknown>)) {
          const id = parseInt(k, 10);
          if (!Number.isInteger(id) || id < 1 || id > 15 || !Array.isArray(val)) continue;
          const clean = Array.from(
            new Set(val.map(normalizePickToken).filter((x): x is PickRes => x !== null))
          );
          if (clean.length > 0) {
            sanitizedLocks[id] = ['1', 'X', '2'].filter((o) =>
              clean.includes(o as PickRes)
            ) as PickRes[];
          }
        }
      }

      const buildCustomizedMatches = (sourceMatches: CachedGeminiMatchItem[]) => {
        const cloned: CachedGeminiMatchItem[] = sourceMatches.map((mItem) => ({
          ...mItem,
          pct: { ...mItem.pct },
          picks: [...mItem.picks],
          analysis: [...mItem.analysis]
        }));

        const orderByStrategy = (mItem: CachedGeminiMatchItem): PickRes[] => {
          const scores: Record<PickRes, number> = {
            '1': mItem.pct['1'] + (mItem.picks.includes('1') ? 35 : 0),
            X: mItem.pct.X + (mItem.picks.includes('X') ? 35 : 0),
            '2': mItem.pct['2'] + (mItem.picks.includes('2') ? 35 : 0)
          };
          if (strategy === 'contrarian') {
            scores.X += mItem.pct.X >= 24 ? 10 : 5;
            const minSide: PickRes = mItem.pct['1'] <= mItem.pct['2'] ? '1' : '2';
            scores[minSide] += 12;
          } else if (strategy === 'safe') {
            const top: PickRes =
              mItem.pct['1'] >= mItem.pct.X && mItem.pct['1'] >= mItem.pct['2']
                ? '1'
                : mItem.pct['2'] >= mItem.pct.X
                  ? '2'
                  : 'X';
            scores[top] += 18;
          }
          return (['1', 'X', '2'] as PickRes[]).sort((a, b) => scores[b] - scores[a]);
        };

        const uncertaintyScore = (mItem: CachedGeminiMatchItem): number => {
          const s = (['1', 'X', '2'] as PickRes[]).sort((a, b) => mItem.pct[b] - mItem.pct[a]);
          const geminiPickSpread = (mItem.picks.length - 1) * 28;
          const base = 100 - (mItem.pct[s[0]] - mItem.pct[s[1]]) + geminiPickSpread;
          if (strategy === 'contrarian') return base + (mItem.pct.X >= 26 ? 6 : 0);
          return base;
        };

        const setLen = (mItem: CachedGeminiMatchItem, len: 1 | 2 | 3) => {
          const existingClean = (['1', 'X', '2'] as PickRes[]).filter((o) =>
            mItem.picks.includes(o)
          );
          if (existingClean.length === len) {
            mItem.picks = existingClean;
            mItem.status = len === 1 ? 'Banko' : len === 2 ? 'Çifte' : 'Kapalı';
            return;
          }
          const s = orderByStrategy(mItem);
          const chosen = s.slice(0, len);
          mItem.picks = (['1', 'X', '2'] as PickRes[]).filter((o) => chosen.includes(o));
          mItem.status = len === 1 ? 'Banko' : len === 2 ? 'Çifte' : 'Kapalı';
        };

        for (const mItem of cloned) {
          if (sanitizedLocks[mItem.id]) {
            mItem.picks = [...sanitizedLocks[mItem.id]];
            mItem.status =
              mItem.picks.length === 1 ? 'Banko' : mItem.picks.length === 2 ? 'Çifte' : 'Kapalı';
          }
        }

        let desiredDoubles = targetDoubles;
        let desiredTriples = targetTriples;

        if (!hasExactStructure) {
          let bestC = 5;
          let bestK = 0;
          let bestCols = 32;
          let bestDist = Infinity;
          for (let k = 0; k <= 3; k++) {
            for (let c = 0; c <= 10; c++) {
              const cols = Math.pow(2, c) * Math.pow(3, k);
              if (cols >= minCols && cols <= maxCols) {
                const dist = Math.abs(cols - targetCols);
                if (dist < bestDist || (dist === bestDist && k < bestK)) {
                  bestDist = dist;
                  bestC = c;
                  bestK = k;
                  bestCols = cols;
                }
              }
            }
          }
          if (bestDist === Infinity) {
            bestCols = 1;
            bestC = 0;
            bestK = 0;
            for (let c = 1; c <= 8; c++) {
              const cols = Math.pow(2, c);
              if (cols <= maxCols && cols > bestCols) {
                bestCols = cols;
                bestC = c;
              }
            }
          }
          desiredDoubles = bestC;
          desiredTriples = bestK;
        }

        const unlocked = cloned.filter((mItem) => !sanitizedLocks[mItem.id]);
        const lockedDoubles = cloned.filter(
          (mItem) => sanitizedLocks[mItem.id] && mItem.picks.length === 2
        ).length;
        const lockedTriples = cloned.filter(
          (mItem) => sanitizedLocks[mItem.id] && mItem.picks.length === 3
        ).length;

        const needTriples = Math.min(
          unlocked.length,
          Math.max(0, (desiredTriples ?? 0) - lockedTriples)
        );
        const needDoubles = Math.min(
          Math.max(0, unlocked.length - needTriples),
          Math.max(0, (desiredDoubles ?? 0) - lockedDoubles)
        );

        const rankedUnlocked = [...unlocked].sort(
          (a, b) => uncertaintyScore(b) - uncertaintyScore(a)
        );
        rankedUnlocked.forEach((mItem, i) => {
          if (i < needTriples) setLen(mItem, 3);
          else if (i < needTriples + needDoubles) setLen(mItem, 2);
          else setLen(mItem, 1);
        });

        return cloned;
      };

      // Always read ONLY already-cached DB bulletin & intel (ZERO live web search during coupon generation)
      const clientMatches = !hasManualBulletin ? normalizeExistingMatches(body.currentMatches) : [];
      const dbMatches = !hasManualBulletin
        ? normalizeExistingMatches(cacheState.bulletin.data?.matches)
        : [];
      const existingBulletinMatches =
        clientMatches.length === 15 ? clientMatches : dbMatches;

      if (!hasManualBulletin && existingBulletinMatches.length !== 15) {
        res.status(400).json({
          error:
            'Kayıtlı bülten bulunamadı. Önce üstteki "Verileri Güncelle" butonuna basarak güncel bülteni çekin veya "Bülteni Manuel Yapıştır" alanını kullanın.'
        });
        return;
      }

      const currentFixtureSig = existingBulletinMatches
        .map((m) => `${m.id}:${m.home}|${m.away}`)
        .join(',');

      const cachedWeek = cacheState.geminiWeek;
      const isCachedFresh =
        !forceRefresh &&
        !hasManualBulletin &&
        cachedWeek &&
        cachedWeek.modelUsed === modelName &&
        cachedWeek.researchMode === 'cached-db' &&
        cachedWeek.fixtureSignature === currentFixtureSig &&
        cachedWeek.matches.length === 15 &&
        Date.now() - cachedWeek.fetchedAt < GEMINI_COUPON_TTL_MS;

      if (isCachedFresh && cachedWeek) {
        const customized = buildCustomizedMatches(cachedWeek.matches);
        res.json({
          weekTitle: cachedWeek.weekTitle,
          strategySummary: `${cachedWeek.strategySummary || strategyLabels[strategy]} · (Veritabanı kupon önbelleğinden 0 kota ile uyarlandı)`,
          searchDateLabel: cachedWeek.searchDateLabel,
          generatedAtISO: new Date().toISOString(),
          modelUsed: cachedWeek.modelUsed,
          fromCache: true,
          cachedAtISO: cachedWeek.generatedAtISO,
          matches: customized,
          groundingSources: cachedWeek.groundingSources
        });
        return;
      }

      const { fastCooldownUntil } = getGeminiCooldowns();
      if (Date.now() < fastCooldownUntil) {
        if (
          !hasManualBulletin &&
          cachedWeek &&
          cachedWeek.matches.length === 15 &&
          cachedWeek.fixtureSignature === currentFixtureSig
        ) {
          const customized = buildCustomizedMatches(cachedWeek.matches);
          res.json({
            weekTitle: cachedWeek.weekTitle,
            strategySummary: `${strategyLabels[strategy]} · ${minTL}–${maxTL} TL (Kota koruması nedeniyle son önbellekten hazırlandı)`,
            searchDateLabel: cachedWeek.searchDateLabel,
            generatedAtISO: new Date().toISOString(),
            modelUsed: cachedWeek.modelUsed,
            fromCache: true,
            cachedAtISO: cachedWeek.generatedAtISO,
            matches: customized,
            groundingSources: cachedWeek.groundingSources
          });
          return;
        }
        res.status(429).json({
          error:
            'Gemini API ücretsiz kota soğuma süresi aktif (yaklaşık 60 sn). Bu sırada "Hızlı İstatistik Motoru" ile kotasız kupon üretebilirsiniz.'
        });
        return;
      }

      const runSingleFastCouponCall = async (): Promise<CachedGeminiWeek> => {
        const intelById = new Map(cacheState.intel.items.map((it) => [it.id, it]));
        const lockLines = Object.entries(sanitizedLocks).map(([id, picks]) => {
          const display = picks.map((p) => (p === 'X' ? '0 (X)' : p)).join('-');
          return `Maç ${id}: [${display}]`;
        });

        const fsObj =
          body.filterSummary && typeof body.filterSummary === 'object'
            ? (body.filterSummary as Record<string, unknown>)
            : {};
        const filterTextLines: string[] = [];
        if (typeof fsObj.systemMode === 'string') {
          filterTextLines.push(`Sistem: ${fsObj.systemMode}`);
        }
        if (typeof fsObj.totalSurpMin === 'number' && typeof fsObj.totalSurpMax === 'number') {
          filterTextLines.push(`Sürpriz:${fsObj.totalSurpMin}-${fsObj.totalSurpMax}`);
        }
        if (typeof fsObj.drawMin === 'number' && typeof fsObj.drawMax === 'number') {
          filterTextLines.push(`Beraberlik:${fsObj.drawMin}-${fsObj.drawMax}`);
        }

        const structureRuleLine = hasExactStructure
          ? `Dağılım: Tam ${targetDoubles} Çifte, ${targetTriples} Kapalı, ${targetBankos} Banko.`
          : `Bütçe: ${minTL}-${maxTL} TL (${minCols}-${maxCols} kolon, hedef ~${targetCols}).`;

        const cachedMatchLines = existingBulletinMatches
          .map((m) => {
            const it = intelById.get(m.id);
            const pctStr = m.pct ? `Oran:%${m.pct['1']}/%${m.pct.X}/%${m.pct['2']}` : '';
            const formStr =
              it?.formHome?.length || it?.formAway?.length
                ? `Form:[${(it?.formHome || []).join('')}-${(it?.formAway || []).join('')}]`
                : '';
            const stStr =
              it?.standingsHome || it?.standingsAway
                ? `Puan:[${it?.standingsHome || '-'} | ${it?.standingsAway || '-'}]`
                : '';
            const missHome = it?.missingHome || m.missing?.home || '';
            const missAway = it?.missingAway || m.missing?.away || '';
            const missStr =
              missHome || missAway ? `Eksik:[${missHome || '-'} | ${missAway || '-'}]` : '';
            const hiStr = it?.highlight ? `Not:${it.highlight}` : '';
            return [
              `${m.id}. ${m.home} - ${m.away} (${m.league}, ${m.date})`,
              pctStr,
              formStr,
              stStr,
              missStr,
              hiStr
            ]
              .filter(Boolean)
              .join(' | ');
          })
          .join('\n');

        const systemInstruction = hasManualBulletin
          ? [
              `Bugünün tarihi: ${todayStr}. Sen Spor Toto veri analistisin.`,
              '1. Kullanıcının yapıştırdığı Nesine / Spor Toto bülten metninden 15 maçı (takımlar, lig TR/EU, tarih/saat ve oynanma yüzdeleri 1/X/2) çıkar; metinde yüzde yoksa takım gücüne göre gerçekçi dağıt (toplam 100).',
              `2. ${structureRuleLine} Strateji: ${strategyLabels[strategy]}.`,
              '3. Picks formatı: ["1"], ["X"], ["2"], ["1","X"], ["1","2"], ["X","2"], ["1","X","2"]. Banko ve çifte tercihlerde en ideal seçeneği koru; gereksiz beraberlik yığılması yapma.',
              '4. SADECE geçerli JSON ver. Her maçta "reason" en fazla 10 kelime, "analysis" ise en fazla 2 kısa madde olsun.',
              'Şema: {"weekTitle":"...","strategySummary":"...","matches":[{"id":1,"home":"...","away":"...","league":"TR"|"EU","date":"GG.AA SS:DD","pct":{"1":55,"X":25,"2":20},"picks":["1"],"reason":"...","analysis":["...","..."]}]}'
            ].join('\n')
          : [
              `Bugünün tarihi: ${todayStr}. Sen Spor Toto veri ve risk analistisin. Web araması yapmadan yalnızca veritabanından sana verilen bu haftanın bülten oranları, form, puan durumu ve sakatlık verilerini değerlendir.`,
              `1. ${structureRuleLine} Strateji: ${strategyLabels[strategy]}.`,
              '2. Her maç için veri temelli olasılık tahminini ("pct": {"1":..,"X":..,"2":..}, toplamı 100), kupon tercihini ("picks": ["1"], ["X"], ["2"], ["1","X"], ["1","2"], ["X","2"], ["1","X","2"]), kısa gerekçeyi ("reason", max 10 kelime) ve en fazla 2 kısa analiz maddesini ("analysis") yaz.',
              '3. Banko ve çiftelerde gereksiz beraberlik (X) şişirmesi yapma; yüksek ihtimalli favoriyi ve form/sakatlık avantajını koru.',
              '4. SADECE geçerli JSON döndür. Tüm 15 maçı (id 1..15) eksiksiz ver.',
              'Şema: {"weekTitle":"...","strategySummary":"...","matches":[{"id":1,"pct":{"1":55,"X":25,"2":20},"picks":["1"],"reason":"...","analysis":["...","..."]}]}'
            ].join('\n');

        const promptParts = hasManualBulletin
          ? [
              `Bugünün tarihi: ${todayStr}. Aşağıdaki yapıştırılan bültenden 15 maçlık kupon oluştur:`,
              `--- YAPISTIRILAN BULTEN ---\n${manualBulletinText}\n--- BITIS ---`,
              `Bütçe: ${minTL}–${maxTL} TL (${minCols}–${maxCols} kolon). Strateji: ${strategyLabels[strategy]}.`,
              filterTextLines.length > 0 ? `Filtreler: ${filterTextLines.join(', ')}` : '',
              lockLines.length > 0 ? `Kilitler: ${lockLines.join(', ')}` : '',
              'Yalnızca 15 maçlık geçerli JSON döndür.'
            ].filter(Boolean)
          : [
              `Bugünün tarihi: ${todayStr}. Veritabanında kayıtlı güncel hafta bülteni ve analiz verileri:`,
              cachedMatchLines,
              `Bütçe: ${minTL}–${maxTL} TL (${minCols}–${maxCols} kolon). ${
                hasExactStructure
                  ? `Sistem: ${targetDoubles} Çifte + ${targetTriples} Kapalı + ${targetBankos} Banko.`
                  : ''
              } Strateji: ${strategyLabels[strategy]}.`,
              filterTextLines.length > 0 ? `Filtreler: ${filterTextLines.join(', ')}` : '',
              lockLines.length > 0 ? `Kilitler: ${lockLines.join(', ')}` : '',
              'Yalnızca 15 maçlık geçerli JSON döndür.'
            ].filter(Boolean);

        const { response, model } = await callGeminiFastJson({
          prompt: promptParts.join('\n'),
          systemInstruction
        });
        modelName = model;

        const rawText = (response.text || '').trim();
        if (!rawText) throw new Error('EMPTY_RESPONSE');

        interface RawGeminiMatchRow {
          id?: unknown;
          home?: unknown;
          away?: unknown;
          league?: unknown;
          date?: unknown;
          pct?: Record<string, unknown>;
          picks?: unknown;
          reason?: unknown;
          analysis?: unknown;
        }

        const fenced = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i);
        const stripped = (fenced ? fenced[1] : rawText).trim();
        const firstBrace = stripped.indexOf('{');
        const lastBrace = stripped.lastIndexOf('}');
        const jsonText =
          firstBrace >= 0 && lastBrace > firstBrace
            ? stripped.slice(firstBrace, lastBrace + 1)
            : null;

        let parsed: {
          weekTitle?: string;
          strategySummary?: string;
          matches?: RawGeminiMatchRow[];
        } = {};

        if (jsonText) {
          const cleanJson = jsonText
            .replace(/,\s*([}\]])/g, '$1')
            .replace(/[\u0000-\u0019]+/g, ' ');
          try {
            parsed = JSON.parse(cleanJson) as typeof parsed;
          } catch {
            parsed = {};
          }
        }

        if (!Array.isArray(parsed.matches) || parsed.matches.length === 0) {
          const recoveredRows: RawGeminiMatchRow[] = [];
          const cleanRaw = stripped.replace(/[\u0000-\u0019]+/g, ' ');
          let depth = 0;
          let startIdx = -1;
          let inStr = false;
          let escaped = false;
          for (let i = 0; i < cleanRaw.length; i++) {
            const ch = cleanRaw[i];
            if (escaped) {
              escaped = false;
              continue;
            }
            if (ch === '\\' && inStr) {
              escaped = true;
              continue;
            }
            if (ch === '"') {
              inStr = !inStr;
              continue;
            }
            if (inStr) continue;
            if (ch === '{') {
              if (depth === 0) startIdx = i;
              depth++;
            } else if (ch === '}' && depth > 0) {
              depth--;
              if (depth === 0 && startIdx >= 0) {
                const candidate = cleanRaw.slice(startIdx, i + 1);
                if (/"id"\s*:/.test(candidate) && /"picks"\s*:/.test(candidate)) {
                  try {
                    const obj = JSON.parse(candidate.replace(/,\s*([}\]])/g, '$1')) as RawGeminiMatchRow;
                    if (obj && typeof obj === 'object' && 'id' in obj) recoveredRows.push(obj);
                  } catch {
                    // skip broken fragment
                  }
                }
                startIdx = -1;
              }
            }
          }
          if (recoveredRows.length > 0) parsed.matches = recoveredRows;
        }

        const rawMatchRows = Array.isArray(parsed.matches) ? parsed.matches : [];
        if (hasManualBulletin && rawMatchRows.length < 15) {
          throw new Error(
            !jsonText ? 'INVALID_JSON' : `INCOMPLETE_MATCHES:${rawMatchRows.length}`
          );
        }
        if (!hasManualBulletin && rawMatchRows.length === 0) {
          throw new Error('EMPTY_JSON_MATCHES');
        }

        const rawById = new Map<number, RawGeminiMatchRow>();
        rawMatchRows.forEach((row, idx) => {
          const rid = typeof row.id === 'number' && Number.isInteger(row.id) ? row.id : idx + 1;
          if (!rawById.has(rid)) rawById.set(rid, row);
        });

        const loopSource = hasManualBulletin ? rawMatchRows.slice(0, 15) : existingBulletinMatches;
        const normalizedMatches: CachedGeminiMatchItem[] = loopSource.map((item, idx) => {
          const existing = hasManualBulletin ? undefined : (item as ExistingMatchSeed);
          const raw: RawGeminiMatchRow = hasManualBulletin
            ? (item as RawGeminiMatchRow)
            : rawById.get(existing!.id) ?? rawMatchRows[idx] ?? {};
          const id = existing?.id ?? idx + 1;
          const home =
            existing?.home ||
            (typeof raw.home === 'string' && raw.home.trim() ? raw.home.trim() : `Ev Sahibi ${id}`);
          const away =
            existing?.away ||
            (typeof raw.away === 'string' && raw.away.trim() ? raw.away.trim() : `Deplasman ${id}`);
          const league: 'TR' | 'EU' = existing?.league ?? (raw.league === 'TR' ? 'TR' : 'EU');
          const date =
            existing?.date ||
            (typeof raw.date === 'string' && raw.date.trim() ? raw.date.trim() : 'Hafta Sonu');

          const fallbackPct = existing?.pct ?? { '1': 40, X: 28, '2': 32 };
          const pRaw1 = Number(raw.pct?.['1']);
          const pRawX = Number(raw.pct?.['X'] ?? raw.pct?.['0']);
          const pRaw2 = Number(raw.pct?.['2']);
          let p1 = Number.isFinite(pRaw1) && pRaw1 >= 0 ? Math.round(pRaw1) : fallbackPct['1'];
          let pX = Number.isFinite(pRawX) && pRawX >= 0 ? Math.round(pRawX) : fallbackPct.X;
          let p2 = Number.isFinite(pRaw2) && pRaw2 >= 0 ? Math.round(pRaw2) : fallbackPct['2'];
          const sum = p1 + pX + p2;
          if (sum <= 0) {
            p1 = fallbackPct['1'];
            pX = fallbackPct.X;
            p2 = fallbackPct['2'];
          } else if (sum !== 100) {
            p1 = Math.round((p1 / sum) * 100);
            pX = Math.round((pX / sum) * 100);
            p2 = Math.max(0, 100 - p1 - pX);
          }

          let picks: PickRes[] = [];
          if (Array.isArray(raw.picks)) {
            const mapped = Array.from(
              new Set(raw.picks.map(normalizePickToken).filter((x): x is PickRes => x !== null))
            );
            picks = (['1', 'X', '2'] as PickRes[]).filter((o) => mapped.includes(o));
          }
          if (picks.length === 0) {
            const topPick: PickRes = p1 >= pX && p1 >= p2 ? '1' : p2 >= pX ? '2' : 'X';
            picks = [topPick];
          }

          const status: 'Banko' | 'Çifte' | 'Kapalı' =
            picks.length === 1 ? 'Banko' : picks.length === 2 ? 'Çifte' : 'Kapalı';
          const reason =
            typeof raw.reason === 'string' && raw.reason.trim()
              ? raw.reason.trim()
              : 'Kayıtlı bülten oranları, form ve eksik analizine göre seçildi.';
          const rawAnalysis = Array.isArray(raw.analysis)
            ? raw.analysis
                .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
                .map((x) => x.trim())
                .slice(0, 3)
            : [];
          const analysis = rawAnalysis.length > 0 ? rawAnalysis : [reason];

          return {
            id,
            home,
            away,
            league,
            date,
            pct: { '1': p1, X: pX, '2': p2 },
            picks,
            status,
            reason,
            analysis
          };
        });

        const weekNum =
          typeof cacheState.bulletin.data?.week === 'number'
            ? (cacheState.bulletin.data.week as number)
            : undefined;
        const freshWeek: CachedGeminiWeek = {
          weekNo: weekNum,
          searchDateLabel: todayStr,
          fixtureSignature: currentFixtureSig,
          researchMode: hasManualBulletin ? 'manual' : 'cached-db',
          weekTitle:
            typeof parsed.weekTitle === 'string' && parsed.weekTitle.trim()
              ? parsed.weekTitle.trim()
              : weekNum
                ? `${weekNum}. Hafta Spor Toto Kuponu`
                : `Güncel Spor Toto Bülteni (${todayStr})`,
          strategySummary:
            typeof parsed.strategySummary === 'string' && parsed.strategySummary.trim()
              ? parsed.strategySummary.trim()
              : `${strategyLabels[strategy]} stratejisiyle ${minTL}–${maxTL} TL bütçe için hazırlandı.`,
          generatedAtISO: new Date().toISOString(),
          fetchedAt: Date.now(),
          modelUsed: modelName,
          matches: normalizedMatches,
          groundingSources: []
        };

        cacheState.geminiWeek = freshWeek;
        await persistCacheState(['gemini_week']);
        return freshWeek;
      };

      let freshWeek: CachedGeminiWeek;
      if (hasManualBulletin) {
        freshWeek = await runSingleFastCouponCall();
      } else if (inFlightGeminiCoupon) {
        freshWeek = await inFlightGeminiCoupon;
      } else {
        inFlightGeminiCoupon = runSingleFastCouponCall().finally(() => {
          inFlightGeminiCoupon = null;
        });
        freshWeek = await inFlightGeminiCoupon;
      }

      modelName = freshWeek.modelUsed;
      const customizedMatches = buildCustomizedMatches(freshWeek.matches);

      res.json({
        weekTitle: freshWeek.weekTitle,
        strategySummary: freshWeek.strategySummary,
        searchDateLabel: freshWeek.searchDateLabel,
        generatedAtISO: freshWeek.generatedAtISO,
        modelUsed: freshWeek.modelUsed,
        fromCache: false,
        matches: customizedMatches,
        groundingSources: freshWeek.groundingSources
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const low = msg.toLowerCase();
      if (
        low.includes('api key not valid') ||
        low.includes('api_key_invalid') ||
        low.includes('unauthorized') ||
        low.includes('permission denied') ||
        low.includes('401') ||
        low.includes('403')
      ) {
        res.status(400).json({
          code: 'GEMINI_KEY_INVALID',
          error:
            'GEMINI_API_KEY geçersiz veya yetkisiz görünüyor. Lütfen sunucu ortamında geçerli bir Gemini API anahtarı (AIza...) tanımlayın.'
        });
        return;
      }
      if (low.includes('quota') || low.includes('resource_exhausted') || low.includes('429')) {
        res.status(429).json({
          error: usedManualMode
            ? 'Gemini API kota sınırına ulaşıldı. Lütfen kısa süre sonra tekrar deneyin.'
            : 'Gemini API ücretsiz kota sınırına (429) ulaşıldı. Sistem 15 sn bekleyip tekrar denedi; lütfen 1 dakika sonra tekrar deneyin veya Hızlı İstatistik Motorunu kullanın.'
        });
        return;
      }
      if (low.includes('404') || low.includes('not found')) {
        res.status(404).json({
          error: `İstenen Gemini modeli (${modelName}) bu anahtar veya bölgede erişilebilir değil: ${msg}`
        });
        return;
      }
      res.status(502).json({
        error: `Kupon Gemini ile hazırlanırken hata oluştu: ${msg.slice(0, 220)}`
      });
    }
  });

  return router;
}
