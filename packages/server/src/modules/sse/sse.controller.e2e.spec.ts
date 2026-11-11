import 'reflect-metadata';

import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type ErrorResponse, setupZodLocale } from '@reflex/shared';
import cookieParser from 'cookie-parser';
import { AppModule } from '../../app.module';
import { AppConfigService } from '../../config/app-config.service';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../common/events/outbox-poker';
import { withDomainEvents } from '../../common/events/with-domain-events';
import { PrismaService } from '../../database/prisma.service';
import { createE2eDatabase, type E2eDatabase } from '../../testing/e2e-database';
import { createTestAppConfig } from '../../testing/test-app-config';
import { signLicense, type LicensePayload } from '../license/license.format';
import { AuditWriter } from '../audit/audit.writer';
import { AuthService } from '../auth/auth.service';
import { PermissionsService } from '../permissions/permissions.service';
import { UsersService } from '../users/users.service';
import { testPasswordHash } from '../../testing/test-password';
import { OutboxDispatcher } from './outbox.dispatcher';
import { SSE_HEARTBEAT_INTERVAL_MS } from './sse.constants';
import { SseHub } from './sse.hub';
import { TransientEventsPublisher } from './transient-events.publisher';

setupZodLocale();

const DEV_HWID = {
  cpuSerial: '10000000abcd1234',
  mac: 'dc:a6:32:11:22:33',
  sdCid: '035344534c33324780a1b2c3d400e1f2',
};

const vendor = generateKeyPairSync('ed25519');
const vendorPublicBase64 = (
  vendor.publicKey.export({ type: 'spki', format: 'der' }) as Buffer
).toString('base64');

function issueKey(overrides: Partial<LicensePayload> = {}): string {
  return signLicense(
    { v: 1, id: 'LIC-TEST-SSE-0001', hwid: DEV_HWID, issued: new Date().toISOString(), ...overrides },
    vendor.privateKey,
  );
}

/** Ускоренный heartbeat — тест не должен ждать 25 секунд, чтобы увидеть пинг. */
const TEST_HEARTBEAT_MS = 30;

