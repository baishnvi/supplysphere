import { afterAll, beforeAll } from 'vitest';
import { closePool } from '../src/db';
import { ensureSchema } from './helpers';

beforeAll(async () => {
  await ensureSchema();
});

afterAll(async () => {
  await closePool();
});
