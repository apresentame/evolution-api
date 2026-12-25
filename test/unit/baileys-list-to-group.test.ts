import { describe, expect, it, vi } from 'vitest';

// The channel services and server.module import each other; the module is not needed here.
vi.mock('@api/server.module', () => ({ chatbotController: { emit: vi.fn() } }));

import { BaileysStartupService } from '@api/integrations/channel/whatsapp/whatsapp.baileys.service';

const ownJid = ['5511', '900000001'].join('') + '@s.whatsapp.net';
const contact = ['5511', '900000002'].join('') + '@s.whatsapp.net';
const group = ['120363', '000000001'].join('') + '@g.us';

async function sendList(jid: string) {
  const service = Object.create(BaileysStartupService.prototype);
  const relayMessage = vi.fn(async (..._args: any[]) => 'RELAYED-ID');
  Object.assign(service, {
    instance: { name: 'baileys-test', wuid: ownJid },
    logger: { log: vi.fn(), error: vi.fn(), verbose: vi.fn(), warn: vi.fn(), info: vi.fn() },
    configService: { get: () => ({ REDIS: {}, LOCAL: { ENABLED: true } }) },
    whatsappNumber: async () => [{ jid, exists: true }],
    getGroupMetadataCache: async () => ({ participants: [] }),
    client: { relayMessage },
    // Only what reaches WhatsApp matters here, so the flow stops right after the send.
    prepareMessage: () => {
      throw new Error('sent');
    },
  });
  const sections = [{ title: 'Section', rows: [{ title: 'Row', rowId: '1' }] }];
  await service.listMessage({ number: jid, title: 'List', buttonText: 'Open', sections }).catch(() => undefined);
  return relayMessage.mock.calls[0];
}

describe('BaileysStartupService.listMessage', () => {
  // Without the biz node the list arrives empty on WhatsApp Web and Desktop.
  it.each([
    ['a contact', contact],
    ['a group', group],
  ])('sends the biz node to %s', async (_name, jid) => {
    const [to, message, options] = await sendList(jid);
    expect(to).toBe(jid);
    expect(message.listMessage.title).toBe('List');
    expect(options.additionalNodes).toEqual([expect.objectContaining({ tag: 'biz' })]);
  });
});
