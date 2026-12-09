import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { loadKvCache, saveKvCache } from '../db.ts';
import type {
  AutoCacheState,
  CachedGeminiWeek,
  CachedYoutubeWeek,
  ManualUpdateMeta,
  MatchInput
} from '../types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CACHE_DIR = path.resolve(__dirname, '..', '.cache');
const CACHE_FILE = path.join(CACHE_DIR, 'auto-sync-cache.json');

export const INTEL_CACHE_VERSION = 5;
export const BULLETIN_TTL_MS = 15 * 60 * 1000;
export const INTEL_TTL_MS = 4 * 60 * 60 * 1000;
export const GEMINI_COUPON_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const GEMINI_SQUAD_TTL_MS = 6 * 60 * 60 * 1000;

export type CacheKeyName =
  | 'bulletin'
  | 'intel'
  | 'gemini_week'
  | 'youtube_week'
  | 'manual_update_meta';

export const cacheState: AutoCacheState = {
  bulletin: { data: null, fetchedAt: 0 },
  intel: {
    version: INTEL_CACHE_VERSION,
    signature: '',
    items: [],
    updatedAtISO: '',
    fetchedAt: 0,
    provider: 'multi-source'
  },
  geminiWeek: null,
  youtubeWeek: null,
  manualUpdateMeta: null
};

let cacheHydratedPromise: Promise<void> | null = null;

export function buildFixtureSignature(matches: MatchInput[]): string {
  return matches.map((m) => `${m.id}:${m.home}-${m.away}`).join('|');
}

export function buildMatchPairSignature(matches: MatchInput[]): string {
  return matches.map((m) => `${m.id}:${m.home}|${m.away}`).join(',');
}

export function loadCacheFromDisk(): void {
  try {
    if (fs.existsSync(CACHE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf-8'));
      if (parsed && typeof parsed === 'object') {
        if (parsed.bulletin) cacheState.bulletin = parsed.bulletin;
        if (parsed.intel) cacheState.intel = parsed.intel;
        if (parsed.geminiWeek) cacheState.geminiWeek = parsed.geminiWeek;
        if (parsed.youtubeWeek) cacheState.youtubeWeek = parsed.youtubeWeek;
        if (parsed.manualUpdateMeta) cacheState.manualUpdateMeta = parsed.manualUpdateMeta;
      }
    }
  } catch {
    // ignore corrupt disk cache
  }
}

export async function ensureCacheHydrated(): Promise<void> {
  if (!cacheHydratedPromise) {
    cacheHydratedPromise = (async () => {
      try {
        const [dbBulletin, dbIntel, dbGemini, dbYoutube, dbMeta] = await Promise.all([
          loadKvCache<Record<string, unknown>>('bulletin'),
          loadKvCache<AutoCacheState['intel']>('intel'),
          loadKvCache<CachedGeminiWeek>('gemini_week'),
          loadKvCache<CachedYoutubeWeek>('youtube_week'),
          loadKvCache<ManualUpdateMeta>('manual_update_meta')
        ]);

        if (dbBulletin?.payload && dbBulletin.fetchedAt > cacheState.bulletin.fetchedAt) {
          cacheState.bulletin = {
            data: dbBulletin.payload,
            fetchedAt: dbBulletin.fetchedAt
          };
        }
        if (
          dbIntel?.payload &&
          dbIntel.payload.version === INTEL_CACHE_VERSION &&
          dbIntel.fetchedAt > cacheState.intel.fetchedAt
        ) {
          cacheState.intel = dbIntel.payload;
        }
        if (
          dbGemini?.payload &&
          dbGemini.fetchedAt > (cacheState.geminiWeek?.fetchedAt ?? 0)
        ) {
          cacheState.geminiWeek = dbGemini.payload;
        }
        if (
          dbYoutube?.payload &&
          dbYoutube.fetchedAt > (cacheState.youtubeWeek?.fetchedAt ?? 0)
        ) {
          cacheState.youtubeWeek = dbYoutube.payload;
        }
        if (
          dbMeta?.payload &&
          dbMeta.fetchedAt > (cacheState.manualUpdateMeta?.fetchedAt ?? 0)
        ) {
          cacheState.manualUpdateMeta = dbMeta.payload;
        }
      } catch {
        // retain disk/memory state on transient DB read issues
      }
    })();
  }
  return cacheHydratedPromise;
}

export async function persistCacheState(changedKeys?: CacheKeyName[]): Promise<void> {
  try {
    if (!fs.existsSync(CACHE_DIR)) {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
    }
    fs.writeFileSync(CACHE_FILE, JSON.stringify(cacheState), 'utf-8');
  } catch {
    // ignore read-only container disk
  }

  if (!changedKeys || changedKeys.length === 0) return;

  const writes: Promise<void>[] = [];
  for (const key of changedKeys) {
    if (key === 'bulletin' && cacheState.bulletin.data) {
      writes.push(saveKvCache('bulletin', cacheState.bulletin.data, cacheState.bulletin.fetchedAt));
    } else if (key === 'intel' && cacheState.intel.items.length > 0) {
      writes.push(saveKvCache('intel', cacheState.intel, cacheState.intel.fetchedAt));
    } else if (key === 'gemini_week' && cacheState.geminiWeek) {
      writes.push(saveKvCache('gemini_week', cacheState.geminiWeek, cacheState.geminiWeek.fetchedAt));
    } else if (key === 'youtube_week' && cacheState.youtubeWeek) {
      writes.push(saveKvCache('youtube_week', cacheState.youtubeWeek, cacheState.youtubeWeek.fetchedAt));
    } else if (key === 'manual_update_meta' && cacheState.manualUpdateMeta) {
      writes.push(
        saveKvCache(
          'manual_update_meta',
          cacheState.manualUpdateMeta,
          cacheState.manualUpdateMeta.fetchedAt
        )
      );
    }
  }
  await Promise.allSettled(writes);
}

export function saveCacheToDisk(changedKey?: CacheKeyName): void {
  void persistCacheState(changedKey ? [changedKey] : undefined);
}
