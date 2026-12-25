import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@api/server.module', () => ({}));

import { RabbitmqController } from '@api/integrations/event/rabbitmq/rabbitmq.controller';

function setup() {
  const channel = { assertExchange: vi.fn(), assertQueue: vi.fn(), bindQueue: vi.fn(), publish: vi.fn() };
  const connection = { close: vi.fn() };
  const controller: any = new RabbitmqController({} as any, { waInstances: {} } as any);
  Object.assign(controller, { status: true, amqpChannel: channel, amqpConnection: connection });
  controller.get = async () => ({ enabled: true, events: ['MESSAGES_UPSERT'] });

  const emit = (id: string) => controller.emit({ instanceName: 'one', event: 'messages.upsert', data: { id } } as any);
  const confirmBinding = (call = 0, error: Error | null = null) => channel.bindQueue.mock.calls[call][4](error);
  const published = () => channel.publish.mock.calls.map(([, , content]) => JSON.parse(content.toString()).data.id);

  return { channel, connection, controller, emit, confirmBinding, published };
}

afterEach(() => vi.useRealTimers());

describe('RabbitMQ: first messages of a new queue', () => {
  it('are published only after the broker confirms the binding, in order', async () => {
    const { channel, emit, confirmBinding, published } = setup();
    const sending = [emit('a'), emit('b')];
    await vi.waitFor(() => expect(channel.bindQueue).toHaveBeenCalledTimes(2));
    expect(published()).toEqual([]);

    confirmBinding(0);
    confirmBinding(1);
    await Promise.all(sending);
    expect(published()).toEqual(['a', 'b']);

    await emit('c');
    expect(published()).toEqual(['a', 'b', 'c']);
  });

  it('do not wait forever for a broker that stopped answering', async () => {
    vi.useFakeTimers();
    const { emit, published } = setup();
    const sending = emit('a');
    await vi.advanceTimersByTimeAsync(5000);
    await sending;
    expect(published()).toEqual(['a']);
  });

  it('are retried when the binding fails', async () => {
    const { channel, emit, confirmBinding, published } = setup();
    const sending = emit('a');
    await vi.waitFor(() => expect(channel.bindQueue).toHaveBeenCalledTimes(1));
    confirmBinding(0, new Error('refused'));
    await vi.waitFor(() => expect(channel.bindQueue).toHaveBeenCalledTimes(2));
    confirmBinding(1);
    await sending;
    expect(published()).toEqual(['a']);
  });
});

describe('RabbitMQ: connection loss', () => {
  it('closes the connection even when its channel is already closed, and keeps trying to reconnect', () => {
    vi.useFakeTimers();
    const { connection, controller } = setup();
    controller.reconnectAttempts = 50;
    controller.connect = vi.fn(async () => {});

    controller.handleConnectionLoss();
    expect(connection.close).toHaveBeenCalled();
    expect(controller.amqpChannel).toBeNull();

    vi.advanceTimersByTime(160_000);
    expect(controller.connect).toHaveBeenCalled();
  });
});
