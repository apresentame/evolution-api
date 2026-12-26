import { expect, it, vi } from 'vitest';

// The channel services and server.module import each other; the module is not needed here.
vi.mock('@api/server.module', () => ({ chatbotController: { emit: vi.fn() } }));

import { BaileysStartupService } from '@api/integrations/channel/whatsapp/whatsapp.baileys.service';
import { Events } from '@api/types/wa.types';

const contact = ['5511', '900000002'].join('') + '@s.whatsapp.net';

it('answers with the message WhatsApp accepted even when it cannot be saved', async () => {
  const service = Object.create(BaileysStartupService.prototype);
  const config = { DATABASE: { SAVE_DATA: { NEW_MESSAGE: true } }, S3: { ENABLE: true } };
  Object.assign(service, {
    instance: { name: 'baileys-test' },
    instanceId: 'instance-id',
    logger: { log: vi.fn(), error: vi.fn(), verbose: vi.fn(), warn: vi.fn(), info: vi.fn() },
    configService: { get: (key: string) => config[key] ?? {} },
    localWebhook: {},
    whatsappNumber: async () => [{ jid: contact, exists: true }],
    client: {},
    sendMessage: vi.fn().mockResolvedValue({
      key: { id: 'SENT', remoteJid: contact, fromMe: true },
      message: { imageMessage: {} },
      messageTimestamp: 1,
    }),
    sendDataWebhook: vi.fn(),
    prismaRepository: { message: { create: vi.fn().mockRejectedValue(new Error('database down')) } },
  });

  const sent = await service.sendMessageWithTyping(contact, { conversation: 'hi' }, {});

  expect(sent.key.id).toBe('SENT');
  expect(service.logger.error).toHaveBeenCalledWith(expect.arrayContaining(['SENT', 'database down']));
  expect(service.sendDataWebhook).toHaveBeenCalledWith(Events.SEND_MESSAGE, expect.anything());
});
