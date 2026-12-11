// Production builds call the same origin by default. Vercel and Render both proxy
// /api/v1 to the API service, which keeps auth cookies first-party. Local dev
// still calls the Express API directly.
export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '') ??
  (process.env.NODE_ENV === 'production' ? '/api/v1' : 'http://localhost:4100/api/v1');

const TOKEN_KEY = 'supplysphere.access_token';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly requestId?: string;

  constructor(message: string, status: number, code: string, details?: unknown, requestId?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

export interface Envelope<T> {
  data: T;
  meta?: Record<string, unknown>;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  skipAuth?: boolean;
  skipRefresh?: boolean;
  signal?: AbortSignal;
}

export function getAccessToken(): string | null {
  if (typeof window === 'undefined') return null;
  return window.sessionStorage.getItem(TOKEN_KEY);
}

export function setAccessToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  if (token) window.sessionStorage.setItem(TOKEN_KEY, token);
  else window.sessionStorage.removeItem(TOKEN_KEY);
}

let refreshInFlight: Promise<string | null> | null = null;

export async function refreshAccessToken(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { accept: 'application/json' },
      });
      if (!response.ok) {
        setAccessToken(null);
        return null;
      }
      const payload = (await response.json()) as Envelope<{ accessToken: string }>;
      setAccessToken(payload.data.accessToken);
      return payload.data.accessToken;
    } catch {
      setAccessToken(null);
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

function buildUrl(path: string, params?: Record<string, unknown>): string {
  const base = `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
  if (!params) return base;
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      for (const entry of value) search.append(key, String(entry));
    } else {
      search.set(key, String(value));
    }
  }
  const query = search.toString();
  return query ? `${base}?${query}` : base;
}

async function parseError(response: Response): Promise<ApiError> {
  let body: { error?: { code?: string; message?: string; details?: unknown; requestId?: string } } = {};
  try {
    body = (await response.json()) as typeof body;
  } catch {
    // Non-JSON upstream errors are normalised to a safe message.
  }
  return new ApiError(
    body.error?.message ?? `Request failed with status ${response.status}`,
    response.status,
    body.error?.code ?? 'REQUEST_FAILED',
    body.error?.details,
    body.error?.requestId,
  );
}

async function send<T>(
  path: string,
  options: RequestOptions = {},
  params?: Record<string, unknown>,
  allowRefresh = true,
): Promise<Envelope<T>> {
  const headers: Record<string, string> = {
    accept: 'application/json',
    ...options.headers,
  };
  if (options.body !== undefined && !(options.body instanceof FormData)) {
    headers['content-type'] = 'application/json';
  }
  const token = getAccessToken();
  if (token && !options.skipAuth) headers.authorization = `Bearer ${token}`;

  const response = await fetch(buildUrl(path, params), {
    method: options.method ?? 'GET',
    headers,
    credentials: 'include',
    body:
      options.body === undefined
        ? undefined
        : options.body instanceof FormData
          ? options.body
          : JSON.stringify(options.body),
    signal: options.signal,
  });

  if (response.status === 401 && !options.skipAuth && !options.skipRefresh && allowRefresh) {
    const refreshed = await refreshAccessToken();
    if (refreshed) return send<T>(path, options, params, false);
  }

  if (!response.ok) throw await parseError(response);
  if (response.status === 204) return { data: undefined as T };
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('text/csv')) return { data: (await response.text()) as T };
  return (await response.json()) as Envelope<T>;
}

export const api = {
  get<T>(path: string, params?: Record<string, unknown>): Promise<T> {
    return send<T>(path, { method: 'GET' }, params).then((response) => response.data);
  },
  getPage<T>(path: string, params?: Record<string, unknown>): Promise<{ data: T; meta?: Record<string, unknown> }> {
    return send<T>(path, { method: 'GET' }, params).then((response) => ({
      data: response.data,
      meta: response.meta,
    }));
  },
  post<T>(path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
    return send<T>(path, { ...options, method: 'POST', body }).then((response) => response.data);
  },
  put<T>(path: string, body?: unknown): Promise<T> {
    return send<T>(path, { method: 'PUT', body }).then((response) => response.data);
  },
  patch<T>(path: string, body?: unknown): Promise<T> {
    return send<T>(path, { method: 'PATCH', body }).then((response) => response.data);
  },
  delete<T>(path: string): Promise<T> {
    return send<T>(path, { method: 'DELETE' }).then((response) => response.data);
  },
  upload<T>(path: string, file: File): Promise<T> {
    const form = new FormData();
    form.append('file', file);
    return send<T>(path, { method: 'POST', body: form }).then((response) => response.data);
  },
  async login(email: string, password: string): Promise<{
    accessToken: string;
    expiresIn: number;
    user: import('./types').User;
  }> {
    const payload = await send<{
      accessToken: string;
      expiresIn: number;
      user: import('./types').User;
    }>(
      '/auth/login',
      { method: 'POST', body: { email, password }, skipAuth: true, skipRefresh: true },
      undefined,
      false,
    );
    setAccessToken(payload.data.accessToken);
    return payload.data;
  },
  async logout(): Promise<void> {
    try {
      await send<void>('/auth/logout', { method: 'POST' });
    } finally {
      setAccessToken(null);
    }
  },
  async logoutAll(): Promise<void> {
    try {
      await send<void>('/auth/logout-all', { method: 'POST' });
    } finally {
      setAccessToken(null);
    }
  },
};

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.details && typeof error.details === 'object') {
      const details = error.details as { shortages?: Array<{ sku?: string; shortage?: number }> };
      if (details.shortages?.length) {
        return `${error.message}: ${details.shortages
          .slice(0, 3)
          .map((row) => `${row.sku ?? 'item'} short ${row.shortage ?? 0}`)
          .join(', ')}`;
      }
    }
    return error.message;
  }
  if (error instanceof Error) return error.message;
  return 'An unexpected error occurred';
}
