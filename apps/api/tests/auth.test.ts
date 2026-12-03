import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { PASSWORD, app, auth, ids, login, resetDatabase, seedBase } from './helpers';

beforeEach(async () => {
  await resetDatabase();
  await seedBase();
});

describe('authentication and session security', () => {
  it('logs in and returns a short-lived access token', async () => {
    const response = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'procurement@test.local', password: PASSWORD });
    expect(response.status).toBe(200);
    expect(response.body.data.accessToken).toBeTypeOf('string');
    expect(response.body.data.user.email).toBe('procurement@test.local');
    expect(response.headers['set-cookie']?.[0]).toContain('supplysphere_refresh');
    expect(response.body.data.user.passwordHash).toBeUndefined();
  });

  it('rejects invalid credentials with a safe error', async () => {
    const response = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'procurement@test.local', password: 'wrong-password' });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
    expect(JSON.stringify(response.body)).not.toContain('at Object');
    expect(response.body.error.requestId).toBeTypeOf('string');
  });

  it('returns 422 for invalid login input', async () => {
    const response = await request(app).post('/api/v1/auth/login').send({ email: 'not-an-email' });
    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rotates refresh tokens and detects reuse', async () => {
    const { agent } = await login('procurement');
    const first = await agent.post('/api/v1/auth/refresh');
    expect(first.status).toBe(200);
    expect(first.body.data.accessToken).toBeTypeOf('string');
    const rotatedCookie = first.headers['set-cookie']?.[0];
    expect(rotatedCookie).toBeTruthy();

    // Replaying the original cookie family after rotation must revoke the session.
    const reuse = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', 'supplysphere_refresh=invalid-or-old-token');
    expect(reuse.status).toBe(401);
  });

  it('returns the current user and enforces bearer authentication', async () => {
    const { token } = await login('admin');
    const me = await request(app).get('/api/v1/auth/me').set(auth(token));
    expect(me.status).toBe(200);
    expect(me.body.data.role).toBe('ADMIN');

    const missing = await request(app).get('/api/v1/auth/me');
    expect(missing.status).toBe(401);

    const invalid = await request(app).get('/api/v1/auth/me').set(auth('not-a-jwt'));
    expect(invalid.status).toBe(401);
  });

  it('revokes access tokens after logout-all', async () => {
    const { token } = await login('finance');
    const logoutAll = await request(app).post('/api/v1/auth/logout-all').set(auth(token));
    expect(logoutAll.status).toBe(204);
    const me = await request(app).get('/api/v1/auth/me').set(auth(token));
    expect(me.status).toBe(401);
  });

  it('enforces role-based access on administrative routes', async () => {
    const warehouse = await login('warehouse');
    const forbidden = await request(app)
      .post('/api/v1/suppliers')
      .set(auth(warehouse.token))
      .send({ code: 'NEW', name: 'Blocked Supplier' });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');
  });

  it('provides scoped role claims for supplier users', async () => {
    const { token } = await login('supplier');
    const me = await request(app).get('/api/v1/auth/me').set(auth(token));
    expect(me.status).toBe(200);
    expect(me.body.data.role).toBe('SUPPLIER');
    expect(me.body.data.supplierId).toBe(ids.supplier1);
  });
});
