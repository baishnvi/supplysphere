import { rateLimit } from 'express-rate-limit';
import { config } from '../config';

export const generalLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: config.isTest ? 10_000 : 300,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => config.isTest,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many requests. Please slow down and retry later.',
    },
  },
});

export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.isTest ? 10_000 : 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  skip: () => config.isTest,
  message: {
    error: {
      code: 'AUTH_RATE_LIMITED',
      message: 'Too many failed sign-in attempts. Try again in 15 minutes.',
    },
  },
});
