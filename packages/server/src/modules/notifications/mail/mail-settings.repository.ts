import { Injectable } from '@nestjs/common';
import type { MailSecurity } from '@reflex/shared';
import type { MailSettings } from '../../../../generated/prisma/client';
import type { EncryptedSecret } from '../../../common/crypto/master-key-cipher';
import type { PrismaLike } from '../../../database/transaction.types';

/** У строки настроек `id = 1` (CHECK). */
const MAIL_ROW_ID = 1;

export interface SaveMailSettingsRow {
  enabled: boolean;
  host: string;
  port: number;
  security: MailSecurity;
  allowSelfSigned: boolean;
  username: string | null;
  /** Не задан — пароль прежний; `null` — убрать (вход без пароля). */
  password?: EncryptedSecret | null;
  fromAddress: string;
  fromName: string;
  maxPerHour: number;
  updatedByUserId: string;
}

@Injectable()
export class MailSettingsRepository {
  find(db: PrismaLike): Promise<MailSettings | null> {
    return db.mailSettings.findUnique({ where: { id: MAIL_ROW_ID } });
  }

  async save(db: PrismaLike, row: SaveMailSettingsRow): Promise<MailSettings> {
    const { password, ...fields } = row;
    const data = {
      ...fields,
      ...(password === undefined
        ? {}
        : {
            passwordNonce: password ? new Uint8Array(password.nonce) : null,
            passwordCipher: password ? new Uint8Array(password.ciphertext) : null,
            passwordTag: password ? new Uint8Array(password.tag) : null,
            passwordKeyId: password?.keyId ?? null,
          }),
    };
    // Не upsert — как у telegram_bot: Postgres проверяет CHECK вставляемой строки до конфликта.
    const existing = await db.mailSettings.findUnique({ where: { id: MAIL_ROW_ID }, select: { id: true } });
    if (existing) return db.mailSettings.update({ where: { id: MAIL_ROW_ID }, data });
    return db.mailSettings.create({ data: { id: MAIL_ROW_ID, ...data } });
  }
}

/** Четыре колонки шифра пароля одним секретом; `null` — пароля нет. */
export function storedMailPassword(row: MailSettings): EncryptedSecret | null {
  const { passwordNonce: nonce, passwordCipher: ciphertext, passwordTag: tag, passwordKeyId: keyId } = row;
  if (!nonce || !ciphertext || !tag || !keyId) return null;
  return { nonce, ciphertext, tag, keyId };
}
