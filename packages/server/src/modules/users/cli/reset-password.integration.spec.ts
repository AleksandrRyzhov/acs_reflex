import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient } from '../../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { generatePassword, resetPassword } from './reset-password';

/**
 * Integration: сброс пароля с консоли устройства (аудит 2026-10) на
 * настоящей БД — пароль, сессии и запись в журнале одной транзакцией.
 */
describe('reset-password (CLI)', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  let adminId: string;

  beforeAll(async () => {
    database = await createIsolatedPrisma('reset-password-cli');
    prisma = database.prisma;
    const admin = await prisma.user.create({
      data: { login: 'admin', passwordHash: await Bun.password.hash('old-password-1'), displayName: 'Администратор', isSuperadmin: true },
    });
    adminId = admin.id;
  });

  afterAll(async () => {
    await database?.close();
  });

  async function openSession(token: string): Promise<void> {
    await prisma.session.create({
      data: { userId: adminId, tokenHash: token, csrfToken: `csrf-${token}`, expiresAt: new Date(Date.now() + 86_400_000) },
    });
  }

  it('новый пароль подходит ко входу, старый — нет; сессии закрыты; в журнале — без оператора и без пароля', async () => {
    await openSession('a');
    await openSession('b');

    const result = await resetPassword(prisma, { login: 'admin' });
    expect(result.kind).toBe('done');
    if (result.kind !== 'done') return;
    expect(result.sessionsClosed).toBe(2);

    const user = await prisma.user.findUniqueOrThrow({ where: { id: adminId } });
    expect(await Bun.password.verify(result.password, user.passwordHash)).toBe(true);
    expect(await Bun.password.verify('old-password-1', user.passwordHash)).toBe(false);
    expect(await prisma.session.count({ where: { userId: adminId } })).toBe(0);

    const [entry] = await prisma.event.findMany({ where: { type: 'user.passwordChanged' } });
    expect(entry).toMatchObject({ actorUserId: null, userId: adminId });
    expect(JSON.stringify(entry, (_key, value: unknown) => (typeof value === 'bigint' ? String(value) : value))).not.toContain(result.password);
    expect(await prisma.eventOutbox.count()).toBe(1);
  });

  it('свой пароль — по тем же правилам, что в интерфейсе: слишком простой отклоняется', async () => {
    const weak = await resetPassword(prisma, { login: 'admin', password: 'admin123' });
    expect(weak.kind).toBe('weakPassword');

    const own = await resetPassword(prisma, { login: 'admin', password: 'длинная фраза из слов' });
    expect(own).toMatchObject({ kind: 'done', password: 'длинная фраза из слов' });
  });

  it('неизвестный логин — notFound, ничего не меняется', async () => {
    const before = await prisma.event.count();
    expect(await resetPassword(prisma, { login: 'nobody' })).toEqual({ kind: 'notFound' });
    expect(await prisma.event.count()).toBe(before);
  });

  it('сгенерированный пароль: 16 символов без похожих (0/O, 1/l/I)', () => {
    const password = generatePassword();
    expect(password).toHaveLength(16);
    expect(password).not.toMatch(/[0O1lI]/);
  });
});
