import { GoogleGenAI, ThinkingLevel } from '@google/genai';

export const GEMINI_MAX_OUTPUT_TOKENS = 8192;
const FREE_TIER_MAX_RPM = 5;
const RPM_WINDOW_MS = 60_500;
const MIN_GAP_MS = 1_200;
const RETRY_429_WAIT_MS = 15_000;

export function getEnvGeminiModel(): string {
  return (process.env.GEMINI_MODEL || '').trim() || 'gemini-3.8-flash';
}

let lastSeenGeminiKey = '';
let geminiSearchCooldownUntil = 0;
let geminiFastCooldownUntil = 0;

export function getActiveGeminiApiKey(): string {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (key !== lastSeenGeminiKey) {
    lastSeenGeminiKey = key;
    geminiSearchCooldownUntil = 0;
    geminiFastCooldownUntil = 0;
  }
  return key;
}

export function getGeminiCooldowns(): {
  fastCooldownUntil: number;
  searchCooldownUntil: number;
} {
  return {
    fastCooldownUntil: geminiFastCooldownUntil,
    searchCooldownUntil: geminiSearchCooldownUntil
  };
}

// Single-concurrency FIFO queue + 5 RPM sliding window pace guard
let queueTail: Promise<void> = Promise.resolve();
const callTimestamps: number[] = [];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForRateLimitSlot(): Promise<void> {
  const now = Date.now();
  while (callTimestamps.length > 0 && now - callTimestamps[0] >= RPM_WINDOW_MS) {
    callTimestamps.shift();
  }

  let waitMs = 0;
  if (callTimestamps.length >= FREE_TIER_MAX_RPM) {
    const oldest = callTimestamps[0];
    waitMs = Math.max(waitMs, oldest + RPM_WINDOW_MS - now);
  }
  if (callTimestamps.length > 0) {
    const last = callTimestamps[callTimestamps.length - 1];
    waitMs = Math.max(waitMs, last + MIN_GAP_MS - now);
  }

  if (waitMs > 0) {
    await sleep(waitMs);
  }
  callTimestamps.push(Date.now());
}

export function enqueueGeminiRequest<T>(task: () => Promise<T>): Promise<T> {
  const result = queueTail.then(async () => {
    await waitForRateLimitSlot();
    return task();
  });
  queueTail = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}

export function isRateLimitError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  const status = (err as { status?: number })?.status;
  return (
    status === 429 ||
    msg.includes('429') ||
    msg.includes('quota') ||
    msg.includes('resource_exhausted') ||
    msg.includes('rate limit')
  );
}

function isUnsupportedThinkingOrConfigError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  const status = (err as { status?: number })?.status;
  return (
    status === 400 ||
    msg.includes('thinking') ||
    msg.includes('invalid') ||
    msg.includes('unsupported')
  );
}

function isModelNotFoundError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  const status = (err as { status?: number })?.status;
  return status === 404 || msg.includes('404') || msg.includes('not found');
}

function buildCandidates(preferLiteFirst?: boolean): string[] {
  const primary = getEnvGeminiModel();
  const base = preferLiteFirst
    ? [primary, 'gemini-3.8-flash', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen']
    : [primary, 'gemini-3.8-flash', 'gemini-4-hydrogen', 'gemini-3.1-flash-lite'];
  return Array.from(new Set(base.filter(Boolean)));
}

function buildConfigForModel(params: {
  model: string;
  systemInstruction: string;
  useSearch: boolean;
  includeThinking: boolean;
}): Record<string, unknown> {
  const base: Record<string, unknown> = params.useSearch
    ? {
        systemInstruction: params.systemInstruction,
        tools: [{ googleSearch: {} }],
        maxOutputTokens: GEMINI_MAX_OUTPUT_TOKENS
      }
    : {
        systemInstruction: params.systemInstruction,
        responseMimeType: 'application/json',
        maxOutputTokens: GEMINI_MAX_OUTPUT_TOKENS
      };

  if (!params.includeThinking) return base;
  const low = params.model.toLowerCase();
  if (low.includes('hydrogen') || low.includes('gemini-3')) {
    return { ...base, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } };
  }
  if (low.includes('2.5')) {
    return { ...base, thinkingConfig: { thinkingBudget: 0 } };
  }
  return base;
}

async function executeQueuedGeminiCall(params: {
  prompt: string;
  systemInstruction: string;
  useSearch: boolean;
  preferLiteFirst?: boolean;
}) {
  const apiKey = getActiveGeminiApiKey();
  if (!apiKey) {
    throw new Error('NO_GEMINI_KEY');
  }

  const now = Date.now();
  if (params.useSearch && now < geminiSearchCooldownUntil) {
    throw new Error('429 RESOURCE_EXHAUSTED: Gemini web arama kota soğuma süresi aktif.');
  }
  if (!params.useSearch && now < geminiFastCooldownUntil) {
    throw new Error('429 RESOURCE_EXHAUSTED: Gemini kupon kota soğuma süresi aktif.');
  }

  return enqueueGeminiRequest(async () => {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
    });
    const candidates = buildCandidates(params.preferLiteFirst);
    let lastErr: unknown = null;
    let did429Retry = false;

    for (let idx = 0; idx < candidates.length; idx++) {
      const model = candidates[idx];
      try {
        let response;
        try {
          response = await ai.models.generateContent({
            model,
            contents: params.prompt,
            config: buildConfigForModel({
              model,
              systemInstruction: params.systemInstruction,
              useSearch: params.useSearch,
              includeThinking: true
            })
          });
        } catch (innerErr) {
          if (isUnsupportedThinkingOrConfigError(innerErr)) {
            response = await ai.models.generateContent({
              model,
              contents: params.prompt,
              config: buildConfigForModel({
                model,
                systemInstruction: params.systemInstruction,
                useSearch: params.useSearch,
                includeThinking: false
              })
            });
          } else {
            throw innerErr;
          }
        }
        return { response, model };
      } catch (err) {
        lastErr = err;
        if (isRateLimitError(err)) {
          if (!did429Retry) {
            // Wait 15 seconds and retry the exact primary request once
            did429Retry = true;
            await sleep(RETRY_429_WAIT_MS);
            await waitForRateLimitSlot();
            idx -= 1;
            continue;
          }
          if (params.useSearch) {
            geminiSearchCooldownUntil = Date.now() + 60_000;
          } else {
            geminiFastCooldownUntil = Date.now() + 60_000;
          }
          if (idx < candidates.length - 1) {
            continue;
          }
          throw err;
        }
        if (isModelNotFoundError(err)) {
          continue;
        }
        throw err;
      }
    }

    throw lastErr ?? new Error('GEMINI_CALL_FAILED');
  });
}

// Fast cached-DB JSON coupon generation (NO googleSearch)
export async function callGeminiFastJson(params: {
  prompt: string;
  systemInstruction: string;
}) {
  return executeQueuedGeminiCall({
    ...params,
    useSearch: false,
    preferLiteFirst: false
  });
}

// Explicit Admin-only live Google Search grounding call (ONLY for manual data updates)
export async function callGeminiWithSearch(params: {
  prompt: string;
  systemInstruction: string;
  preferLiteFirst?: boolean;
}) {
  return executeQueuedGeminiCall({
    ...params,
    useSearch: true
  });
}
