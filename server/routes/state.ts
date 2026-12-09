import express from 'express';
import { loadSyncedState, saveSyncedState } from '../db.ts';
import {
  buildMatchPairSignature,
  cacheState,
  ensureCacheHydrated
} from '../services/cacheStore.ts';
import { buildTemplateBulletin, fetchIndependentBulletin } from '../services/intelService.ts';
import { fetchLiveScoresForMatches, lookupTeamLogoUrl } from '../services/liveScores.ts';
import type { MatchInput } from '../types.ts';

function sanitizeMatchesInput(rawList: unknown): MatchInput[] {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .map((raw): MatchInput | null => {
      const r = raw as Partial<MatchInput>;
      const id = typeof r?.id === 'number' && Number.isInteger(r.id) ? r.id : 0;
      const home = typeof r?.home === 'string' ? r.home.trim().slice(0, 80) : '';
      const away = typeof r?.away === 'string' ? r.away.trim().slice(0, 80) : '';
      const date = typeof r?.date === 'string' ? r.date.trim().slice(0, 32) : '';
      const league = r?.league === 'TR' || r?.league === 'EU' ? r.league : 'EU';
      return id >= 1 && id <= 15 && home && away ? { id, home, away, date, league } : null;
    })
    .filter((x): x is MatchInput => x !== null);
}

// Public read-only endpoints accessible in Guest & Admin mode (zero private data, zero Gemini quota)
export function createPublicStateRouter(): express.Router {
  const router = express.Router();

  router.get('/auto-data', async (_req, res) => {
    try {
      await ensureCacheHydrated();

      // Never trigger Gemini or automatic web search on app load / tab switch.
      // Only seed the public fixture list once via free HTML scrape if Neon has never cached a bulletin yet.
      let bulletinData = cacheState.bulletin.data;
      if (!bulletinData) {
        bulletinData = (await fetchIndependentBulletin()) ?? buildTemplateBulletin();
      }

      const activeMatches = Array.isArray(bulletinData.matches)
        ? (bulletinData.matches as MatchInput[])
        : [];
      const activeWeek = typeof bulletinData.week === 'number' ? bulletinData.week : 0;
      const activeSig = activeMatches.length === 15 ? buildMatchPairSignature(activeMatches) : '';

      // Strict Week Isolation for YouTube picks/comments: NEVER leak older week predictions under new matches
      const cachedYt = cacheState.youtubeWeek;
      const ytMatchesWeek =
        cachedYt &&
        Array.isArray(cachedYt.channels) &&
        (activeWeek > 0 ? cachedYt.weekNo === activeWeek : true) &&
        (!cachedYt.fixtureSignature || !activeSig || cachedYt.fixtureSignature === activeSig);

      // Read-only Gemini showcase coupon for current week/fixture (zero quota for Guests)
      const cachedGem = cacheState.geminiWeek;
      const gemMatchesWeek =
        cachedGem &&
        Array.isArray(cachedGem.matches) &&
        cachedGem.matches.length === 15 &&
        ((activeSig && cachedGem.fixtureSignature === activeSig) ||
          (activeWeek > 0 && cachedGem.weekNo === activeWeek));

      const showcaseGemini = gemMatchesWeek
        ? {
            weekNo: cachedGem.weekNo ?? activeWeek,
            fixtureSignature: cachedGem.fixtureSignature ?? activeSig,
            weekTitle: cachedGem.weekTitle,
            strategySummary: cachedGem.strategySummary,
            searchDateLabel: cachedGem.searchDateLabel,
            generatedAtISO: cachedGem.generatedAtISO,
            modelUsed: cachedGem.modelUsed,
            matches: cachedGem.matches,
            groundingSources: cachedGem.groundingSources || []
          }
        : null;

      const lastManualUpdateISO =
        cacheState.manualUpdateMeta?.updatedAtISO ||
        cacheState.intel.updatedAtISO ||
        (cacheState.bulletin.fetchedAt
          ? new Date(cacheState.bulletin.fetchedAt).toISOString()
          : null);

      res.json({
        bulletin: bulletinData,
        bulletinFetchedAt: cacheState.bulletin.fetchedAt
          ? new Date(cacheState.bulletin.fetchedAt).toISOString()
          : null,
        lastManualUpdateISO,
        intel: {
          items: cacheState.intel.items,
          updatedAtISO: cacheState.intel.updatedAtISO || null,
          pending: false,
          provider: cacheState.intel.provider || 'multi-source'
        },
        youtubeWeek: ytMatchesWeek ? cachedYt : null,
        showcaseGemini
      });
    } catch {
      res.status(502).json({ error: 'Önbellek veri servisine şu an ulaşılamıyor.' });
    }
  });

  router.get('/live-state', async (_req, res) => {
    await ensureCacheHydrated();
    const data =
      cacheState.bulletin.data ?? (await fetchIndependentBulletin()) ?? buildTemplateBulletin();
    res.json(data);
  });

  const handleLiveScores = async (req: express.Request, res: express.Response) => {
    try {
      await ensureCacheHydrated();
      const rawBody = req.body as { matches?: unknown } | undefined;
      const bodyMatches = sanitizeMatchesInput(rawBody?.matches);
      const cachedMatches =
        cacheState.bulletin.data && Array.isArray(cacheState.bulletin.data.matches)
          ? (cacheState.bulletin.data.matches as MatchInput[])
          : [];

      const targetMatches = bodyMatches.length === 15 ? bodyMatches : cachedMatches;
      if (targetMatches.length === 0) {
        res.json({ items: [], hasLive: false, updatedAtISO: new Date().toISOString() });
        return;
      }

      const result = await fetchLiveScoresForMatches(targetMatches);
      res.json(result);
    } catch {
      res.status(502).json({ error: 'Canlı skorlar şu an alınamıyor.' });
    }
  };

  router.get('/live-scores', handleLiveScores);
  router.post('/live-scores', handleLiveScores);

  router.get('/team-logo', async (req, res) => {
    try {
      const rawName = typeof req.query.name === 'string' ? req.query.name.trim() : '';
      if (!rawName) {
        res.status(400).json({ error: 'Takım adı gerekli.' });
        return;
      }
      const logoUrl = await lookupTeamLogoUrl(rawName);
      res.json({ logoUrl });
    } catch {
      res.json({ logoUrl: null });
    }
  });

  return router;
}

