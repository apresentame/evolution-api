import { EventEmitter } from 'events';
import { expect, it, vi } from 'vitest';

// The channel services and server.module import each other; the module is not needed here.
vi.mock('@api/server.module', () => ({ chatbotController: { emit: vi.fn() } }));

let deliver: (events: Record<string, any>) => Promise<void>;
vi.mock('@utils/processSocketEvents', () => ({ processSocketEvents: (_: unknown, handler: any) => (deliver = handler) }));

import { BaileysStartupService } from '@api/integrations/channel/whatsapp/whatsapp.baileys.service';

function fakeService(settings: Record<string, unknown> = {}) {
  const service = Object.create(BaileysStartupService.prototype);
  Object.assign(service, {
    instance: { id: 'instance-id', name: 'baileys-test' },
    client: { ev: new EventEmitter() },
    eventProcessingQueue: Promise.resolve(),
    configService: { get: () => ({}) },
    logger: { error: vi.fn() },
    findSettings: vi.fn(async () => settings),
    sendDataWebhook: vi.fn(),
    contactHandle: { 'contacts.update': vi.fn() },
    labelHandle: { 'labels.association': vi.fn(), 'labels.edit': vi.fn() },
  });
  service.eventHandler();
  return service;
}

const run = async (service: any, events: Record<string, any>) => {
  await deliver(events);
  await service.eventProcessingQueue;
};

it('ignores the presence of an ignored group without dropping the rest of the batch', async () => {
  const service = fakeService({ groupsIgnore: true });

  await run(service, { 'presence.update': { id: '123@g.us' }, 'contacts.update': [{ id: 'a' }] });

  expect(service.sendDataWebhook).not.toHaveBeenCalled();
  expect(service.contactHandle['contacts.update']).toHaveBeenCalledWith([{ id: 'a' }]);
});

it('handles a label edit that arrives with a label association', async () => {
  const service = fakeService();

  await run(service, { 'labels.association': { type: 'add' }, 'labels.edit': { id: '1' } });

  expect(service.labelHandle['labels.association']).toHaveBeenCalled();
  expect(service.labelHandle['labels.edit']).toHaveBeenCalledWith({ id: '1' });
});
