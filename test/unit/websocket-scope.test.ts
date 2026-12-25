import { createServer, type Server } from 'http';
import { AddressInfo } from 'net';
import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import { WebsocketController } from '@api/integrations/event/websocket/websocket.controller';
import { configService } from '@config/env.config';

const sendNode = { a: vi.fn(), b: vi.fn() };
const clients: Socket[] = [];
let http: Server;
let controller: any;

beforeAll(async () => {
  configService.get<any>('WEBSOCKET').ENABLED = true;
  configService.get<any>('WEBSOCKET').GLOBAL_EVENTS = true;
  configService.get<any>('WEBSOCKET').ALLOWED_HOSTS = '192.0.2.1';
  configService.get<any>('AUTHENTICATION').API_KEY.KEY = 'global';
  const prisma = {
    instance: { findFirst: async ({ where }) => ({ 'token-a': { name: 'a' }, 'token-b': { name: 'b' } })[where.token] },
  };
  const waMonitor = { waInstances: { a: { baileysSendNode: sendNode.a }, b: { baileysSendNode: sendNode.b } } };

  controller = new WebsocketController(prisma as any, waMonitor as any);
  controller.get = async () => ({ enabled: true, events: ['CALL'] });
  http = createServer();
  controller.init(http);
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  for (const name of ['a', 'b']) controller.socket.of(`/${name}`);
});

afterAll(async () => {
  clients.forEach((client) => client.disconnect());
  await controller.socket.close();
});

const connect = (path: string, apikey?: string) => {
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}${path}`;
  const client = io(url, { query: apikey ? { apikey } : {}, transports: ['websocket'], forceNew: true, retries: 0 });
  clients.push(client);
  return new Promise<Socket | string>((resolve) => {
    client.on('connect', () => resolve(client));
    client.on('connect_error', (error) => {
      client.disconnect();
      resolve(error.message);
    });
  });
};

it('lets an instance token reach only its own instance', async () => {
  expect(typeof (await connect('/a'))).toBe('string');
  expect(await connect('/b', 'token-a')).toBe('Forbidden');
  expect(typeof (await connect('/a', 'token-a'))).toBe('object');
  expect(typeof (await connect('/b', 'global'))).toBe('object');

  const scoped = (await connect('/', 'token-a')) as Socket;
  const global = (await connect('/', 'global')) as Socket;
  const received = { scoped: vi.fn(), global: vi.fn() };
  scoped.on('call', received.scoped);
  global.on('call', received.global);

  await controller.emit({ instanceName: 'b', origin: 'test', event: 'call', data: {} });
  scoped.emit('sendNode', { instanceId: 'b', stanza: {} });
  scoped.emit('sendNode', { instanceId: 'a', stanza: {} });

  await vi.waitFor(() => expect(received.global).toHaveBeenCalled());
  await vi.waitFor(() => expect(sendNode.a).toHaveBeenCalled());
  expect(received.scoped).not.toHaveBeenCalled();
  expect(sendNode.b).not.toHaveBeenCalled();
});
