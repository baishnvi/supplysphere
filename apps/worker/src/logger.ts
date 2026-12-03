import pino from 'pino';
import { config } from './config';

export const logger = pino({
  level: config.LOG_LEVEL,
  base: { service: 'supplysphere-worker' },
  redact: {
    paths: ['password', 'token', 'accessToken', 'refreshToken', 'payload.password'],
    censor: '[REDACTED]',
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});
