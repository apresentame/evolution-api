// npx tsx --test test/baileysStore.test.ts
import assert from 'node:assert/strict';
import test from 'node:test';

import { toBaileysMessage, withoutMessageSecrets } from '../src/utils/baileysStore';

test('a miss, an empty message and a message from the other side are not resent', () => {
  const ours = { id: 'A', fromMe: true };
  assert.equal(toBaileysMessage(undefined, ours), undefined);
  assert.equal(toBaileysMessage({ key: ours, message: null }, ours), undefined);
  assert.equal(toBaileysMessage({ key: { id: 'A', fromMe: false }, message: { conversation: 'oi' } }, ours), undefined);
  assert.deepEqual(toBaileysMessage({ key: ours, message: { conversation: 'oi' } }, ours), { conversation: 'oi' });
});

test('the stored secret goes back as bytes', () => {
  const secret = Buffer.alloc(32, 7);
  const stored = { key: { id: 'A' }, message: { messageContextInfo: { messageSecret: secret.toString('base64') } } };
  const message = toBaileysMessage(stored as any, { id: 'A' });
  assert.deepEqual(message?.messageContextInfo?.messageSecret, secret);
});

test('message secrets never reach the store, and the other keys still do', async () => {
  const saved: object[] = [];
  const keys = withoutMessageSecrets({
    get: async (_type, ids) => Object.fromEntries(ids.map((id) => [id, 'stored'])) as any,
    set: async (data) => void saved.push(data),
  });

  await keys.set({ 'message-secret': { a: { secret: Buffer.alloc(32) } } } as any);
  assert.deepEqual(saved, []);
  await keys.set({ 'message-secret': { a: { secret: Buffer.alloc(32) } }, 'device-list': { x: ['0'] } } as any);
  assert.deepEqual(saved, [{ 'device-list': { x: ['0'] } }]);
  assert.deepEqual(await keys.get('message-secret' as any, ['a']), {});
  assert.deepEqual(await keys.get('device-list', ['x']), { x: 'stored' });
});
