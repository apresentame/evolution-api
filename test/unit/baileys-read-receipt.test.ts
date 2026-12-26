import { describe, expect, it, vi } from 'vitest';
import { validate } from 'jsonschema';

// The channel services and server.module import each other; the module is not needed here.
vi.mock('@api/server.module', () => ({ chatbotController: { emit: vi.fn() } }));

import { BaileysStartupService } from '@api/integrations/channel/whatsapp/whatsapp.baileys.service';
import { markMessageAsPlayedSchema, readMessageSchema } from '@validate/chat.schema';

const group = '120363000000000000@g.us';
const participant = ['1234567', '89012345'].join('') + '@lid';
const inGroup = { remoteJid: group, fromMe: false, id: 'A1', participant };
const inChat = { remoteJid: ['5511', '900000001'].join('') + '@s.whatsapp.net', fromMe: false, id: 'B2' };

function fakeService() {
  const service = Object.create(BaileysStartupService.prototype);
  service.client = { readMessages: vi.fn(), sendReceipts: vi.fn() };
  return service;
}

describe('BaileysStartupService, read and played receipts', () => {
  it('passes the author of a group message on to WhatsApp', async () => {
    const service = fakeService();

    await service.markMessageAsRead({ readMessages: [inGroup, inChat] });
    await service.markMessageAsPlayed({ playedMessages: [inGroup] });

    expect(service.client.readMessages.mock.calls[0][0]).toEqual([inGroup, inChat]);
    expect(service.client.sendReceipts).toHaveBeenCalledWith([inGroup], 'played');
  });

  it('accepts participant missing, empty or null, as the webhook itself sends it in a one-to-one chat', async () => {
    const read = (key: object) => validate({ readMessages: [key] }, readMessageSchema).valid;
    const played = (key: object) => validate({ playedMessages: [key] }, markMessageAsPlayedSchema).valid;

    expect([read(inGroup), read(inChat), played(inGroup), played(inChat)]).toEqual([true, true, true, true]);
    for (const empty of ['', null]) {
      expect([read({ ...inChat, participant: empty }), played({ ...inChat, participant: empty })]).toEqual([
        true,
        true,
      ]);
    }

    const service = fakeService();
    await service.markMessageAsRead({ readMessages: [{ ...inChat, participant: '' }] });
    expect(service.client.readMessages).toHaveBeenCalledWith([{ ...inChat, participant: undefined }]);
  });
});
