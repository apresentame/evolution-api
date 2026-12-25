import type { proto, SignalKeyStore } from 'baileys';

type StoredMessage = Pick<proto.IWebMessageInfo, 'key' | 'message'>;

// JSON turns the bytes of a message into {"0": 61, "1": 192, …} or {"type": "Buffer", "data": […]}.
function reviveBytes(value: any): any {
  if (value === null || typeof value !== 'object' || value instanceof Uint8Array) return value;
  if (Array.isArray(value)) return value.map(reviveBytes);
  if (value.type === 'Buffer' && Array.isArray(value.data)) return Buffer.from(value.data);

  const keys = Object.keys(value);
  if (keys.length && keys.every((key, index) => key === String(index)))
    return Buffer.from(Object.values<number>(value));

  return Object.fromEntries(keys.map((key) => [key, reviveBytes(value[key])]));
}

/**
 * What Baileys may receive from `getMessage`. It resends whatever comes back, so a miss is `undefined` and a message
 * from the other side never answers for ours. Bytes must be bytes again, or a media is resent without its key.
 */
export function toBaileysMessage(
  stored: StoredMessage | undefined,
  key: proto.IMessageKey,
): proto.IMessage | undefined {
  if (!stored?.message || !!stored.key?.fromMe !== !!key.fromMe) return undefined;

  const message: proto.IMessage = reviveBytes(stored.message);
  const info = message.messageContextInfo;
  const secret = info?.messageSecret as unknown;
  if (typeof secret !== 'string') return message;

  return { ...message, messageContextInfo: { ...info, messageSecret: Buffer.from(secret, 'base64') } };
}

/**
 * Baileys 7.2+ saves one `message-secret` record per message, with no expiry for regular chats. Our stores would turn
 * that into one file (or Redis field) per message. It keeps the recent ones in memory and asks `getMessage` for the rest.
 */
export function withoutMessageSecrets(keys: SignalKeyStore): SignalKeyStore {
  return {
    ...keys,
    get: async (type, ids) => (type === 'message-secret' ? {} : keys.get(type, ids)),
    set: async (data) => {
      const rest = { ...data };
      delete rest['message-secret'];
      if (Object.keys(rest).length) await keys.set(rest);
    },
  };
}
