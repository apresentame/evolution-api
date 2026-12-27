import { prismaRepository } from '@api/server.module';
import { configService, Database } from '@config/env.config';
import { Logger } from '@config/logger.config';
import { Prisma } from '@prisma/client';
import dayjs from 'dayjs';

import { getAvailableNumbers } from './getAvailableNumbers';

const logger = new Logger('OnWhatsappCache');

interface ISaveOnWhatsappCacheParams {
  remoteJid: string;
  remoteJidAlt?: string;
  lid?: 'lid' | undefined;
}

function normalizeJid(jid: string | null | undefined): string | null {
  if (!jid) return null;
  return jid.startsWith('+') ? jid.slice(1) : jid;
}

// Per call. A new number brings thousands of contacts at once and must not take the whole default pool of 10.
const SAVE_CONCURRENCY = 5;

// jidOptions has no index, so searching it reads the whole table. A phone or group is found by remoteJid, which is
// unique, because its options are only the forms of getAvailableNumbers. A LID can only be found in the options.
function whereJids(jids: string[]): Prisma.IsOnWhatsappWhereInput {
  const lids = jids.filter((jid) => jid.endsWith('@lid'));
  return { OR: [{ remoteJid: { in: jids } }, ...lids.map((lid) => ({ jidOptions: { contains: lid } }))] };
}

// Only the forms of the jid itself and its LIDs: older records also list a landline and the mobile that ends like it.
// A record whose own jid is a LID keeps its phones, which are written nowhere else.
function optionsOf(remoteJid: string, jidOptions: string): string[] {
  const kept = jidOptions.split(',').filter((jid) => jid && (jid.endsWith('@lid') || remoteJid.endsWith('@lid')));
  return [...new Set([...getAvailableNumbers(remoteJid), ...kept])];
}

export async function saveOnWhatsappCache(data: ISaveOnWhatsappCacheParams[]) {
  if (!configService.get<Database>('DATABASE').SAVE_DATA.IS_ON_WHATSAPP) {
    return;
  }

  const saveItem = async (item: ISaveOnWhatsappCacheParams) => {
    try {
      const remoteJid = normalizeJid(item.remoteJid);
      if (!remoteJid) {
        logger.warn('[saveOnWhatsappCache] Item skipped, missing remoteJid.');
        return;
      }

      const altJidNormalized = normalizeJid(item.remoteJidAlt);
      const lidAltJid = altJidNormalized && altJidNormalized.includes('@lid') ? altJidNormalized : null;

      const baseJids = [remoteJid]; // Garante que o remoteJid esteja na lista inicial
      if (lidAltJid) {
        baseJids.push(lidAltJid);
      }

      const expandedJids = baseJids.flatMap((jid) => getAvailableNumbers(jid));

      // The record of this very jid first: updating another one to it would break the unique remoteJid.
      const sameNumber = await prismaRepository.isOnWhatsapp.findMany({ where: { remoteJid: { in: expandedJids } } });
      const lids = expandedJids.filter((jid) => jid.endsWith('@lid'));
      const existingRecord =
        sameNumber.find((record) => record.remoteJid === remoteJid) ??
        sameNumber[0] ??
        (lids.length > 0 ? await prismaRepository.isOnWhatsapp.findFirst({ where: whereJids(lids) }) : null);

      logger.verbose(
        `[saveOnWhatsappCache] Register exists for [${expandedJids.join(',')}]? => ${existingRecord ? existingRecord.remoteJid : 'Not found'}`,
      );

      // 2. Prepara o payload final
      // Saving by LID must not take the phone out of the record, which is what the LID resolves to.
      const recordJid = remoteJid.endsWith('@lid') && existingRecord ? existingRecord.remoteJid : remoteJid;
      // Ordena os JIDs para garantir consistência na string final
      const newJidOptionsString = optionsOf(recordJid, [...lids, existingRecord?.jidOptions ?? ''].join(','))
        .sort()
        .join(',');
      const newLid = item.lid === 'lid' || item.remoteJid?.includes('@lid') ? 'lid' : null;

      const dataPayload = {
        remoteJid: recordJid,
        jidOptions: newJidOptionsString,
        lid: newLid,
      };

      // 3. Decide entre Criar ou Atualizar
      if (existingRecord) {
        // Compara a string de JIDs ordenada existente com a nova
        const existingJidOptionsString = existingRecord.jidOptions
          ? existingRecord.jidOptions.split(',').sort().join(',')
          : '';

        const isDataSame =
          existingRecord.remoteJid === dataPayload.remoteJid &&
          existingJidOptionsString === dataPayload.jidOptions &&
          existingRecord.lid === dataPayload.lid;

        if (isDataSame) {
          logger.verbose(`[saveOnWhatsappCache] Data for ${remoteJid} is already up-to-date. Skipping update.`);
          return; // Pula para o próximo item
        }

        // Os dados são diferentes, então atualiza
        logger.verbose(
          `[saveOnWhatsappCache] Register exists, updating: remoteJid=${remoteJid}, jidOptions=${dataPayload.jidOptions}, lid=${dataPayload.lid}`,
        );
        await prismaRepository.isOnWhatsapp.update({
          where: { id: existingRecord.id },
          data: dataPayload,
        });
      } else {
        // Cria nova entrada
        logger.verbose(
          `[saveOnWhatsappCache] Register does not exist, creating: remoteJid=${remoteJid}, jidOptions=${dataPayload.jidOptions}, lid=${dataPayload.lid}`,
        );
        try {
          await prismaRepository.isOnWhatsapp.create({
            data: dataPayload,
          });
        } catch (error: any) {
          // remoteJid is the only unique column besides the id, and Prisma 7 no longer sends meta.target.
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
            logger.verbose(
              `[saveOnWhatsappCache] Race condition detected for ${remoteJid}, updating existing record instead.`,
            );
            await prismaRepository.isOnWhatsapp.update({
              where: { remoteJid: remoteJid },
              data: dataPayload,
            });
          } else {
            throw error;
          }
        }
      }
    } catch (e) {
      // Loga o erro mas não para a gravação dos outros itens
      logger.error(`[saveOnWhatsappCache] Error processing item for ${item.remoteJid}: `);
      logger.error(e);
    }
  };

  for (let i = 0; i < data.length; i += SAVE_CONCURRENCY) {
    await Promise.all(data.slice(i, i + SAVE_CONCURRENCY).map(saveItem));
  }
}