describe('SseController (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let hub: SseHub;
  let dispatcher: OutboxDispatcher;
  let domainEvents: DomainEventsService;
  let outboxPoker: OutboxPoker;
  let baseUrl: string;
  let database: E2eDatabase;
  let adminId: string;
  const audit = new AuditWriter();
  const openReaders: ReadableStreamDefaultReader[] = [];

  beforeAll(async () => {
    database = await createE2eDatabase('sse');

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AppConfigService)
      .useValue(
        createTestAppConfig({ databaseUrl: database.databaseUrl, licensePublicKey: vendorPublicBase64 }),
      )
      .overrideProvider(SSE_HEARTBEAT_INTERVAL_MS)
      .useValue(TEST_HEARTBEAT_MS)
      .compile();

    app = moduleRef.createNestApplication({ logger: false });
    app.use(cookieParser());
    app.setGlobalPrefix('api');
    await app.init();
    await app.listen(0);

    baseUrl = `${await app.getUrl()}/api`;
    prisma = moduleRef.get(PrismaService);
    hub = moduleRef.get(SseHub);
    dispatcher = moduleRef.get(OutboxDispatcher);
    domainEvents = moduleRef.get(DomainEventsService);
    outboxPoker = moduleRef.get(OUTBOX_POKER);

    const activationResponse = await fetch(`${baseUrl}/activation`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        licenseKey: issueKey(),
        login: 'admin-sse',
        password: 'Passw0rd!',
        passwordConfirm: 'Passw0rd!',
      }),
    });

    if (!activationResponse.ok) {
      const body = (await activationResponse.json()) as ErrorResponse;
      throw new Error(`Активация не удалась: ${activationResponse.status} ${JSON.stringify(body)}`);
    }

    // Суперадмин — все права по умолчанию (PermissionsService), поэтому
    // его сессия видит любые события в тестах reconnect ниже.
    adminId = (await prisma.user.findUniqueOrThrow({ where: { login: 'admin-sse' } })).id;
  });

  afterAll(async () => {
    await app?.close();
    await database?.drop();
  });

  afterEach(async () => {
    // Не закрытый reader держит соединение открытым, а его хендл —
    // процесс bun test от завершения.
    for (const reader of openReaders.splice(0)) {
      await reader.cancel().catch(() => undefined);
    }
    await prisma.session.deleteMany();
    // Тесты reconnect ниже пишут события через AuditWriter — очередь
    // и журнал одного теста не должны быть видны следующему.
    await prisma.eventOutbox.deleteMany();
    await prisma.event.deleteMany({ where: { actorUserId: adminId } });
  });

  function hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  async function createSessionFor(userId: string): Promise<string> {
    const token = randomUUID();
    await prisma.session.create({
      data: {
        userId,
        tokenHash: hashToken(token),
        csrfToken: randomUUID(),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
    return token;
  }

  async function createOperator(): Promise<{ id: string }> {
    return prisma.user.create({
      data: {
        login: `operator-sse-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        passwordHash: await testPasswordHash(),
        displayName: 'Тестовый оператор',
        isActive: true,
      },
    });
  }

  async function openStream(
    sessionCookie: string,
    lastEventId?: string,
  ): Promise<{
    response: Response;
    reader: ReadableStreamDefaultReader;
  }> {
    const headers: Record<string, string> = { cookie: `Authorization=${sessionCookie}` };
    if (lastEventId !== undefined) headers['last-event-id'] = lastEventId;
    const response = await fetch(`${baseUrl}/sse`, { headers });
    const reader = response.body!.getReader() as unknown as ReadableStreamDefaultReader;
    openReaders.push(reader);
    return { response, reader };
  }

  /** Пишет одно событие user.created через AuditWriter/withDomainEvents — тот же путь, что и в бизнес-коде. */
  async function writeUserCreatedEvent(login: string): Promise<void> {
    await withDomainEvents(prisma, domainEvents, outboxPoker, async (tx) => {
      await audit.write(tx, { type: 'user.created', actor: null, params: { login } });
      return { result: undefined };
    });
  }

  /** Читает кадры из потока, пока не наберётся `count` кадров (SSE-комментарии и heartbeat пропускаются — см. ADR-0007). */
  async function readEventFrames(
    reader: ReadableStreamDefaultReader,
    count: number,
    timeoutMs = 2000,
  ): Promise<Array<{ id?: string; event?: string; data?: string }>> {
    return readFramesWhile(reader, (frames) => frames.length < count, timeoutMs, `${count} кадров`);
  }

  /**
   * Кадры до первого кадра типа `event` включительно — когда до него допустимы другие.
   * Один буфер на весь вызов: повторные readEventFrames теряли бы недочитанный хвост
   * куска — начало следующего кадра, пришедшее вместе с предыдущим.
   */
  async function readEventFramesUntil(
    reader: ReadableStreamDefaultReader,
    event: string,
    timeoutMs = 2000,
  ): Promise<Array<{ id?: string; event?: string; data?: string }>> {
    const has = (frames: Array<{ event?: string }>) => frames.some((frame) => frame.event === event);
    const frames = await readFramesWhile(reader, (read) => !has(read), timeoutMs, `кадра ${event}`);
    return frames.slice(0, frames.findIndex((frame) => frame.event === event) + 1);
  }

  type Chunk = { done: boolean; value?: unknown };
  /**
   * Недочитанный `read()` читателя. Окно `readFramesForDuration` кончается раньше,
   * чем приходит следующий кусок, — его `read()` остаётся висеть. Брошенный, он
   * сам съел бы этот кусок, и следующий вызов его бы не увидел (так терялся
   * личный кадр `sse.permissionsChanged`). Поэтому он достаётся следующему вызову.
   */
  const pendingReads = new WeakMap<ReadableStreamDefaultReader, Promise<Chunk>>();

  async function nextChunk(reader: ReadableStreamDefaultReader, timeoutMs?: number): Promise<Chunk | 'timeout'> {
    const pending = pendingReads.get(reader) ?? (reader.read() as Promise<Chunk>);
    pendingReads.set(reader, pending);
    const result =
      timeoutMs === undefined
        ? await pending
        : await Promise.race([pending, new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), timeoutMs))]);
    if (result !== 'timeout') pendingReads.delete(reader);
    return result;
  }

  async function readFramesWhile(
    reader: ReadableStreamDefaultReader,
    needMore: (frames: Array<{ id?: string; event?: string; data?: string }>) => boolean,
    timeoutMs: number,
    awaited: string,
  ): Promise<Array<{ id?: string; event?: string; data?: string }>> {
    const decoder = new TextDecoder();
    let buffer = '';
    const frames: Array<{ id?: string; event?: string; data?: string }> = [];
    const deadline = Date.now() + timeoutMs;

    while (needMore(frames)) {
      if (Date.now() > deadline) {
        throw new Error(`readEventFrames: не дождались ${awaited}, получили ${frames.length}`);
      }
      const chunk = await nextChunk(reader);
      if (chunk === 'timeout' || chunk.done) break;
      buffer += decoder.decode(chunk.value as Uint8Array, { stream: true });

      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const raw = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf('\n\n');

        if (raw.trim() === '' || raw.startsWith(':')) continue;
        const frame: { id?: string; event?: string; data?: string } = {};
        for (const line of raw.split('\n')) {
          if (line.startsWith('id: ')) frame.id = line.slice(4);
          else if (line.startsWith('event: ')) frame.event = line.slice(7);
          else if (line.startsWith('data: ')) frame.data = line.slice(6);
        }
        if (frame.event && frame.event !== 'sse.heartbeat') frames.push(frame);
      }
    }

    return frames;
  }

  /** Собирает все кадры, пришедшие за окно `durationMs` — в отличие от readEventFrames, не останавливается на первом. */
  async function readFramesForDuration(
    reader: ReadableStreamDefaultReader,
    durationMs: number,
  ): Promise<Array<{ id?: string; event?: string; data?: string }>> {
    const decoder = new TextDecoder();
    let buffer = '';
    const frames: Array<{ id?: string; event?: string; data?: string }> = [];
    const deadline = Date.now() + durationMs;

    while (Date.now() < deadline) {
      const chunk = await nextChunk(reader, deadline - Date.now());
      if (chunk === 'timeout' || chunk.done || !chunk.value) break;
      buffer += decoder.decode(chunk.value as Uint8Array, { stream: true });

      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const raw = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf('\n\n');

        if (raw.trim() === '' || raw.startsWith(':')) continue;
        const frame: { id?: string; event?: string; data?: string } = {};
        for (const line of raw.split('\n')) {
          if (line.startsWith('id: ')) frame.id = line.slice(4);
          else if (line.startsWith('event: ')) frame.event = line.slice(7);
          else if (line.startsWith('data: ')) frame.data = line.slice(6);
        }
        if (frame.event && frame.event !== 'sse.heartbeat') frames.push(frame);
      }
    }

    return frames;
  }

  it('без сессии — 401', async () => {
    const response = await fetch(`${baseUrl}/sse`);

    expect(response.status).toBe(401);
    const body = (await response.json()) as ErrorResponse;
    expect(body.code).toBe('auth.sessionExpired');
  });

  it('с сессией — 200, text/event-stream, соединение попадает в реестр', async () => {
    const user = await createOperator();
    const sessionCookie = await createSessionFor(user.id);
    const before = hub.count();

    const { response } = await openStream(sessionCookie);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toStartWith('text/event-stream');
    expect(response.headers.get('x-accel-buffering')).toBe('no');
    expect(hub.count()).toBe(before + 1);
  });

  it('после закрытия клиентом соединение исчезает из реестра', async () => {
    const user = await createOperator();
    const sessionCookie = await createSessionFor(user.id);
    const before = hub.count();

    const { reader } = await openStream(sessionCookie);
    expect(hub.count()).toBe(before + 1);

    await reader.cancel();
    // unregister срабатывает на событие 'close' сокета — не синхронно с cancel().
    await waitUntil(() => hub.count() === before);
    expect(hub.count()).toBe(before);
  });

  it('heartbeat приходит с настроенным интервалом как именованное событие sse.heartbeat', async () => {
    const user = await createOperator();
    const sessionCookie = await createSessionFor(user.id);

    const { reader } = await openStream(sessionCookie);

    const { value, done } = await reader.read();
    expect(done).toBe(false);
    const chunk = new TextDecoder().decode(value);
    // Именованное событие, а не SSE-комментарий (см. ADR-0007) — иначе
    // клиентский watchdog не отличил бы heartbeat от тишины.
    expect(chunk).toContain('event: sse.heartbeat');
    // Без id: — heartbeat не должен сдвигать Last-Event-ID (шаг 40).
    expect(chunk).not.toContain('id: ');
  });

  it('превышение лимита соединений на пользователя даёт sse.tooManyConnections', async () => {
    const user = await createOperator();
    const sessionCookie = await createSessionFor(user.id);

    // Лимит на пользователя — 10; открываем 10 успешных и проверяем 11-е.
    for (let i = 0; i < 10; i += 1) {
      const { response } = await openStream(sessionCookie);
      expect(response.status).toBe(200);
    }

    const response = await fetch(`${baseUrl}/sse`, {
      headers: { cookie: `Authorization=${sessionCookie}` },
    });

    expect(response.status).toBe(429);
    const body = (await response.json()) as ErrorResponse;
    expect(body.code).toBe('sse.tooManyConnections');
  });

  describe('поток закрывается вместе с сессией (шаг 192)', () => {
    /** Конец потока: следующий read() отдаёт done (heartbeat до конца пропускается). */
    async function expectStreamEnds(reader: ReadableStreamDefaultReader, timeoutMs = 2000): Promise<void> {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const timeout = new Promise<{ done: 'timeout' }>((resolve) =>
          setTimeout(() => resolve({ done: 'timeout' }), deadline - Date.now()),
        );
        const result = await Promise.race([reader.read(), timeout]);
        if (result.done === true) return;
        if (result.done === 'timeout') break;
      }
      throw new Error('поток не закрылся');
    }

    it('выход закрывает поток своей сессии, поток другой сессии того же оператора остаётся', async () => {
      const operator = await createOperator();
      const user = await prisma.user.findUniqueOrThrow({ where: { id: operator.id } });
      const leaving = await createSessionFor(operator.id);
      const staying = await createSessionFor(operator.id);
      const leavingStream = await openStream(leaving);
      await openStream(staying);
      await waitUntil(() => hub.connectionsOf(operator.id).length === 2);

      await app.get(AuthService).logout(leaving, user);

      await expectStreamEnds(leavingStream.reader);
      expect(hub.connectionsOf(operator.id)).toHaveLength(1);
    });

    it('отключение оператора закрывает все его потоки', async () => {
      const operator = await createOperator();
      const admin = await prisma.user.findUniqueOrThrow({ where: { id: adminId } });
      const first = await openStream(await createSessionFor(operator.id));
      const second = await openStream(await createSessionFor(operator.id));
      await waitUntil(() => hub.connectionsOf(operator.id).length === 2);

      await app.get(UsersService).update(operator.id, { isActive: false }, admin);

      await expectStreamEnds(first.reader);
      await expectStreamEnds(second.reader);
      expect(hub.connectionsOf(operator.id)).toHaveLength(0);
    });

    it('смена прав — без разрыва: личный кадр, затем поток фильтруется по новым правам', async () => {
      const operator = await createOperator();
      await prisma.userPermission.create({ data: { userId: operator.id, permission: 'users.view' } });
      const admin = await prisma.user.findUniqueOrThrow({ where: { id: adminId } });
      const users = app.get(UsersService);
      const { reader } = await openStream(await createSessionFor(operator.id));
      await waitUntil(() => hub.connectionsOf(operator.id).length === 1);

      await users.update(operator.id, { permissions: [] }, admin);
      const [revoked] = await readEventFrames(reader, 1);
      expect(revoked?.event).toBe('sse.permissionsChanged');

      await writeUserCreatedEvent('hidden-after-revocation');
      expect(await readFramesForDuration(reader, 600)).toEqual([]);

      await users.update(operator.id, { permissions: ['users.view'] }, admin);
      const granted = await readEventFramesUntil(reader, 'sse.permissionsChanged');
      expect(granted.map((frame) => frame.event)).toEqual(['sse.permissionsChanged']);
      await writeUserCreatedEvent('visible-after-grant');
      // Запись аудита о самой выдаче (`user.permissionsChanged`) приходит после
      // личного кадра или не приходит вовсе: диспетчер мог разослать её, пока
      // поток был приостановлен до чтения новых прав (SseHub.suspendUser). Оба
      // исхода верны; другого между личным кадром и `user.created` быть не должно.
      const visible = await readEventFramesUntil(reader, 'user.created');
      expect(visible.slice(0, -1).every((frame) => frame.event === 'user.permissionsChanged')).toBe(true);

      // Всё это время — одно и то же соединение.
      expect(hub.connectionsOf(operator.id)).toHaveLength(1);
    });

    /** Подменяет чтение прав: первое чтение для `userId` перед возвратом выполняет `during` — отзыв посреди подключения. */
    function interruptPermissionsRead(userId: string, during: () => Promise<void>): () => void {
      const service = app.get(PermissionsService);
      const original = service.getEffectivePermissions.bind(service);
      let pending = true;
      service.getEffectivePermissions = async (user) => {
        const permissions = await original(user);
        if (pending && user.id === userId) {
          pending = false;
          await during();
        }
        return permissions;
      };
      return () => {
        service.getEffectivePermissions = original;
      };
    }

    it('права отозвали, пока поток подключался, — он регистрируется уже с новыми правами', async () => {
      const operator = await createOperator();
      await prisma.userPermission.create({ data: { userId: operator.id, permission: 'users.view' } });
      const admin = await prisma.user.findUniqueOrThrow({ where: { id: adminId } });
      const restore = interruptPermissionsRead(operator.id, async () => {
        await app.get(UsersService).update(operator.id, { permissions: [] }, admin);
      });
      try {
        const { response, reader } = await openStream(await createSessionFor(operator.id));
        expect(response.status).toBe(200);

        await writeUserCreatedEvent('after-revocation');

        // Без перечитывания соединение жило бы со старым users.view и получило бы кадр.
        // Личный кадр `sse.permissionsChanged` может прийти, а может нет: его шлёт
        // SseConnectionKeeper на тот же отзыв, параллельно с подключением, и успевает
        // либо до регистрации потока, либо после. Оба исхода верны — вкладка лишь
        // перечитает права; кадров по отозванному праву не должно быть ни в одном.
        const frames = await readFramesForDuration(reader, 600);
        expect(frames.filter((frame) => frame.event !== 'sse.permissionsChanged')).toEqual([]);
      } finally {
        restore();
      }
    });

    it('сессию закрыли, пока поток подключался, — 401, а не открытый поток', async () => {
      const operator = await createOperator();
      const user = await prisma.user.findUniqueOrThrow({ where: { id: operator.id } });
      const token = await createSessionFor(operator.id);
      const restore = interruptPermissionsRead(operator.id, () => app.get(AuthService).logout(token, user));
      try {
        const response = await fetch(`${baseUrl}/sse`, { headers: { cookie: `Authorization=${token}` } });

        expect(response.status).toBe(401);
        expect(((await response.json()) as ErrorResponse).code).toBe('auth.sessionExpired');
        expect(hub.connectionsOf(operator.id)).toHaveLength(0);
      } finally {
        restore();
      }
    });

    it('истёкшая сессия закрывает поток проверкой по таймеру', async () => {
      const operator = await createOperator();
      const token = randomUUID();
      await prisma.session.create({
        data: {
          userId: operator.id,
          tokenHash: hashToken(token),
          csrfToken: randomUUID(),
          // Сессия ещё действует при подключении и истекает вскоре после него.
          expiresAt: new Date(Date.now() + 300),
        },
      });
      const { response, reader } = await openStream(token);
      expect(response.status).toBe(200);

      await expectStreamEnds(reader);
      expect(hub.connectionsOf(operator.id)).toHaveLength(0);
    });
  });

  describe('?lastEventId= для вкладки, принявшей поток (шаг 199)', () => {
    async function openWithQuery(sessionCookie: string, query: string) {
      const response = await fetch(`${baseUrl}/sse?${query}`, { headers: { cookie: `Authorization=${sessionCookie}` } });
      const reader = response.body!.getReader() as unknown as ReadableStreamDefaultReader;
      openReaders.push(reader);
      return reader;
    }

    it('без заголовка id из адреса даёт догон пропущенного', async () => {
      const first = await openStream(await createSessionFor(adminId));
      await writeUserCreatedEvent('before-handover');
      const [seen] = await readEventFrames(first.reader, 1);
      await first.reader.cancel();
      await writeUserCreatedEvent('during-handover');

      const reader = await openWithQuery(await createSessionFor(adminId), `lastEventId=${seen!.id!}`);
      const [replayed] = await readEventFrames(reader, 1);

      expect(replayed?.event).toBe('user.created');
      expect(BigInt(replayed!.id!)).toBeGreaterThan(BigInt(seen!.id!));
      expect((JSON.parse(replayed!.data!) as { replayed?: boolean }).replayed).toBe(true);
    });

    it('мусор в адресе и повтор параметра — sse.resyncRequired', async () => {
      for (const query of ['lastEventId=abc', 'lastEventId=1&lastEventId=2']) {
        const reader = await openWithQuery(await createSessionFor(adminId), query);
        const [frame] = await readEventFrames(reader, 1);
        expect(frame?.event, query).toBe('sse.resyncRequired');
      }
    });
  });

  describe('данные кадра для уведомлений (шаг 194)', () => {
    it('кадр от оператора несёт ids, оператора и строку журнала — без адреса и user-agent', async () => {
      const admin = await prisma.user.findUniqueOrThrow({ where: { id: adminId } });
      const { reader } = await openStream(await createSessionFor(adminId));

      await withDomainEvents(prisma, domainEvents, outboxPoker, async (tx) => {
        await audit.write(tx, {
          type: 'user.created',
          actor: admin,
          context: { ipAddress: '10.0.0.7', userAgent: 'secret-agent/1.0' },
          target: { user: { id: admin.id, login: admin.login } },
          params: { login: 'frame-data' },
        });
        return { result: undefined };
      });

      const [frame] = await readEventFrames(reader, 1);
      const data = JSON.parse(frame!.data!) as Record<string, unknown>;
      expect(data).toEqual({
        ids: { userId: admin.id },
        actor: { id: admin.id, name: admin.displayName },
        summary: 'Создан пользователь frame-data',
      });
      expect(frame!.data).not.toContain('10.0.0.7');
      expect(frame!.data).not.toContain('secret-agent');
    });

    it('системное событие — без оператора', async () => {
      const { reader } = await openStream(await createSessionFor(adminId));

      await writeUserCreatedEvent('system-frame');

      const [frame] = await readEventFrames(reader, 1);
      const data = JSON.parse(frame!.data!) as Record<string, unknown>;
      expect(data.actor).toBeUndefined();
      expect(data.summary).toBe('Создан пользователь system-frame');
    });

    it('кадр догона помечен replayed, живой — нет', async () => {
      const first = await openStream(await createSessionFor(adminId));
      await writeUserCreatedEvent('live-frame');
      const [live] = await readEventFrames(first.reader, 1);
      expect((JSON.parse(live!.data!) as Record<string, unknown>).replayed).toBeUndefined();
      await first.reader.cancel();

      await writeUserCreatedEvent('missed-frame');
      const resumed = await openStream(await createSessionFor(adminId), live!.id!);
      const [replayed] = await readEventFrames(resumed.reader, 1);

      expect((JSON.parse(replayed!.data!) as Record<string, unknown>).replayed).toBe(true);
    });

    it('перевод строки в summary не разрывает кадр', async () => {
      const { reader } = await openStream(await createSessionFor(adminId));

      await writeUserCreatedEvent('line\n\nevent: injected\ndata: {}');

      const frames = await readFramesForDuration(reader, 600);
      expect(frames.map((frame) => frame.event)).toEqual(['user.created']);
      expect((JSON.parse(frames[0]!.data!) as { summary: string }).summary).toContain('line\n\nevent: injected');
    });
  });

  describe('транзитные кадры (шаг 95)', () => {
    it('доходят до потока без id:, фильтруются по правам и не пишутся ни в outbox, ни в журнал', async () => {
      const publisher = app.get(TransientEventsPublisher);
      const operator = await createOperator();
      const admin = await openStream(await createSessionFor(adminId));
      const withoutRights = await openStream(await createSessionFor(operator.id));
      const outboxBefore = await prisma.eventOutbox.count();
      const eventsBefore = await prisma.event.count();

      const deviceId = randomUUID();
      publisher.publish({ type: 'device.statusChanged', deviceId });

      const [frame] = await readEventFrames(admin.reader, 1);
      expect(frame).toEqual({ event: 'device.statusChanged', data: JSON.stringify({ ids: { deviceId } }) });
      await expect(readEventFrames(withoutRights.reader, 1, 300)).rejects.toThrow();

      expect(await prisma.eventOutbox.count()).toBe(outboxBefore);
      expect(await prisma.event.count()).toBe(eventsBefore);
    });

    it('транзитный кадр между событиями журнала не ломает Last-Event-ID', async () => {
      const publisher = app.get(TransientEventsPublisher);
      const { reader } = await openStream(await createSessionFor(adminId));

      await writeUserCreatedEvent('before-transient');
      const [first] = await readEventFrames(reader, 1);
      publisher.publish({ type: 'device.statusChanged', deviceId: randomUUID() });
      await readEventFrames(reader, 1);
      await reader.cancel();

      await writeUserCreatedEvent('after-transient');
      const resumed = await openStream(await createSessionFor(adminId), first!.id!);
      const [replayed] = await readEventFrames(resumed.reader, 1);

      expect(replayed?.event).toBe('user.created');
      expect(BigInt(replayed!.id!)).toBeGreaterThan(BigInt(first!.id!));
    });
  });

  describe('Last-Event-ID и reconnect (шаг 40)', () => {
    it('подключение без заголовка работает как раньше (регрессия шага 39)', async () => {
      const sessionCookie = await createSessionFor(adminId);
      const { reader } = await openStream(sessionCookie);

      await writeUserCreatedEvent('regression');

      const [frame] = await readEventFrames(reader, 1);
      expect(frame?.event).toBe('user.created');
    });

    it('клиент, переподключившийся с Last-Event-ID, получает пропущенные события по порядку', async () => {
      const sessionCookie = await createSessionFor(adminId);

      // "Первое" подключение видит первое событие и узнаёт его id — как
      // если бы клиент был на связи, а затем отключился (обрыв Wi-Fi).
      const first = await openStream(sessionCookie);
      await writeUserCreatedEvent('one');
      const [firstFrame] = await readEventFrames(first.reader, 1);
      await first.reader.cancel();

      // Пока клиент отсутствовал, произошло ещё одно событие.
      await writeUserCreatedEvent('two');

      const reconnected = await openStream(sessionCookie, firstFrame!.id!);
      const [replayFrame] = await readEventFrames(reconnected.reader, 1);

      expect(replayFrame?.event).toBe('user.created');
      expect(BigInt(replayFrame!.id!)).toBeGreaterThan(BigInt(firstFrame!.id!));
    });

    it('оператор без прав не получает в догоне то, чего не увидел бы в потоке', async () => {
      const operator = await createOperator();
      const operatorCookie = await createSessionFor(operator.id);
      const adminCookie = await createSessionFor(adminId);

      // lastEventId берём от соединения с правами — оператору он всё
      // равно не мог достаться сам по себе (у него нет users.view), но
      // важно проверить сам факт: тот же id, догон для оператора пуст.
      const probe = await openStream(adminCookie);
      await writeUserCreatedEvent('before');
      const [probeFrame] = await readEventFrames(probe.reader, 1);
      await probe.reader.cancel();

      await writeUserCreatedEvent('after');

      const { reader } = await openStream(operatorCookie, probeFrame!.id!);
      // Ничего видимого оператору не приходит — проверяем отсутствием
      // кадра за разумное время, а не ожиданием конкретного count.
      await expect(readEventFrames(reader, 1, 300)).rejects.toThrow();
    });

    it('неизвестный Last-Event-ID даёт sse.resyncRequired, а не ошибку', async () => {
      const sessionCookie = await createSessionFor(adminId);

      const { reader } = await openStream(sessionCookie, '999999999999');

      const [frame] = await readEventFrames(reader, 1);
      expect(frame?.event).toBe('sse.resyncRequired');
    });

    it('подделанный (нечисловой) Last-Event-ID даёт sse.resyncRequired, а не 500', async () => {
      const sessionCookie = await createSessionFor(adminId);

      const { reader } = await openStream(sessionCookie, 'not-a-number');

      const [frame] = await readEventFrames(reader, 1);
      expect(frame?.event).toBe('sse.resyncRequired');
    });

    it('при превышении лимита догона приходит sse.resyncRequired, а не сотни событий', async () => {
      const sessionCookie = await createSessionFor(adminId);
      const probe = await openStream(sessionCookie);
      await writeUserCreatedEvent('baseline');
      const [baseline] = await readEventFrames(probe.reader, 1);
      await probe.reader.cancel();

      for (let i = 0; i < 501; i += 1) {
        await writeUserCreatedEvent(`bulk-${i}`);
      }

      const { reader } = await openStream(sessionCookie, baseline!.id!);
      const [frame] = await readEventFrames(reader, 1);
      expect(frame?.event).toBe('sse.resyncRequired');
    }, 30_000);

    it('нет дублей на стыке догона и потока: событие, записанное во время подписки, приходит ровно один раз', async () => {
      const sessionCookie = await createSessionFor(adminId);
      const probe = await openStream(sessionCookie);
      await writeUserCreatedEvent('baseline');
      const [baseline] = await readEventFrames(probe.reader, 1);
      await probe.reader.cancel();

      // Событие "во время подписки": записываем его сразу после открытия
      // потока, не дожидаясь ничего — гонка между replay() и broadcast()
      // именно тут, а не после установившегося соединения.
      const reconnected = await openStream(sessionCookie, baseline!.id!);
      await writeUserCreatedEvent('during-subscribe');

      // Не останавливаемся на первом кадре: если бы был дубль, он пришёл
      // бы вторым в течение этого же окна.
      const frames = await readFramesForDuration(reconnected.reader, 1000);

      expect(frames).toHaveLength(1);
      const ids = frames.map((f) => f.id);
      expect(new Set(ids).size).toBe(ids.length);
    });

    it('событие, уже попавшее в сам ответ replay(), не приходит повторно через live-поток диспетчера', async () => {
      // Отличие от предыдущего теста: здесь событие уже лежит в БД
      // ДО открытия потока (значит именно replay() его найдёт и отдаст),
      // а не создаётся во время уже открытого соединения. Ловит баг,
      // при котором minBroadcastId соединения оставался равным исходному
      // Last-Event-ID клиента, а не максимальному id из самого replay() —
      // тогда broadcast() диспетчера присылал бы это же событие второй раз,
      // как только доходил до него на своём следующем poll-тике.
      const sessionCookie = await createSessionFor(adminId);
      const probe = await openStream(sessionCookie);
      await writeUserCreatedEvent('baseline');
      const [baseline] = await readEventFrames(probe.reader, 1);
      await probe.reader.cancel();

      // Записываем событие и ждём, пока диспетчер её точно подберёт (poll
      // раз в 500 мс) — реальный сценарий: пропущенное успело попасть
      // в обычную рассылку раньше, чем клиент переподключился с догоном.
      await writeUserCreatedEvent('missed-before-reconnect');
      await new Promise((resolve) => setTimeout(resolve, 700));

      const { reader } = await openStream(sessionCookie, baseline!.id!);
      const frames = await readFramesForDuration(reader, 1500);

      expect(frames).toHaveLength(1);
      expect(frames[0]?.event).toBe('user.created');
    });
  });
});

async function waitUntil(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('waitUntil: условие не выполнилось за отведённое время');
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
