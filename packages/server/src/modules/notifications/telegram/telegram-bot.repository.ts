import { Injectable } from '@nestjs/common';
import type { TelegramBot } from '../../../../generated/prisma/client';
import type { EncryptedSecret } from '../../../common/crypto/master-key-cipher';
import type { PrismaLike } from '../../../database/transaction.types';

/** У строки настроек `id = 1` (CHECK). */
const BOT_ROW_ID = 1;

export interface SaveTelegramBotRow {
  enabled: boolean;
  updatedByUserId: string;
  /** Не задан — токен и бот прежние. */
  token?: { secret: EncryptedSecret; botId: bigint; botUsername: string };
  /** Не задан — прокси прежний; `null` — убрать. */
  proxy?: EncryptedSecret | null;
}

@Injectable()
export class TelegramBotRepository {
  find(db: PrismaLike): Promise<TelegramBot | null> {
    return db.telegramBot.findUnique({ where: { id: BOT_ROW_ID } });
  }

  async save(db: PrismaLike, row: SaveTelegramBotRow): Promise<TelegramBot> {
    const data = {
      enabled: row.enabled,
      updatedByUserId: row.updatedByUserId,
      ...(row.token
        ? {
            tokenNonce: new Uint8Array(row.token.secret.nonce),
            tokenCipher: new Uint8Array(row.token.secret.ciphertext),
            tokenTag: new Uint8Array(row.token.secret.tag),
            tokenKeyId: row.token.secret.keyId,
            botId: row.token.botId,
            botUsername: row.token.botUsername,
          }
        : {}),
      ...(row.proxy === undefined
        ? {}
        : {
            proxyNonce: row.proxy ? new Uint8Array(row.proxy.nonce) : null,
            proxyCipher: row.proxy ? new Uint8Array(row.proxy.ciphertext) : null,
            proxyTag: row.proxy ? new Uint8Array(row.proxy.tag) : null,
            proxyKeyId: row.proxy?.keyId ?? null,
          }),
    };
    // Не upsert: Prisma делает его через INSERT … ON CONFLICT, а Postgres проверяет
    // CHECK вставляемой строки до конфликта — «включён без токена» падал бы на
    // строке, где токен уже есть.
    const existing = await db.telegramBot.findUnique({ where: { id: BOT_ROW_ID }, select: { id: true } });
    if (existing) return db.telegramBot.update({ where: { id: BOT_ROW_ID }, data });
    return db.telegramBot.create({ data: { id: BOT_ROW_ID, ...data } });
  }

  /** Бота переименовали в @BotFather — это замечает проверка. Не действие оператора — без аудита. */
  async updateUsername(db: PrismaLike, botUsername: string): Promise<void> {
    await db.telegramBot.update({ where: { id: BOT_ROW_ID }, data: { botUsername } });
  }
}

/** Четыре колонки шифра токена или прокси одним секретом; `null` — не задан. */
export function storedSecret(row: TelegramBot, column: 'token' | 'proxy'): EncryptedSecret | null {
  const nonce = column === 'token' ? row.tokenNonce : row.proxyNonce;
  const ciphertext = column === 'token' ? row.tokenCipher : row.proxyCipher;
  const tag = column === 'token' ? row.tokenTag : row.proxyTag;
  const keyId = column === 'token' ? row.tokenKeyId : row.proxyKeyId;
  if (!nonce || !ciphertext || !tag || !keyId) return null;
  return { nonce, ciphertext, tag, keyId };
}
