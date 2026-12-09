let memoryAuthToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setInMemoryAuthToken(token: string | null): void {
  memoryAuthToken = token;
}

export function setOnUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'SporTotoAnaliz');
  if (memoryAuthToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memoryAuthToken}`);
  }

  const res = await fetch(input, {
    ...init,
    credentials: 'same-origin',
    headers
  });

  if (res.status === 401 && !input.startsWith('/api/auth/')) {
    let isSessionAuth = true;
    try {
      const clone = res.clone();
      const body = (await clone.json()) as { code?: string; error?: string };
      if (body?.code && body.code !== 'AUTH_REQUIRED') {
        isSessionAuth = false;
      } else if (body?.error && /GEMINI_API_KEY/i.test(body.error)) {
        isSessionAuth = false;
      }
    } catch {
      // treat non-JSON 401 as session auth required
    }
    if (isSessionAuth) {
      memoryAuthToken = null;
      if (unauthorizedHandler) {
        unauthorizedHandler();
      }
    }
  }

  return res;
}
