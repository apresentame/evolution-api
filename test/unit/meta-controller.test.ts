import { expect, it, vi } from 'vitest';

// The channel controllers and server.module import each other; the module is not needed here.
vi.mock('@api/server.module', () => ({}));

import { MetaController } from '@api/integrations/channel/meta/meta.controller';
import { drainPendingWork } from '@utils/pendingWork';

const change = (id: string) => ({ field: 'messages', value: { metadata: { phone_number_id: '1' }, messages: [{ id }] } });
const delivery = (...ids: string[]) => ({
  object: 'whatsapp_business_account',
  entry: [{ changes: ids.map(change) }],
});

function controller($queryRaw: any) {
  const connectToWhatsapp = vi.fn().mockResolvedValue(undefined);
  const prisma: any = { $queryRaw, instance: { findFirst: vi.fn().mockResolvedValue({ name: 'meta' }) } };
  const monitor: any = { waInstances: { meta: { connectToWhatsapp } } };
  return { subject: new MetaController(prisma, monitor), connectToWhatsapp };
}

it('refuses the delivery while the database is down, so Meta sends it again', async () => {
  const { subject, connectToWhatsapp } = controller(vi.fn().mockRejectedValue(new Error('connection refused')));

  await expect(subject.receiveWebhook(delivery('a'))).rejects.toThrow('connection refused');
  expect(connectToWhatsapp).not.toHaveBeenCalled();
});

it('accepts the delivery and leaves its changes as pending work until they are handled', async () => {
  const { subject, connectToWhatsapp } = controller(vi.fn().mockResolvedValue([]));

  expect(await subject.receiveWebhook(delivery('a', 'b'))).toEqual({ status: 'success' });
  expect(await drainPendingWork(2000)).toBe(0);
  expect(connectToWhatsapp.mock.calls.map(([, handled]) => handled.value.messages[0].id)).toEqual(['a', 'b']);
});
