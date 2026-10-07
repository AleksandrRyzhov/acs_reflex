import { PasswordService } from '../modules/auth/password.service';

let cachedHash: Promise<string> | undefined;

/**
 * Хэш пароля `Passw0rd!` для тестовых операторов. argon2id заметно дольше
 * остальной подготовки пользователя, а пароль у всех один — считаем хэш
 * один раз на файл (воркер), а не на каждого оператора.
 */
export function testPasswordHash(): Promise<string> {
  cachedHash ??= new PasswordService().hash('Passw0rd!');
  return cachedHash;
}
