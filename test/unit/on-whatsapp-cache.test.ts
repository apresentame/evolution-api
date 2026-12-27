import { beforeEach, expect, it, vi } from 'vitest';

type Row = { id: number; remoteJid: string; jidOptions: string; lid: string | null; updatedAt: Date };
type Where = { remoteJid?: string | { in: string[] }; jidOptions?: { contains: string }; OR?: Where[]; id?: number };

const db = vi.hoisted(() => ({ rows: [] as any[], scans: 0, running: 0, peak: 0 }));

const matches = (row: Row, where: Where): boolean =>
  (!where.OR || where.OR.some((option) => matches(row, option))) &&
  (where.id === undefined || row.id === where.id) &&
  (!where.jidOptions || row.jidOptions.includes(where.jidOptions.contains)) &&
  (where.remoteJid === undefined ||
    (typeof where.remoteJid === 'string'
      ? row.remoteJid === where.remoteJid
      : where.remoteJid.in.includes(row.remoteJid)));

vi.mock('@api/server.module', () => {
  const query = async (where: Where, run: () => unknown) => {
    if (JSON.stringify(where ?? {}).includes('contains')) db.scans++;
    db.peak = Math.max(db.peak, ++db.running);
    await new Promise((resolve) => setTimeout(resolve, 1));
    db.running--;
    return run();
  };
  const assertUnique = (remoteJid: string, id?: number) => {
    if (db.rows.some((row) => row.remoteJid === remoteJid && row.id !== id))
      throw new Error('Unique constraint failed');
  };
  const isOnWhatsapp = {
    findMany: ({ where }) => query(where, () => db.rows.filter((row) => matches(row, where))),
    findFirst: ({ where }) => query(where, () => db.rows.find((row) => matches(row, where)) ?? null),
    create: ({ data }) =>
      query({}, () => {
        assertUnique(data.remoteJid);
        db.rows.push({ id: db.rows.length + 1, updatedAt: new Date(), ...data });
      }),
    update: ({ where, data }) =>
      query(where, () => {
        const row = db.rows.find((candidate) => matches(candidate, where));
        assertUnique(data.remoteJid, row.id);
        Object.assign(row, data);
      }),
    deleteMany: ({ where }) =>
      query(where, () => {
        const kept = db.rows.filter((row) => !matches(row, where));
        const count = db.rows.length - kept.length;
        db.rows = kept;
        return { count };
      }),
  };
  return { prismaRepository: { isOnWhatsapp } };
});
vi.mock('@config/env.config', async (original) => ({
  ...(await original<object>()),
  configService: {
    get: () => ({ SAVE_DATA: { IS_ON_WHATSAPP: true, IS_ON_WHATSAPP_DAYS: 7 }, LEVEL: [], COLOR: false }),
  },
}));

import { getAvailableNumbers } from '@utils/getAvailableNumbers';
import { getOnWhatsappCache, removeOnWhatsappCache, saveOnWhatsappCache } from '@utils/onWhatsappCache';
import { resolveWhatsappJid } from '@utils/resolveWhatsappJid';

const phone = (n: number) => `55119${80000000 + n}@s.whatsapp.net`;
const withoutNinth = (n: number) => `5511${80000000 + n}@s.whatsapp.net`;
const lid = '100000000000001@lid';

beforeEach(() => Object.assign(db, { rows: [], scans: 0, running: 0, peak: 0 }));

it('saves the contacts of a new number without taking every database connection', async () => {
  await saveOnWhatsappCache(Array.from({ length: 200 }, (_, n) => ({ remoteJid: phone(n) })));

  expect(db.rows).toHaveLength(200);
  expect(db.peak).toBeLessThanOrEqual(5);
  expect(db.scans).toBe(0);
});

it('finds a phone in either form without reading the whole table', async () => {
  await saveOnWhatsappCache([{ remoteJid: withoutNinth(1), remoteJidAlt: lid }]);
  db.scans = 0;

  const [cached] = await getOnWhatsappCache([phone(1)]);

  expect(cached.remoteJid).toBe(withoutNinth(1));
  expect(db.scans).toBe(0);
});

it('still finds a phone by the LID kept in its options', async () => {
  await saveOnWhatsappCache([{ remoteJid: phone(1), remoteJidAlt: lid }]);

  expect((await getOnWhatsappCache([lid])).map((cached) => cached.remoteJid)).toEqual([phone(1)]);

  await saveOnWhatsappCache([{ remoteJid: phone(2), remoteJidAlt: lid }]);
  expect(db.rows).toHaveLength(1);
});

