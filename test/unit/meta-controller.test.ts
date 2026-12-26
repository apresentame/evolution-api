import { afterEach, expect, it, vi } from 'vitest';

// The channel controllers and server.module import each other; the module is not needed here.
vi.mock('@api/server.module', () => ({}));

import { MetaController } from '@api/integrations/channel/meta/meta.controller';
import { drainPendingWork } from '@utils/pendingWork';

const change = (id: string) => ({ field: 'messages', value: { metadata: { phone_number_id: '1' }, messages: [{ id }] } });
const delivery = (...ids: string[]) => ({
  object: 'whatsapp_business_account',
  entry: [{ changes: ids.map(change) }],
});

function controller({ findMany = vi.fn().mockResolvedValue([{ name: 'meta' }]), loaded = true } = {}) {
  const connectToWhatsapp = vi.fn().mockResolvedValue(undefined);
  const prisma: any = { instance: { findMany, findFirst: vi.fn().mockResolvedValue({ name: 'meta' }) } };
  const monitor: any = { waInstances: loaded ? { meta: { connectToWhatsapp } } : {} };
  return { subject: new MetaController(prisma, monitor), connectToWhatsapp };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('refuses the delivery while the database is down, so Meta sends it again', async () => {
  const { subject, connectToWhatsapp } = controller({ findMany: vi.fn().mockRejectedValue(new Error('refused')) });

  await expect(subject.receiveWebhook(delivery('a'))).rejects.toMatchObject({ status: 503 });
  expect(connectToWhatsapp).not.toHaveBeenCalled();
});

it('refuses the delivery when the database takes too long', async () => {
  vi.useFakeTimers();
  const { subject } = controller({ findMany: vi.fn(() => new Promise(() => undefined)) as any });

  const refused = expect(subject.receiveWebhook(delivery('a'))).rejects.toMatchObject({ status: 503 });
  await vi.advanceTimersByTimeAsync(3000);
  await refused;
});

it('refuses the delivery for an instance still loading, but only right after a start', async () => {
  const uptime = vi.spyOn(process, 'uptime').mockReturnValue(5);
  const { subject } = controller({ loaded: false });
  await expect(subject.receiveWebhook(delivery('a'))).rejects.toMatchObject({ status: 503 });

  uptime.mockReturnValue(600);
  expect(await subject.receiveWebhook(delivery('a'))).toEqual({ status: 'success' });
});

it('accepts the delivery and leaves its changes as pending work until they are handled', async () => {
  const { subject, connectToWhatsapp } = controller();

  expect(await subject.receiveWebhook(delivery('a', 'b'))).toEqual({ status: 'success' });
  expect(await drainPendingWork(2000)).toBe(0);
  expect(connectToWhatsapp.mock.calls.map(([, handled]) => handled.value.messages[0].id)).toEqual(['a', 'b']);
});
