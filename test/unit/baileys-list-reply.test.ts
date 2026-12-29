import { generateWAMessageFromContent, generateWAMessageContent } from 'baileys';
import { validate } from 'jsonschema';
import { describe, expect, it, vi } from 'vitest';

// The channel services and server.module import each other; the module is not needed here.
vi.mock('@api/server.module', () => ({ chatbotController: { emit: vi.fn() } }));

import { BaileysStartupService } from '@api/integrations/channel/whatsapp/whatsapp.baileys.service';
import { listReplyMessageSchema } from '@validate/message.schema';

const number = ['5511', '900000001'].join('');
const jid = `${number}@s.whatsapp.net`;
const quoted: any = {
  key: { id: 'LIST1', remoteJid: jid, fromMe: false },
  message: {
    listMessage: { description: 'Menu', buttonText: 'Ver', sections: [{ rows: [{ rowId: '3', title: 'Locação' }] }] },
  },
};

function fakeService() {
  const service = Object.create(BaileysStartupService.prototype);
  Object.assign(service, {
    instance: { name: 'baileys-test', wuid: 'me@s.whatsapp.net' },
    logger: { log: vi.fn(), error: vi.fn(), verbose: vi.fn(), warn: vi.fn(), info: vi.fn() },
    client: { sendMessage: vi.fn(async () => ({})) },
  });
  return service;
}

describe('BaileysStartupService.listReplyMessage', () => {
  it('sends the chosen row quoting the list', async () => {
    const service = fakeService();
    service.sendMessageWithTyping = vi.fn(async () => ({}));

    await service.listReplyMessage({ number, title: 'Locação', rowId: '3', quoted });

    const [to, content, options] = service.sendMessageWithTyping.mock.calls[0];
    expect(to).toBe(number);
    expect(content).toEqual({
      listReply: { title: 'Locação', listType: 1, singleSelectReply: { selectedRowId: '3' } },
    });
    expect(options.quoted).toBe(quoted);
  });

  it('goes out as a list response, never as a forward', async () => {
    const service = fakeService();
    const listReply = { title: 'Locação', listType: 1, singleSelectReply: { selectedRowId: '3' } };

    await service.sendMessage(jid, { listReply }, undefined, undefined, quoted, null, undefined, { mentionedJid: [] });

    const [to, content, option] = service.client.sendMessage.mock.calls[0];
    expect(to).toBe(jid);
    expect(content.forward).toBeUndefined();
    expect(option.quoted).toBe(quoted);

    const sent = generateWAMessageFromContent(jid, await generateWAMessageContent(content, {} as any), {
      userJid: 'me@s.whatsapp.net',
      quoted: option.quoted,
    });
    expect(sent.message.listResponseMessage).toMatchObject({
      title: 'Locação',
      singleSelectReply: { selectedRowId: '3' },
      contextInfo: { stanzaId: 'LIST1', participant: jid },
    });
    expect(sent.message.listResponseMessage.contextInfo.isForwarded).toBeFalsy();
  });
});

describe('listReplyMessageSchema', () => {
  const base = { number, title: 'Locação', rowId: '3', quoted };

  it('accepts the payload and requires the title, the row and the quoted list', () => {
    expect(validate(base, listReplyMessageSchema).valid).toBe(true);
    expect(validate({ ...base, title: '' }, listReplyMessageSchema).valid).toBe(false);
    for (const field of ['title', 'rowId', 'quoted']) {
      const { [field]: _omit, ...without } = base as any;
      expect(validate(without, listReplyMessageSchema).valid).toBe(false);
    }
    expect(validate({ ...base, quoted: {} }, listReplyMessageSchema).valid).toBe(false);
  });
});
