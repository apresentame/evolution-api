import { EventEmitter2 } from 'eventemitter2';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@api/server.module', () => ({ channelController: { init: vi.fn() } }));

import { InstanceController } from '@api/controllers/instance.controller';
import { channelController } from '@api/server.module';
import { WAMonitoringService } from '@api/services/monitor.service';
import { ConfigService } from '@config/env.config';

const logger = { log: vi.fn(), error: vi.fn(), warn: vi.fn(), info: vi.fn(), verbose: vi.fn() };

describe('InstanceController.deleteInstance', () => {
  it('still removes the instance when clearing the Chatwoot cache fails', async () => {
    const eventEmitter = { emit: vi.fn() };
    const controller = Object.assign(Object.create(InstanceController.prototype), {
      logger,
      eventEmitter,
      configService: { get: () => ({ ENABLED: true }) },
      connectionState: vi.fn(async () => ({ instance: { state: 'close' } })),
      waMonitor: {
        waInstances: {
          gone: {
            instanceId: 'instance-id',
            clearCacheChatwoot: () => {
              throw new Error('chatwoot cache unavailable');
            },
            sendDataWebhook: vi.fn(),
          },
        },
      },
    });

    const result = await controller.deleteInstance({ instanceName: 'gone' });

    expect(result).toEqual(expect.objectContaining({ status: 'SUCCESS' }));
    expect(eventEmitter.emit).toHaveBeenCalledWith('remove.instance', 'gone', 'inner');
  });
});

describe('InstanceController.logout', () => {
  it('ends a session that is only waiting to reconnect', async () => {
    const instance = { hasPendingReconnect: true, logoutInstance: vi.fn() };
    const controller = Object.assign(Object.create(InstanceController.prototype), {
      connectionState: vi.fn(async () => ({ instance: { state: 'close' } })),
      waMonitor: { waInstances: { dropped: instance } },
    });

    await controller.logout({ instanceName: 'dropped' });
    expect(instance.logoutInstance).toHaveBeenCalledTimes(1);

    instance.hasPendingReconnect = false;
    await controller.logout({ instanceName: 'dropped' });
    expect(instance.logoutInstance).toHaveBeenCalledTimes(1);
  });
});

describe('WAMonitoringService boot', () => {
  it('keeps an instance that could not connect, and has it try again', async () => {
    const instance = {
      setInstance: vi.fn(),
      connectToWhatsapp: vi.fn(async () => {
        throw new Error('database down');
      }),
      scheduleReconnect: vi.fn(),
    };
    vi.spyOn(channelController, 'init').mockReturnValueOnce(instance as any);
    const monitor = Object.assign(Object.create(WAMonitoringService.prototype), { logger, waInstances: {} });

    await monitor.setInstance({ instanceName: 'paired', connectionStatus: 'open' }, 0);

    expect(monitor.waInstances.paired).toBe(instance);
    expect(instance.scheduleReconnect).toHaveBeenCalledTimes(1);
  });
});

describe('WAMonitoringService remove.instance', () => {
  it('drops the instance from memory even when its REMOVE_INSTANCE webhook fails', async () => {
    const eventEmitter = new EventEmitter2();
    const monitor = new WAMonitoringService(
      eventEmitter,
      new ConfigService(),
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    vi.spyOn(monitor, 'cleaningUp').mockResolvedValue(undefined);
    vi.spyOn(monitor, 'cleaningStoreData').mockResolvedValue(undefined);
    monitor.waInstances.gone = {
      sendDataWebhook: vi.fn(async () => {
        throw new Error('webhook down');
      }),
    };

    await eventEmitter.emitAsync('remove.instance', 'gone').catch(() => undefined);

    expect(monitor.waInstances.gone).toBeUndefined();
  });
});
