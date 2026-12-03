import { config } from '../config';
import { logger } from './logger';

export interface IntegrationRequest {
  url: string;
  method?: 'GET' | 'POST' | 'PUT';
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  retries?: number;
  idempotencyKey?: string;
}

export class IntegrationError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'IntegrationError';
    this.status = status;
  }
}

export async function fetchWithRetry<T>(request: IntegrationRequest): Promise<T> {
  const method = request.method ?? 'GET';
  const safeToRetry = method === 'GET' || Boolean(request.idempotencyKey);
  const retries = Math.min(request.retries ?? 2, 3);
  const timeoutMs = request.timeoutMs ?? 5000;
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(request.url, {
        method,
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          ...(request.idempotencyKey ? { 'idempotency-key': request.idempotencyKey } : {}),
          ...request.headers,
        },
        body: request.body === undefined ? undefined : JSON.stringify(request.body),
        signal: controller.signal,
      });
      if (!response.ok) {
        if (response.status >= 500 && attempt < retries && safeToRetry) {
          throw new IntegrationError(`Upstream returned ${response.status}`, response.status);
        }
        throw new IntegrationError(`Upstream returned ${response.status}`, response.status);
      }
      return (await response.json()) as T;
    } catch (error) {
      lastError = error;
      const retryable =
        attempt < retries &&
        safeToRetry &&
        (error instanceof IntegrationError ? (error.status ?? 500) >= 500 : true);
      logger.warn(
        { err: error, url: request.url, attempt: attempt + 1, retryable },
        'Integration request failed',
      );
      if (!retryable) break;
      await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** attempt));
    } finally {
      clearTimeout(timeout);
    }
  }
  throw new IntegrationError(
    `Integration request to ${new URL(request.url).host} failed: ${
      lastError instanceof Error ? lastError.message : 'unknown error'
    }`,
  );
}

export function integrationHeaders(): Record<string, string> {
  return {
    'x-api-key': process.env.SUPPLIER_API_TOKEN ?? 'mock-supplier-token',
    'x-service-token': config.INTERNAL_SERVICE_TOKEN,
  };
}
