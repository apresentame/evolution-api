// npx tsx --test test/metaWebhookAuth.test.ts
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';

import { isMetaWebhookAllowed } from '../src/utils/metaWebhookAuth';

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