export async function getOnWhatsappCache(remoteJids: string[]) {
  let results: {
    remoteJid: string;
    number: string;
    jidOptions: string[];
    lid?: string;
  }[] = [];

  if (configService.get<Database>('DATABASE').SAVE_DATA.IS_ON_WHATSAPP) {
    const remoteJidsWithoutPlus = remoteJids.map((remoteJid) => getAvailableNumbers(remoteJid)).flat();

    const onWhatsappCache = await prismaRepository.isOnWhatsapp.findMany({
      where: {
        ...whereJids(remoteJidsWithoutPlus),
        updatedAt: {
          gte: dayjs().subtract(configService.get<Database>('DATABASE').SAVE_DATA.IS_ON_WHATSAPP_DAYS, 'days').toDate(),
        },
      },
    });

    results = onWhatsappCache.map((item) => ({
      remoteJid: item.remoteJid,
      number: item.remoteJid.split('@')[0],
      jidOptions: optionsOf(item.remoteJid, item.jidOptions),
      lid: item.lid,
    }));
  }

  return results;
}

/**
 * Drops the cached record of a number.
 *
 * A cached entry asserts that a jid exists and is the one to send to. When the send itself fails,
 * that assertion is the prime suspect: without removing it the same wrong jid would be replayed on
 * every retry until IS_ON_WHATSAPP_DAYS expires. Dropping it costs one usync query on the next
 * attempt, and the answer is written back to the cache right after.
 */
export async function removeOnWhatsappCache(remoteJid: string) {
  if (!configService.get<Database>('DATABASE').SAVE_DATA.IS_ON_WHATSAPP) {
    return;
  }

  try {
    const jid = normalizeJid(remoteJid);
    if (!jid) {
      return;
    }

    const removed = await prismaRepository.isOnWhatsapp.deleteMany({ where: whereJids(getAvailableNumbers(jid)) });

    if (removed.count > 0) {
      logger.verbose(`[removeOnWhatsappCache] Dropped ${removed.count} stale record(s) for ${jid}`);
    }
  } catch (e) {
    logger.error(`[removeOnWhatsappCache] Error removing ${remoteJid}: `);
    logger.error(e);
  }
}