it('updates the record of the jid itself when both forms of the number are stored', async () => {
  const row = (id: number, remoteJid: string) => ({
    id,
    remoteJid,
    jidOptions: remoteJid,
    lid: null,
    updatedAt: new Date(),
  });
  db.rows = [row(1, withoutNinth(1)), row(2, phone(1))];

  await saveOnWhatsappCache([{ remoteJid: phone(1), remoteJidAlt: lid }]);

  expect(db.rows[1].jidOptions).toContain(lid);
  expect(db.rows[0].remoteJid).toBe(withoutNinth(1));
});

it('drops only the number asked for, not one that ends with it', async () => {
  await saveOnWhatsappCache([{ remoteJid: '12025550100@s.whatsapp.net' }, { remoteJid: '2025550100@s.whatsapp.net' }]);

  await removeOnWhatsappCache('2025550100@s.whatsapp.net');

  expect(db.rows.map((row) => row.remoteJid)).toEqual(['12025550100@s.whatsapp.net']);
});

it('keeps using a foreign number cached with the domain written twice, and mends it on the next save', async () => {
  const foreign = '12025550100@s.whatsapp.net';
  db.rows = [{ id: 1, remoteJid: foreign, jidOptions: `${foreign}@s.whatsapp.net`, lid: null, updatedAt: new Date() }];

  await saveOnWhatsappCache([{ remoteJid: foreign }]);

  expect(db.rows.map((row) => row.jidOptions)).toEqual([foreign]);
  expect((await getOnWhatsappCache([foreign]))[0].jidOptions).toContain(foreign);
});

it('keeps the phones of a record whose own jid is a LID', async () => {
  db.rows = [{ id: 1, remoteJid: lid, jidOptions: `${lid},${phone(1)}`, lid: 'lid', updatedAt: new Date() }];

  await saveOnWhatsappCache([{ remoteJid: lid, lid: 'lid' }]);

  expect(db.rows[0].jidOptions.split(',').sort()).toEqual([lid, phone(1)].sort());
});

it('keeps the phone of the record when the same contact is saved by its LID', async () => {
  await saveOnWhatsappCache([{ remoteJid: phone(1), remoteJidAlt: lid }]);
  await saveOnWhatsappCache([{ remoteJid: lid, lid: 'lid' }]);

  expect(db.rows.map((row) => row.remoteJid)).toEqual([phone(1)]);
  expect((await getOnWhatsappCache([lid]))[0].remoteJid).toBe(phone(1));
});

it.each(['55800550073', '5540041234'])('finds the number %s, which has no ninth digit to add', async (number) => {
  await saveOnWhatsappCache([{ remoteJid: `${number}@s.whatsapp.net` }]);

  expect((await getOnWhatsappCache([`${number}@s.whatsapp.net`]))[0]?.jidOptions).toContain(`${number}@s.whatsapp.net`);
});

// Different people: (11) 3234-5678 is a landline, (11) 93234-5678 a mobile created after the ninth digit.
const landline = '551132345678@s.whatsapp.net';
const mobile = '5511932345678@s.whatsapp.net';

it.each([
  ['a landline', landline, [landline]],
  ['a mobile that never had eight digits', mobile, [mobile]],
  ['an old mobile with the ninth digit', phone(1), [phone(1), withoutNinth(1)]],
  ['an old mobile without it', withoutNinth(1), [phone(1), withoutNinth(1)]],
])('lists the forms of %s', (_, jid, forms) => {
  expect(getAvailableNumbers(jid).sort()).toEqual([...forms].sort());
});

it('does not send to the landline when only it has WhatsApp, nor to the mobile', () => {
  expect(resolveWhatsappJid(mobile, [{ jid: landline, exists: true }]).exists).toBe(false);
  expect(resolveWhatsappJid(landline, [{ jid: mobile, exists: true }]).exists).toBe(false);
});

it('keeps a landline and the mobile that ends like it apart, even in a record saved as one', async () => {
  const jidOptions = `${landline},${mobile},${lid}`;
  db.rows = [{ id: 1, remoteJid: landline, jidOptions, lid: null, updatedAt: new Date() }];

  expect(await getOnWhatsappCache([mobile])).toEqual([]);
  expect((await getOnWhatsappCache([landline]))[0].jidOptions).toEqual([landline, lid]);

  await saveOnWhatsappCache([{ remoteJid: mobile }, { remoteJid: landline }]);
  expect(db.rows.map((row) => [row.remoteJid, row.jidOptions])).toEqual([
    [landline, `${lid},${landline}`],
    [mobile, mobile],
  ]);
});
