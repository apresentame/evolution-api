import { Boom } from '@hapi/boom';
import { expect, it, vi } from 'vitest';

// The channel services and server.module import each other; the module is not needed here.
vi.mock('@api/server.module', () => ({ chatbotController: { emit: vi.fn() } }));

import { ReconnectCircuit } from '@api/integrations/channel/whatsapp/baileys-reconnect';
import { BaileysStartupService } from '@api/integrations/channel/whatsapp/whatsapp.baileys.service';

const RECONNECT = { MAX_ATTEMPTS: 0, CIRCUIT_MAX_DROPS: 0, CIRCUIT_WINDOW_MS: 1_800_000, STABLE_MS: 120_000 };

function waitingForQrCode() {
  const service = Object.create(BaileysStartupService.prototype);
  Object.assign(service, {
    instance: { name: 'baileys-test', qrcode: { count: 6 }, authState: { state: { creds: {} } } },
    logger: { info: vi.fn(), warn: vi.fn() },
    configService: { get: () => ({ RECONNECT }) },
    connectionEventOrder: 0,
    reconnectAttempts: 0,
    openedAt: Infinity,
    _lastStream515At: 0,
    reconnectCircuit: new ReconnectCircuit(RECONNECT),
    scheduleReconnect: vi.fn(),
    persistConnectionStatus: vi.fn(async () => undefined),
  });
  return service;
}

const close = (statusCode: number) => ({
  connection: 'close',
  lastDisconnect: { error: new Boom('closed', { statusCode }), date: new Date() },
});

const lastDelay = (service: any) => service.scheduleReconnect.mock.lastCall[0];

it('reconnects right after pairing, however many QR codes expired before the scan', async () => {
  const service = waitingForQrCode();
  for (let i = 0; i < 6; i++) await service.connectionUpdate(close(428));
  expect(lastDelay(service)).toBe(60_000);

  await service.connectionUpdate({ isNewLogin: true, qr: undefined });
  await service.connectionUpdate(close(515));
  expect(lastDelay(service)).toBe(3_000);
});

it('still backs off when the restarts after pairing keep failing', async () => {
  const service = waitingForQrCode();
  await service.connectionUpdate({ isNewLogin: true, qr: undefined });
  await service.connectionUpdate(close(515));
  await service.connectionUpdate(close(515));
  expect(lastDelay(service)).toBe(6_000);
});
