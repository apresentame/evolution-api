import { createHash, createHmac, timingSafeEqual } from 'crypto';

type MetaWebhookAuth = { APP_SECRETS: string[]; RELAY_TOKEN: string };

// Hashing first gives both sides the same length, which timingSafeEqual requires.
const same = (a: string, b: string) =>
  timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

// Routes whose signature covers the bytes as sent. Same matching as Express: any case, optional trailing slash.
export const isSignedWebhookPath = (path: string) => /^\/webhook\/(meta|evohub)\/?$/i.test(path);

/**
 * Who may deliver to /webhook/meta: Meta itself, proven by X-Hub-Signature-256 (HMAC of the raw body with the app
 * secret), or our own relay, proven by a token that the reverse proxy adds only for our servers.
 * Without a configured secret every delivery is accepted, as before.
 */
export function isMetaWebhookAllowed(
  config: MetaWebhookAuth,
  rawBody: Buffer | undefined,
  signature: string | undefined,
  relayToken: string | undefined,
): boolean {
  if (!config.APP_SECRETS.length) return true;
  if (config.RELAY_TOKEN && relayToken && same(relayToken, config.RELAY_TOKEN)) return true;
  if (!rawBody || !signature) return false;

  return config.APP_SECRETS.some((secret) =>
    same(signature, 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex')),
  );
}
