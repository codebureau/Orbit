import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildApp } from '../src/app.ts';
import { readConfig } from '../src/config.ts';
import { openDb } from '../src/db.ts';

let app: FastifyInstance;
let dir: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orbit-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<title>Orbit</title>');
  writeFileSync(join(dir, 'assets', 'app-abc123.js'), '1');
  app = await buildApp({
    db: openDb(':memory:'),
    staticDir: dir,
    version: 'v1.2.3',
    commit: 'abc123',
  });
});

afterAll(async () => {
  await app.close();
  rmSync(dir, { recursive: true });
});

test('health reports what is running', async () => {
  expect((await app.inject('/health')).json()).toEqual({
    status: 'ok',
    version: 'v1.2.3',
    commit: 'abc123',
  });
});

test('pages open at any address, but are always rechecked for a new version', async () => {
  const page = await app.inject({ url: '/anything', headers: { accept: 'text/html' } });
  expect(page.statusCode).toBe(200);
  expect(page.body).toContain('Orbit');
  expect(page.headers['cache-control']).toBe('no-cache');
  expect(page.headers['content-security-policy']).toContain("default-src 'self'");
});

test('built assets are cached for good', async () => {
  const asset = await app.inject('/assets/app-abc123.js');
  expect(asset.headers['cache-control']).toContain('immutable');
});

test('an unknown API address is a 404, never the page', async () => {
  const reply = await app.inject({ url: '/api/nope', headers: { accept: 'text/html' } });
  expect(reply.statusCode).toBe(404);
  expect(reply.json()).toEqual({ error: 'not_found' });
});

test('a bad port is refused', () => {
  expect(() => readConfig({ ORBIT_PORT: 'abc' })).toThrow(/ORBIT_PORT/);
  expect(() => readConfig({ ORBIT_PUSH_CONTACT: 'example.com' })).toThrow(/ORBIT_PUSH_CONTACT/);
});
