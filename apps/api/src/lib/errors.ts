import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { logger } from './logger';

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required') {
    super(401, 'UNAUTHORIZED', message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'You do not have permission to perform this action') {
    super(403, 'FORBIDDEN', message);
  }
}

export class NotFoundError extends AppError {
  constructor(entity = 'Resource') {
    super(404, 'NOT_FOUND', `${entity} not found`);
  }
}

export class ConflictError extends AppError {
  constructor(message: string, details?: unknown) {
    super(409, 'CONFLICT', message, details);
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super(422, 'VALIDATION_ERROR', message, details);
  }
}

export interface PgError extends Error {
  code?: string;
  constraint?: string;
  detail?: string;
  table?: string;
  column?: string;
}

export function errorHandler(
  error: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  let appError: AppError;

  if (error instanceof AppError) {
    appError = error;
  } else if (error instanceof ZodError) {
    appError = new ValidationError('Request validation failed', error.flatten());
  } else {
    const pgError = error as PgError;
    if (pgError?.code === '23505') {
      appError = new AppError(409, 'DUPLICATE_RESOURCE', 'A record with these values already exists', {
        constraint: pgError.constraint,
      });
    } else if (pgError?.code === '23503') {
      appError = new AppError(409, 'REFERENCE_ERROR', 'Referenced record does not exist or is in use');
    } else if (pgError?.code === '23514' || pgError?.code === '22003') {
      appError = new ValidationError('A database constraint rejected the supplied values');
    } else if (pgError?.code === 'P0001' && String(pgError.message).includes('INSUFFICIENT_STOCK')) {
      appError = new ConflictError('Insufficient stock for this operation', { reason: 'INSUFFICIENT_STOCK' });
    } else if (pgError?.code === '40001' || pgError?.code === '40P01') {
      appError = new ConflictError('The record changed concurrently. Please retry.');
    } else {
      const requestId = req.requestId ?? 'unknown';
      logger.error({ err: error, requestId, path: req.path }, 'Unhandled request error');
      appError = new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred');
    }
  }

  if (appError.statusCode >= 500) {
    logger.error({ err: error, requestId: req.requestId }, 'Request failed');
  } else if (appError.statusCode === 401 || appError.statusCode === 403) {
    logger.warn({ code: appError.code, path: req.path, requestId: req.requestId }, 'Request denied');
  }

  res.status(appError.statusCode).json({
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.details !== undefined ? { details: appError.details } : {}),
      requestId: req.requestId ?? 'unknown',
    },
  });
}

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({
    error: {
      code: 'ROUTE_NOT_FOUND',
      message: `Route ${req.method} ${req.path} was not found`,
      requestId: req.requestId ?? 'unknown',
    },
  });
}
