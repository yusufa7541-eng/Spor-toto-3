import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Pool } from 'pg';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LOCAL_CACHE_DIR = path.resolve(__dirname, '..', '.cache');
const LOCAL_STATE_FILE = path.join(LOCAL_CACHE_DIR, 'synced-state.json');
const LOCAL_AUTH_FILE = path.join(LOCAL_CACHE_DIR, 'auth-pin.json');
const LOCAL_KV_FILE = path.join(LOCAL_CACHE_DIR, 'kv-cache.json');

let poolInstance: Pool | null = null;
let poolUrlSeen = '';
let schemaPromise: Promise<void> | null = null;

function getDatabaseUrl(): string {
  return (process.env.DATABASE_URL || '').trim();
}

export function isPostgresConfigured(): boolean {
  return getDatabaseUrl().length > 0;
}

function getPool(): Pool | null {
  const url = getDatabaseUrl();
  if (!url) return null;
  if (poolInstance && poolUrlSeen === url) return poolInstance;

  const isLocal =
    url.includes('localhost') || url.includes('127.0.0.1') || url.includes('sslmode=disable');

  poolInstance = new Pool({
    connectionString: url,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ssl: isLocal ? false : { rejectUnauthorized: false }
  });
  poolUrlSeen = url;
  schemaPromise = null;
  return poolInstance;
}

async function ensureSchema(pool: Pool): Promise<void> {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS sportoto_v3_state (
          id TEXT PRIMARY KEY,
          state JSONB NOT NULL,
          version BIGINT NOT NULL DEFAULT 1,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS kv_cache (
          cache_key TEXT PRIMARY KEY,
          payload JSONB NOT NULL,
          fetched_at BIGINT NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS app_auth (
          id TEXT PRIMARY KEY,
          pin_hash TEXT NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
    })().catch((err) => {
      schemaPromise = null;
      throw err;
    });
  }
  return schemaPromise;
}

function readLocalJson<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T;
  } catch {
    return null;
  }
}

function writeLocalJson(filePath: string, data: unknown): void {
  try {
    if (!fs.existsSync(LOCAL_CACHE_DIR)) {
      fs.mkdirSync(LOCAL_CACHE_DIR, { recursive: true });
    }
    fs.writeFileSync(filePath, JSON.stringify(data), 'utf-8');
  } catch {
    // ignore read-only disk in ephemeral containers
  }
}

export interface SyncedStateRecord {
  state: Record<string, unknown>;
  version: number;
  updatedAtISO: string;
}

export type SaveSyncedStateResult =
  | { conflict: false; record: SyncedStateRecord }
  | { conflict: true; current: SyncedStateRecord };

export async function loadSyncedState(): Promise<SyncedStateRecord | null> {
  const pool = getPool();
  if (pool) {
    await ensureSchema(pool);
    const res = await pool.query<{
      state: Record<string, unknown>;
      version: string | number;
      updated_at: Date;
    }>(
      'SELECT state, version, updated_at FROM sportoto_v3_state WHERE id = $1 LIMIT 1',
      ['default']
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      state: row.state ?? {},
      version: Number(row.version) || 1,
      updatedAtISO:
        row.updated_at instanceof Date
          ? row.updated_at.toISOString()
          : new Date().toISOString()
    };
  }
  return readLocalJson<SyncedStateRecord>(LOCAL_STATE_FILE);
}

export async function saveSyncedState(
  state: Record<string, unknown>,
  expectedVersion?: number
): Promise<SaveSyncedStateResult> {
  const nowISO = new Date().toISOString();
  const pool = getPool();
  if (pool) {
    await ensureSchema(pool);

    if (typeof expectedVersion === 'number' && Number.isInteger(expectedVersion) && expectedVersion > 0) {
      const upd = await pool.query<{ version: string | number; updated_at: Date }>(
        `
        UPDATE sportoto_v3_state
           SET state = $2::jsonb,
               version = sportoto_v3_state.version + 1,
               updated_at = NOW()
         WHERE id = $1 AND version = $3
        RETURNING version, updated_at
        `,
        ['default', JSON.stringify(state), expectedVersion]
      );
      if ((upd.rowCount ?? 0) > 0) {
        const row = upd.rows[0];
        return {
          conflict: false,
          record: {
            state,
            version: Number(row.version) || expectedVersion + 1,
            updatedAtISO:
              row.updated_at instanceof Date ? row.updated_at.toISOString() : nowISO
          }
        };
      }
      const current = await loadSyncedState();
      if (current) {
        return { conflict: true, current };
      }
      // Row did not exist yet; insert safely as version 1
    }

    const ins = await pool.query<{ version: string | number; updated_at: Date }>(
      `
      INSERT INTO sportoto_v3_state (id, state, version, updated_at)
      VALUES ($1, $2::jsonb, 1, NOW())
      ON CONFLICT (id) DO NOTHING
      RETURNING version, updated_at
      `,
      ['default', JSON.stringify(state)]
    );
    if ((ins.rowCount ?? 0) > 0) {
      const row = ins.rows[0];
      return {
        conflict: false,
        record: {
          state,
          version: Number(row.version) || 1,
          updatedAtISO:
            row.updated_at instanceof Date ? row.updated_at.toISOString() : nowISO
        }
      };
    }

    const current = await loadSyncedState();
    if (current) {
      return { conflict: true, current };
    }
    throw new Error('SYNCED_STATE_WRITE_FAILED');
  }

  const prev = readLocalJson<SyncedStateRecord>(LOCAL_STATE_FILE);
  const currentVersion = prev?.version ?? 0;
  if (
    typeof expectedVersion === 'number' &&
    Number.isInteger(expectedVersion) &&
    expectedVersion !== currentVersion &&
    prev
  ) {
    return { conflict: true, current: prev };
  }
  const next: SyncedStateRecord = {
    state,
    version: currentVersion + 1,
    updatedAtISO: nowISO
  };
  writeLocalJson(LOCAL_STATE_FILE, next);
  return { conflict: false, record: next };
}

