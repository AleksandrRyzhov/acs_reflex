#!/usr/bin/env bun
/**
 * Сброс пароля оператора на самом устройстве (аудит 2026-10): раньше
 * забытый пароль главного администратора восстанавливался только руками
 * в psql. Нужен доступ к консоли устройства (SSH) — это и есть право.
 *
 *   cd /opt/reflex && sudo -u reflex bun packages/server/src/modules/users/cli/reset-password.ts --login admin
 *   ... --login admin --password 'своя фраза из нескольких слов'
 *
 * Без `--password` пароль создаётся случайный (16 символов) и печатается
 * один раз. Все сессии оператора закрываются, в журнал — «Изменён пароль
 * пользователя …» без оператора: действие с консоли, а не из интерфейса.
 */
import { randomInt } from 'node:crypto';
import { SerialPrismaPg } from '../../../database/serial-prisma-pg';
import { passwordSchema } from '@reflex/shared';
import { PrismaClient } from '../../../../generated/prisma/client';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import type { PrismaService } from '../../../database/prisma.service';
import { AuditWriter } from '../../audit/audit.writer';
import { PasswordService } from '../../auth/password.service';

/** Без похожих символов (0/O, 1/l/I): пароль диктуют по телефону и переписывают с экрана. */
const ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
const GENERATED_LENGTH = 16;

export function generatePassword(): string {
  let password = '';
  for (let i = 0; i < GENERATED_LENGTH; i++) password += ALPHABET[randomInt(ALPHABET.length)];
  return password;
}

export type ResetPasswordResult =
  | { readonly kind: 'done'; readonly password: string; readonly sessionsClosed: number }
  | { readonly kind: 'notFound' }
  | { readonly kind: 'weakPassword'; readonly message: string };

/**
 * Ставит оператору новый пароль и закрывает его сессии — одной транзакцией
 * с записью в журнал (через withDomainEvents, как в сервисах: сервер
 * разошлёт её по SSE своим опросом outbox).
 */
export async function resetPassword(
  prisma: PrismaClient,
  input: { readonly login: string; readonly password?: string },
): Promise<ResetPasswordResult> {
  const password = input.password ?? generatePassword();
  const checked = passwordSchema.safeParse(password);
  if (!checked.success) return { kind: 'weakPassword', message: checked.error.issues[0]?.message ?? '' };

  const user = await prisma.user.findUnique({ where: { login: input.login }, select: { id: true, login: true } });
  if (!user) return { kind: 'notFound' };

  // Хэш — до транзакции (сотни миллисекунд процессора Pi), как в UsersService.
  const passwordHash = await new PasswordService().hash(password);
  const audit = new AuditWriter();
  // Отдельный процесс: доменных событий и диспетчера SSE здесь нет — запись outbox
  // подберёт опрос работающего сервера.
  const sessionsClosed = await withDomainEvents(
    prisma as unknown as PrismaService,
    new DomainEventsService(),
    { poke: () => undefined },
    async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      const closed = await tx.session.deleteMany({ where: { userId: user.id } });
      await audit.write(tx, {
        type: 'user.passwordChanged',
        actor: null,
        target: { user: { id: user.id, login: user.login } },
        params: { login: user.login },
      });
      return { result: closed.count };
    },
  );
  return { kind: 'done', password, sessionsClosed };
}

async function main(): Promise<void> {
  const login = argument('--login');
  if (!login) fail('Укажите оператора: --login admin');
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) fail('DATABASE_URL не задан — запускайте из каталога приложения (/opt/reflex), где лежит .env');

  const prisma = new PrismaClient({ adapter: new SerialPrismaPg({ connectionString }) });
  try {
    const result = await resetPassword(prisma, { login, password: argument('--password') });
    if (result.kind === 'notFound') fail(`Оператора с логином «${login}» нет`);
    if (result.kind === 'weakPassword') fail(`Пароль не подходит: ${result.message}`);
    process.stdout.write(
      `Пароль оператора ${login} изменён. Закрыто сессий: ${result.sessionsClosed}.\n` +
        `Новый пароль: ${result.password}\n` +
        'Работающий сервер забудет старые сессии в течение 5 минут; сразу — после sudo systemctl restart reflex-server.\n',
    );
  } finally {
    await prisma.$disconnect();
  }
}

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

if (import.meta.main) void main();
