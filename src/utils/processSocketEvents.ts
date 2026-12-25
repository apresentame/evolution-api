import type { BaileysEventMap, WASocket } from 'baileys';

type SocketEvents = Partial<BaileysEventMap>;

/**
 * Baileys destroys the emitter right after it emits the close. Whatever is still buffered, or is emitted later by a
 * message that was already being decrypted, would be dropped, and WhatsApp does not send those messages again.
 */
export function processSocketEvents(ev: WASocket['ev'], handler: (events: SocketEvents) => Promise<void>): void {
  const listener = async (events: SocketEvents) => {
    if (events['connection.update']?.connection === 'close') {
      ev.flush();
      queueMicrotask(() => {
        stop();
        stop = ev.process(listener);
      });
    }

    await handler(events);
  };

  let stop = ev.process(listener);
}