export interface KvCacheRecord<T = unknown> {
  payload: T;
  fetchedAt: number;
}

export async function loadKvCache<T = unknown>(cacheKey: string): Promise<KvCacheRecord<T> | null> {
  const pool = getPool();
  if (pool) {
    try {
      await ensureSchema(pool);
      const res = await pool.query<{ payload: T; fetched_at: string | number }>(
        'SELECT payload, fetched_at FROM kv_cache WHERE cache_key = $1 LIMIT 1',
        [cacheKey]
      );
      const row = res.rows[0];
      if (!row) return null;
      return {
        payload: row.payload,
        fetchedAt: Number(row.fetched_at) || 0
      };
    } catch (err) {
      console.error('[db] loadKvCache error:', err instanceof Error ? err.message : err);
    }
  }

  const allLocal = readLocalJson<Record<string, KvCacheRecord<T>>>(LOCAL_KV_FILE);
  return allLocal?.[cacheKey] ?? null;
}

export async function saveKvCache<T = unknown>(
  cacheKey: string,
  payload: T,
  fetchedAt: number
): Promise<void> {
  const pool = getPool();
  if (pool) {
    try {
      await ensureSchema(pool);
      await pool.query(
        `
        INSERT INTO kv_cache (cache_key, payload, fetched_at, updated_at)
        VALUES ($1, $2::jsonb, $3, NOW())
        ON CONFLICT (cache_key) DO UPDATE
          SET payload = EXCLUDED.payload,
              fetched_at = EXCLUDED.fetched_at,
              updated_at = NOW()
        `,
        [cacheKey, JSON.stringify(payload), fetchedAt]
      );
      return;
    } catch (err) {
      console.error('[db] saveKvCache error:', err instanceof Error ? err.message : err);
    }
  }

  const allLocal = readLocalJson<Record<string, KvCacheRecord<unknown>>>(LOCAL_KV_FILE) ?? {};
  allLocal[cacheKey] = { payload, fetchedAt };
  writeLocalJson(LOCAL_KV_FILE, allLocal);
}

export async function getStoredPinHash(): Promise<string | null> {
  const pool = getPool();
  if (pool) {
    try {
      await ensureSchema(pool);
      const res = await pool.query<{ pin_hash: string }>(
        'SELECT pin_hash FROM app_auth WHERE id = $1 LIMIT 1',
        ['default']
      );
      return res.rows[0]?.pin_hash ?? null;
    } catch (err) {
      console.error('[db] getStoredPinHash error:', err instanceof Error ? err.message : err);
    }
  }
  const local = readLocalJson<{ pinHash?: string }>(LOCAL_AUTH_FILE);
  return local?.pinHash ?? null;
}

export async function claimInitialPin(pinHash: string): Promise<boolean> {
  const pool = getPool();
  if (pool) {
    try {
      await ensureSchema(pool);
      const res = await pool.query(
        `
        INSERT INTO app_auth (id, pin_hash, updated_at)
        VALUES ($1, $2, NOW())
        ON CONFLICT (id) DO NOTHING
        `,
        ['default', pinHash]
      );
      return (res.rowCount ?? 0) > 0;
    } catch (err) {
      console.error('[db] claimInitialPin error:', err instanceof Error ? err.message : err);
      return false;
    }
  }
  const existing = readLocalJson<{ pinHash?: string }>(LOCAL_AUTH_FILE);
  if (existing?.pinHash) return false;
  writeLocalJson(LOCAL_AUTH_FILE, { pinHash });
  return true;
}