// Protected Admin-only Neon PostgreSQL vault endpoints (requires authMiddleware)
export function createAdminStateRouter(): express.Router {
  const router = express.Router();

  router.get('/state', async (_req, res) => {
    try {
      const record = await loadSyncedState();
      if (!record) {
        res.json({ exists: false, state: null, version: 0, updatedAtISO: null });
        return;
      }
      res.json({
        exists: true,
        state: record.state,
        version: record.version,
        updatedAtISO: record.updatedAtISO
      });
    } catch {
      res.status(502).json({ error: 'Senkronize durum okunamadı.' });
    }
  });

  router.put('/state', async (req, res) => {
    try {
      const body = req.body as { state?: unknown; expectedVersion?: unknown } | null;
      if (!body || typeof body.state !== 'object' || body.state === null || Array.isArray(body.state)) {
        res.status(400).json({ error: 'Geçersiz durum verisi.' });
        return;
      }
      const expectedVersion =
        typeof body.expectedVersion === 'number' &&
        Number.isInteger(body.expectedVersion) &&
        body.expectedVersion >= 0
          ? body.expectedVersion
          : undefined;

      const result = await saveSyncedState(
        body.state as Record<string, unknown>,
        expectedVersion
      );
      if (result.conflict) {
        res.status(409).json({
          code: 'VERSION_CONFLICT',
          error: 'Buluttaki veri başka bir cihazdan güncellenmiş.',
          state: result.current.state,
          version: result.current.version,
          updatedAtISO: result.current.updatedAtISO
        });
        return;
      }
      res.json({
        ok: true,
        version: result.record.version,
        updatedAtISO: result.record.updatedAtISO
      });
    } catch {
      res.status(502).json({ error: 'Senkronize durum kaydedilemedi.' });
    }
  });

  return router;
}
