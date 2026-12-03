import type { NextFunction, Request, RequestHandler, Response } from 'express';

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function sendData<T>(
  res: Response,
  data: T,
  statusOrMeta: number | Record<string, unknown> = 200,
  meta?: unknown,
): void {
  const status = typeof statusOrMeta === 'number' ? statusOrMeta : 200;
  const responseMeta = typeof statusOrMeta === 'number' ? meta : statusOrMeta;
  res.status(status).json({
    data,
    ...(responseMeta !== undefined ? { meta: responseMeta } : {}),
  });
}

export function sendCreated<T>(res: Response, data: T): void {
  sendData(res, data, 201);
}

export interface PageParams {
  page: number;
  pageSize: number;
  offset: number;
}

export function parsePagination(query: Request['query'], maxPageSize = 100): PageParams {
  const rawPage = Number(query.page ?? 1);
  const rawPageSize = Number(query.pageSize ?? 20);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? Math.floor(rawPage) : 1;
  const pageSize =
    Number.isFinite(rawPageSize) && rawPageSize > 0
      ? Math.min(Math.floor(rawPageSize), maxPageSize)
      : 20;
  return { page, pageSize, offset: (page - 1) * pageSize };
}

export function paginationMeta(total: number, page: number, pageSize: number): Record<string, number> {
  return {
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export function documentNumber(prefix: string): string {
  const now = new Date();
  const date = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(
    now.getUTCDate(),
  ).padStart(2, '0')}`;
  const random = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `${prefix}-${date}-${random}`;
}

export function getString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}
