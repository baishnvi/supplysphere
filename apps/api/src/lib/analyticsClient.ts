import { config } from '../config';
import { AppError } from './errors';
import { fetchWithRetry, IntegrationError } from './integrationClient';

interface AnalyticsRequest {
  path: string;
  method?: 'GET' | 'POST';
  body?: unknown;
  idempotencyKey?: string;
}

export async function callAnalytics<T>(request: AnalyticsRequest): Promise<T> {
  try {
    const response = await fetchWithRetry<{ data: T }>({
      url: `${config.ANALYTICS_SERVICE_URL.replace(/\/$/, '')}${request.path}`,
      method: request.method ?? 'GET',
      headers: { 'x-service-token': config.INTERNAL_SERVICE_TOKEN },
      body: request.body,
      timeoutMs: config.ANALYTICS_TIMEOUT_MS,
      retries: config.ANALYTICS_MAX_RETRIES,
      idempotencyKey: request.idempotencyKey,
    });
    return response.data;
  } catch (error) {
    if (error instanceof IntegrationError) {
      throw new AppError(
        502,
        'PLANNING_SERVICE_UNAVAILABLE',
        'The planning and analytics service is temporarily unavailable. Please retry.',
      );
    }
    throw error;
  }
}
