import { describe, expect, it, vi } from 'vitest';

// The channel services and server.module import each other; the module is not needed here.
vi.mock('@api/server.module', () => ({ chatbotController: { emit: vi.fn() } }));

import { BaileysStartupService } from '@api/integrations/channel/whatsapp/whatsapp.baileys.service';

const contact = ['5511', '900000002'].join('') + '@s.whatsapp.net';
const lid = '100000000000001@lid';
const file = { buffer: Buffer.from('uploaded-bytes') };

function fakeService() {
  const service = Object.create(BaileysStartupService.prototype);
  return Object.assign(service, {
    sendMessageWithTyping: vi.fn(async (..._args: any[]) => ({})),
    downloadMediaBuffer: vi.fn(async () => Buffer.from('downloaded-bytes')),
    client: { sendReceipts: vi.fn(async () => undefined) },
  });
}

describe('BaileysStartupService with an uploaded file', () => {
  it('sends the uploaded audio when encoding is off', async () => {
    const service = fakeService();
    await service.audioWhatsapp({ number: contact, encoding: false }, file);
    expect(service.sendMessageWithTyping.mock.calls[0][1].audio).toEqual(file.buffer);
  });

  it.each(['image', 'video'])('posts an uploaded %s to the status', async (type) => {
    const service = fakeService();
    await service.statusMessage({ type, statusJidList: [contact] }, file);
    expect(service.sendMessageWithTyping.mock.calls[0][1].status.content[type]).toEqual(file.buffer);
  });

  it('still downloads a URL', async () => {
    const service = fakeService();
    await service.audioWhatsapp({ number: contact, encoding: false, audio: 'https://example.com/a.ogg' });
    expect(service.sendMessageWithTyping.mock.calls[0][1].audio).toEqual(Buffer.from('downloaded-bytes'));
  });
});

describe('BaileysStartupService.markMessageAsPlayed', () => {
  it('marks an audio of a contact known only by LID', async () => {
    const service = fakeService();
    await service.markMessageAsPlayed({ playedMessages: [{ id: 'A1', fromMe: false, remoteJid: lid }] });
    expect(service.client.sendReceipts).toHaveBeenCalledWith([{ id: 'A1', fromMe: false, remoteJid: lid }], 'played');
  });
});
