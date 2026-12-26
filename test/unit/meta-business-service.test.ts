import { inspect } from 'node:util';

import axios from 'axios';
import { describe, expect, it, vi } from 'vitest';

// The channel services and server.module import each other; the module is not needed here.
vi.mock('@api/server.module', () => ({ chatbotController: { emit: vi.fn() } }));
vi.mock('@utils/sendTelemetry', () => ({ sendTelemetry: vi.fn() }));

import { BusinessStartupService } from '@api/integrations/channel/meta/whatsapp.business.service';
import { Events } from '@api/types/wa.types';

const number = ['5511', '900000001'].join('');
const remoteJid = `${number}@s.whatsapp.net`;

// A service with only what the tested methods touch; the methods themselves come from the real prototype.
function fakeService(stored: Record<string, any> = {}) {
  const service = Object.create(BusinessStartupService.prototype);
  Object.assign(service, {
    // `instance` first: the instanceId setter writes into it.
    instance: { name: 'meta-test' },
    instanceId: 'instance-id',
    phoneNumber: number,
    logger: { log: vi.fn(), error: vi.fn(), verbose: vi.fn(), warn: vi.fn(), info: vi.fn() },
    configService: { get: (key: string) => (key === 'CHATWOOT' ? { ENABLED: false } : {}) },
    sendDataWebhook: vi.fn(),
    post: vi.fn().mockResolvedValue({ messages: [{ id: 'wamid.sent' }] }),
    getIdMedia: vi.fn().mockResolvedValue('media-id'),
    prismaRepository: {
      message: {
        findFirst: vi.fn(async ({ where }) => stored[where.key.equals] ?? null),
        create: vi.fn().mockResolvedValue({}),
      },
      messageUpdate: { create: vi.fn() },
    },
  });
  return service;
}

const storedMessage = (id: string) => ({ id: `db-${id}`, key: { id, remoteJid, fromMe: true } });
const status = (id: string, extra: Record<string, any> = {}) => ({
  id,
  status: 'read',
  recipient_id: number,
  ...extra,
});

function updatedIds(service: any, event = Events.MESSAGES_UPDATE) {
  return service.sendDataWebhook.mock.calls.filter(([e]) => e === event).map(([, data]) => data.keyId ?? data.id);
}

describe('BusinessStartupService.messageHandle, status batches', () => {
  it('keeps going after a status for a message that is not in the database', async () => {
    const service = fakeService({ 'wamid.known': storedMessage('wamid.known') });
    await service.messageHandle({ statuses: [status('wamid.foreign'), status('wamid.known')] }, {}, {});
    expect(updatedIds(service)).toEqual(['wamid.known']);
  });

  it('keeps going after an ignored group status', async () => {
    const service = fakeService({ 'wamid.known': storedMessage('wamid.known') });
    const group = status('wamid.group', { recipient_id: ['120363', '000000001@g.us'].join('') });
    await service.messageHandle({ statuses: [group, status('wamid.known')] }, {}, { groups_ignore: true });
    expect(updatedIds(service)).toEqual(['wamid.known']);
  });

  it('keeps going after a deleted message', async () => {
    const service = fakeService({ 'wamid.a': storedMessage('wamid.a'), 'wamid.b': storedMessage('wamid.b') });
    const deleted = { id: 'wamid.a', recipient_id: number, message: null, status: undefined };
    await service.messageHandle({ statuses: [deleted, status('wamid.b')] }, {}, {});
    expect(updatedIds(service, Events.MESSAGES_DELETE)).toEqual(['wamid.a']);
    expect(updatedIds(service)).toEqual(['wamid.b']);
  });
});

