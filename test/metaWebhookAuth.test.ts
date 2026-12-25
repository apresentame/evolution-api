// npx tsx --test test/metaWebhookAuth.test.ts
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

import express from 'express';

import { isMetaWebhookAllowed, isMetaWebhookPath } from '../src/utils/metaWebhookAuth';

const config = { APP_SECRETS: ['old-secret', 'app-secret'], RELAY_TOKEN: 'relay-token' };
const body = Buffer.from('{"object":"whatsapp_business_account","text":"ol\\u00e1 \\ud83d\\ude00"}');
const sign = (secret: string, raw = body) => 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');

test('accepts a delivery signed with any configured app secret', () => {
  for (const secret of config.APP_SECRETS) assert.equal(isMetaWebhookAllowed(config, body, sign(secret), undefined), true);
});

test('refuses missing, forged and altered deliveries', () => {
  assert.equal(isMetaWebhookAllowed(config, body, undefined, undefined), false);
  assert.equal(isMetaWebhookAllowed(config, body, sign('other-app'), undefined), false);
  assert.equal(isMetaWebhookAllowed(config, Buffer.from(body + ' '), sign('app-secret'), undefined), false);
  assert.equal(isMetaWebhookAllowed(config, undefined, sign('app-secret'), undefined), false);
  assert.equal(isMetaWebhookAllowed(config, body, 'sha256=', undefined), false);
});

test('accepts our relay by token, and never by an empty one', () => {
  assert.equal(isMetaWebhookAllowed(config, body, undefined, 'relay-token'), true);
  assert.equal(isMetaWebhookAllowed(config, body, undefined, 'guess'), false);
  assert.equal(isMetaWebhookAllowed({ ...config, RELAY_TOKEN: '' }, body, undefined, ''), false);
});

test('without a secret it keeps accepting everything', () => {
  assert.equal(isMetaWebhookAllowed({ APP_SECRETS: [], RELAY_TOKEN: '' }, body, undefined, undefined), true);
});

test('keeps the raw body for every path the Express route accepts', async () => {
  const app = express();
  app.use(express.json({ verify: (req: express.Request, _res, raw) => { if (isMetaWebhookPath(req.path)) req['rawBody'] = raw; } }));
  app.use('/', express.Router().post('/webhook/meta', (req, res) => {
    res.sendStatus(isMetaWebhookAllowed(config, req['rawBody'], req.get('x-hub-signature-256'), undefined) ? 200 : 401);
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');

  try {
    const { port } = server.address() as AddressInfo;
    const post = async (path: string, secret = 'app-secret') =>
      (await fetch(`http://127.0.0.1:${port}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(secret) },
        body,
      })).status;

    for (const path of ['/webhook/meta', '/webhook/meta/', '/Webhook/META', '/webhook/meta/?a=1']) {
      assert.equal(await post(path), 200, path);
      assert.equal(await post(path, 'other-app'), 401, path);
    }
    assert.equal(await post('/webhook/meta/other'), 404);
  } finally {
    server.close();
  }
});
