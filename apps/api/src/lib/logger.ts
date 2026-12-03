import pino from 'pino';
import { config } from '../config';

export const logger = pino({
  level: config.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'password',
      'passwordHash',
      'token',
      'accessToken',
      'refreshToken',
      'req.body.password',
    ],
    censor: '[REDACTED]',
  },
  base: { service: 'supplysphere-api' },
  timestamp: pino.stdTimeFunctions.isoTime,
});