describe('BusinessStartupService.messageHandle, invalid and failed statuses', () => {
  it('skips a status without a status value and keeps going', async () => {
    const service = fakeService({ 'wamid.a': storedMessage('wamid.a'), 'wamid.b': storedMessage('wamid.b') });
    const broken = { id: 'wamid.a', recipient_id: number };

    await service.messageHandle({ statuses: [broken, status('wamid.b')] }, {}, {});

    expect(updatedIds(service)).toEqual(['wamid.b']);
  });

  it('sends and stores the Meta errors of a failed status', async () => {
    const service = fakeService({ 'wamid.a': storedMessage('wamid.a') });
    const errors = [{ code: 131026, title: 'Message undeliverable' }];

    await service.messageHandle({ statuses: [status('wamid.a', { status: 'failed', errors })] }, {}, {});

    const [, event] = service.sendDataWebhook.mock.calls.find(([e]) => e === Events.MESSAGES_UPDATE);
    expect(event).toEqual(expect.objectContaining({ keyId: 'wamid.a', status: 'FAILED', errors }));
    expect(service.prismaRepository.messageUpdate.create.mock.calls[0][0].data.errors).toEqual(errors);
  });
});

describe('BusinessStartupService.audioWhatsapp', () => {
  it('sends audio from a URL without a file extension, as Chatwoot attachments are served', async () => {
    const service = fakeService();
    const audio = 'https://chatwoot.example.com/rails/active_storage/blobs/redirect/eyJfcmFpbHMiOnt9/audio';

    await service.audioWhatsapp({ number, audio });

    expect(service.post).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'audio', audio: { link: audio } }),
      'messages',
    );
  });

  it('uploads Ogg/Opus base64 voice notes as audio/ogg with the opus codec, not audio/mpeg', async () => {
    const service = fakeService();
    const oggOpus = Buffer.concat([
      Buffer.from('OggS', 'latin1'),
      Buffer.from([0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 19]),
      Buffer.from('OpusHead', 'latin1'),
      Buffer.alloc(43),
    ]);

    const media = await service.processAudio(oggOpus.toString('base64'), number, undefined);

    const uploaded = service.getIdMedia.mock.calls[0][0];
    expect(uploaded.mimetype).toBe('audio/ogg; codecs=opus');
    expect(uploaded.fileName).toMatch(/\.ogg$/);
    expect(media).toEqual(expect.objectContaining({ id: 'media-id', type: 'id', mimetype: 'audio/ogg; codecs=opus' }));
  });

  it('keeps base64 MP3 uploads as audio/mpeg', async () => {
    const service = fakeService();
    const mp3 = Buffer.concat([Buffer.from('ID3', 'latin1'), Buffer.from([4, 0, 0, 0, 0, 0, 0]), Buffer.alloc(54)]);

    const media = await service.processAudio(mp3.toString('base64'), number, undefined);

    expect(service.getIdMedia.mock.calls[0][0]).toEqual(
      expect.objectContaining({ mimetype: 'audio/mpeg', fileName: expect.stringMatching(/\.mp3$/) }),
    );
    expect(media.mimetype).toBe('audio/mpeg');
  });
});

