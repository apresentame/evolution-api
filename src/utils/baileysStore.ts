import type { proto, SignalKeyStore } from 'baileys';

type StoredMessage = Pick<proto.IWebMessageInfo, 'key' | 'message'>;

/**
 * What Baileys may receive from `getMessage`. It resends whatever comes back, so a miss is `undefined` and a message
 * from the other side never answers for ours. The stored JSON has `messageSecret` in base64 and Baileys wants bytes.
 */
export function toBaileysMessage(
  stored: StoredMessage | undefined,
  key: proto.IMessageKey,
): proto.IMessage | undefined {
  if (!stored?.message || !!stored.key?.fromMe !== !!key.fromMe) return undefined;

  const info = stored.message.messageContextInfo;
  const secret = info?.messageSecret as unknown;
  if (typeof secret !== 'string') return stored.message;

  return { ...stored.message, messageContextInfo: { ...info, messageSecret: Buffer.from(secret, 'base64') } };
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
