import axios from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@api/server.module', () => ({}));

import { WebhookController } from '@api/integrations/event/webhook/webhook.controller';

afterEach(() => vi.restoreAllMocks());

const emit = async (webhookByEvents: boolean) => {
  const post = vi.spyOn(axios, 'post').mockResolvedValue({ status: 200 });
  const controller = Object.assign(Object.create(WebhookController.prototype), {
    logger: { log: vi.fn(), error: vi.fn() },
    monitor: { waInstances: { main: { instanceId: 'instance-id' } } },
    get: async () => ({
      enabled: true,
      events: ['MESSAGES_UPSERT'],
      url: 'http://system.test/evolution, https://relay.test/hook,not-a-url',
      webhookByEvents,
    }),
  });

  await controller.emit({ instanceName: 'main', origin: 'test', event: 'messages.upsert', data: {}, local: true });

  return post.mock.calls.map(([url]) => url);
};

describe('webhook with comma separated urls', () => {
  it('appends the event to the first url only when byEvents is on', async () => {
    expect(await emit(true)).toEqual(['http://system.test/evolution/messages-upsert', 'https://relay.test/hook']);
  });

  it('posts to each url as written when byEvents is off', async () => {
    expect(await emit(false)).toEqual(['http://system.test/evolution', 'https://relay.test/hook']);
  });
});