describe('BusinessStartupService.buttonMessage, link buttons', () => {
  it('sends a url button as an interactive cta_url message', async () => {
    const service = fakeService();
    const url = 'https://example.com/order/42';

    await service.buttonMessage({
      number,
      title: 'Your order',
      buttons: [{ type: 'url', displayText: 'Track order', url }],
    });

    expect(service.post).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'interactive',
        interactive: {
          type: 'cta_url',
          body: { text: 'Your order' },
          action: { name: 'cta_url', parameters: { display_text: 'Track order', url } },
        },
      }),
      'messages',
    );
  });

  it.each([
    ['without a display text', undefined],
    ['with a display text longer than 20 characters', 'Track your order right now'],
  ])('rejects a url button %s before calling Meta', async (_case, displayText) => {
    const service = fakeService();

    await expect(
      service.buttonMessage({
        number,
        title: 'Your order',
        buttons: [{ type: 'url', displayText, url: 'https://example.com/order/42' }],
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(service.post).not.toHaveBeenCalled();
  });

  it('keeps reply buttons as an interactive button message', async () => {
    const service = fakeService();

    await service.buttonMessage({
      number,
      title: 'Pick one',
      buttons: [
        { type: 'reply', displayText: 'Yes', id: 'yes' },
        { type: 'reply', displayText: 'No', id: 'no' },
      ],
    });

    const [content] = service.post.mock.calls[0];
    expect(content.interactive.type).toBe('button');
    expect(content.interactive.action.buttons).toEqual([
      { type: 'reply', reply: { title: 'Yes', id: 'yes' } },
      { type: 'reply', reply: { title: 'No', id: 'no' } },
    ]);
  });
});

describe('BusinessStartupService.listMessage', () => {
  it('sends a row without description, which is optional for Meta', async () => {
    const service = fakeService();
    const rows = [
      { title: 'Buy', rowId: 'opt_1' },
      { title: 'Rent', description: 'x'.repeat(80), rowId: 'opt_2' },
    ];

    await service.listMessage({
      number,
      title: 'Menu',
      description: 'How can we help?',
      footerText: 'Reply here',
      buttonText: 'Open',
      sections: [{ title: 'Options', rows }],
    });

    const [content] = service.post.mock.calls[0];
    expect(content.interactive.action.sections[0].rows).toEqual([
      { title: 'Buy', id: 'opt_1' },
      { title: 'Rent', description: 'x'.repeat(72), id: 'opt_2' },
    ]);
  });
});

describe('BusinessStartupService.markMessageAsRead', () => {
  const read = (id: string) => ({ id, fromMe: false, remoteJid });

  function readService(post = vi.fn().mockResolvedValue({ success: true })) {
    const service = fakeService();
    Object.assign(service.instance, { token: 'meta-access-token', number: 'phone-number-id' });
    service.post = post;
    return service;
  }

  it('sends a read status to Meta for each message', async () => {
    const service = readService();

    const result = await service.markMessageAsRead({ readMessages: [read('wamid.a'), read('wamid.b')] });

    expect(service.post.mock.calls).toEqual([
      [{ messaging_product: 'whatsapp', status: 'read', message_id: 'wamid.a' }, 'messages'],
      [{ messaging_product: 'whatsapp', status: 'read', message_id: 'wamid.b' }, 'messages'],
    ]);
    expect(result).toEqual({ message: 'Messages marked as read', read: 'success' });
  });

  it('fails with the Meta error message when Meta rejects the status', async () => {
    const post = vi.fn().mockResolvedValue({ message: 'Invalid parameter', type: 'OAuthException', code: 100 });
    const service = readService(post);

    await expect(service.markMessageAsRead({ readMessages: [read('wamid.a')] })).rejects.toMatchObject({
      status: 400,
      message: [expect.stringContaining('Invalid parameter')],
    });
  });

  it('rejects an empty list without calling Meta', async () => {
    const service = readService();

    await expect(service.markMessageAsRead({ readMessages: [] })).rejects.toMatchObject({ status: 400 });
    expect(service.post).not.toHaveBeenCalled();
  });
});

describe('BusinessStartupService.eventHandler, incoming messages', () => {
  function inboundService() {
    const service = fakeService();
    Object.assign(service, { localSettings: {}, localWebhook: {}, findSettings: vi.fn().mockResolvedValue({}) });
    Object.assign(service.prismaRepository, {
      contact: { findFirst: vi.fn().mockResolvedValue(null), createMany: vi.fn(), updateMany: vi.fn() },
    });
    return service;
  }

  const metadata = { phone_number_id: 'phone-number-id', display_phone_number: '551130000000' };
  const referral = { source_id: 'ad-1', source_type: 'ad' };
  const incoming = (type: string, extra: Record<string, any> = {}) => ({
    id: `wamid.${type}`,
    from: number,
    timestamp: '1',
    type,
    ...extra,
  });
  const sent = (service: any, event: string) =>
    service.sendDataWebhook.mock.calls.filter(([e]) => e === event).map(([, data]) => data);

  it.each([
    ['text', { text: { body: 'hi' } }],
    ['image', { image: { id: 'media', mime_type: 'image/jpeg' } }],
    ['video', { video: { id: 'media', mime_type: 'video/mp4' } }],
    ['audio', { audio: { id: 'media', voice: true } }],
    ['sticker', { sticker: { id: 'media' } }],
    ['button', { button: { text: 'Yes' } }],
  ])('keeps the ad referral of a %s message as contextInfo.ad_info', async (type, extra) => {
    const service = inboundService();

    await service.eventHandler({ metadata, messages: [incoming(type, { ...extra, referral })] });

    const [message] = sent(service, Events.MESSAGES_UPSERT);
    expect(message.contextInfo.ad_info).toEqual(referral);
    expect(message.message.contextInfo.ad_info).toEqual(referral);
  });

  it('keeps the quoted id next to a referral sent inside context', async () => {
    const service = inboundService();
    const context = { id: 'wamid.quoted', referral };

    await service.eventHandler({ metadata, messages: [incoming('text', { text: { body: 'hi' }, context })] });

    expect(sent(service, Events.MESSAGES_UPSERT)[0].contextInfo).toEqual({
      stanzaId: 'wamid.quoted',
      ad_info: referral,
    });
  });

  it('handles every message of a batch, even after one that cannot be parsed', async () => {
    const service = inboundService();

    await service.eventHandler({
      metadata,
      messages: [
        incoming('contacts', { contacts: [{}] }),
        incoming('text', { text: { body: 'hi' } }),
        incoming('reaction', { reaction: { message_id: 'wamid.x', emoji: 'ok' } }),
      ],
    });

    expect(sent(service, Events.MESSAGES_UPSERT).map((m) => m.key.id)).toEqual(['wamid.text', 'wamid.reaction']);
  });

  it('identifies a contact without a phone by BSUID, and keeps BSUID out of the Contact table', async () => {
    const service = inboundService();
    const bsuid = 'BR.abc123';

    await service.eventHandler({
      metadata,
      contacts: [{ user_id: bsuid, profile: { name: 'Ana' } }],
      messages: [incoming('text', { from: undefined, from_user_id: bsuid, text: { body: 'hi' } })],
    });

    expect(sent(service, Events.MESSAGES_UPSERT)[0].key).toEqual(expect.objectContaining({ remoteJid: bsuid, bsuid }));
    expect(sent(service, Events.CONTACTS_UPSERT)[0].bsuid).toBe(bsuid);
    const { data } = service.prismaRepository.contact.createMany.mock.calls[0][0];
    expect(data).toEqual({ remoteJid: bsuid, pushName: 'Ana', instanceId: 'instance-id' });
  });

  it('sends the errors of a refused send, which was never stored', async () => {
    const service = inboundService();
    const errors = [{ code: 131047 }];

    await service.eventHandler({ metadata, statuses: [status('wamid.refused', { status: 'failed', errors })] });

    expect(sent(service, Events.MESSAGES_UPDATE)).toEqual([
      expect.objectContaining({ keyId: 'wamid.refused', status: 'FAILED', errors }),
    ]);
  });
});

describe('BusinessStartupService.textMessage', () => {
  const text = { number, text: 'hi' };

  it('answers with the message Meta accepted even when it cannot be saved', async () => {
    const service = fakeService();
    service.prismaRepository.message.create.mockRejectedValue(new Error('database down'));

    expect((await service.textMessage(text)).key.id).toBe('wamid.sent');
    expect(service.logger.error).toHaveBeenCalledWith(expect.arrayContaining(['wamid.sent', 'database down']));
  });

  it('tells why the send failed when Graph does not answer', async () => {
    const service = fakeService();
    delete service.post;
    const headers = { Authorization: 'Bearer secret-token' };
    vi.spyOn(axios, 'post').mockRejectedValueOnce(
      Object.assign(new Error('connect ECONNREFUSED'), { config: { headers } }),
    );

    await expect(service.textMessage(text)).rejects.toMatchObject({
      message: expect.arrayContaining([expect.stringContaining('connect ECONNREFUSED')]),
    });
    expect(service.prismaRepository.message.create).not.toHaveBeenCalled();
    expect(inspect(service.logger.error.mock.calls, { depth: null })).not.toContain('secret-token');
  });
});
