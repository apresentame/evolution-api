import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { REDIS_URI } from './env';

// Talks to the same Redis as the API under test, under a hash of its own.
describe('RedisCache against Redis', () => {
  const hash = `hfields-${Date.now().toString(36)}`;
  let cache: any;

  beforeAll(async () => {
    process.env.CACHE_REDIS_ENABLED = 'true';
    process.env.CACHE_REDIS_URI = REDIS_URI;
    const { RedisCache } = await import('@cache/rediscache');
    const { configService } = await import('@config/env.config');
    cache = new RedisCache(configService, 'instance');
    await vi.waitFor(async () => expect(await cache.has('ping')).toBe(false), { timeout: 10_000 });
  });

  afterAll(async () => {
    await cache?.delete(hash);
  });

  it('lists every field with the prefix once, across HSCAN pages', async () => {
    const ids = Array.from({ length: 1200 }, (_, i) => `chat_sender_MSG${i}`);
    for (const id of ids) await cache.hSet(hash, `message-secret-${id}`, { secret: 'x' });
    await cache.hSet(hash, 'sender-key-g::1.0', 'x');

    const fields = await cache.hFields(hash, 'message-secret-');

    expect(fields).toHaveLength(1200);
    expect(new Set(fields).size).toBe(1200);
    expect(fields).not.toContain('sender-key-g::1.0');
  });

  it('treats glob characters in the prefix literally', async () => {
    await cache.hSet(hash, 'a*b-1', 'x');
    await cache.hSet(hash, 'axb-2', 'x');

    expect(await cache.hFields(hash, 'a*b-')).toEqual(['a*b-1']);
  });

  it('lists the saved instances as plain keys, and deletes them', async () => {
    const { RedisCache } = await import('@cache/rediscache');
    const { configService } = await import('@config/env.config');
    const saved = new RedisCache(configService, `keys-${hash}`);
    const names = Array.from({ length: 250 }, (_, i) => `id-${i}:name-${i}`);
    for (const name of names) await saved.set(name, {}, 60);

    expect((await saved.keys()).sort()).toEqual(names.map((name) => saved.buildKey(name)).sort());
    expect(await saved.deleteAll()).toBe(250);
    expect(await saved.keys()).toEqual([]);
  });
});
