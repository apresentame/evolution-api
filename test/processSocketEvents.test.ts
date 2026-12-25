// npx tsx --test test/processSocketEvents.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { makeEventBuffer } from 'baileys';
import P from 'pino';

import { processSocketEvents } from '../src/utils/processSocketEvents';

const message = (id: string) =>
  ({ type: 'append', messages: [{ key: { id, remoteJid: '5511888888888@s.whatsapp.net' }, message: {} }] }) as any;

test('delivers buffered and late messages when the socket closes, once each and before the close', async () => {
  const ev = makeEventBuffer(P({ level: 'silent' }) as any);
  const received: string[] = [];

  processSocketEvents(ev, async (events) => {
    events['messages.upsert']?.messages.forEach(({ key }) => received.push(key.id));
    if (events['connection.update']) received.push(events['connection.update'].connection);
  });

  ev.emit('messages.upsert', message('live'));
  ev.buffer();
  ev.emit('messages.upsert', message('buffered'));
  // Same order as the socket's end() in Baileys: close, then destroy.
  ev.emit('connection.update', { connection: 'close' });
  ev.destroy();
  await new Promise((resolve) => setImmediate(resolve));
  ev.emit('messages.upsert', message('late'));

  assert.deepEqual(received, ['live', 'buffered', 'close', 'late']);
});
