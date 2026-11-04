import { createSocket } from 'node:dgram';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { Logger } from '@nestjs/common';
import { UI_MESSAGES } from '@reflex/shared';
import type { AuditCommittedEntry } from '../../../common/events/audit-committed';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import type { AppConfigService } from '../../../config/app-config.service';
import type { PrismaService } from '../../../database/prisma.service';
import { createE2eApp } from '../../../testing/e2e-app';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { startFakeSipTerminal, type FakeSipTerminal } from '../../../testing/fake-sip-terminal';
import { TEST_PIN_MASTER_KEY } from '../../../testing/test-app-config';
import { SipAccountsRepository, SipPasswordCipher } from './sip-accounts.repository';
import { ManualSipClock } from './sip-clock';
import { SipDiagnostics } from './sip-diagnostics';
import { SIP_NONCE_TTL_MS } from './sip-digest';
import { buildSipRequest } from './sip-message';
import { SipStation, type SipIncomingCall } from './sip-station';

const PASSWORD = 'Abcdefghij123456';
const USERNAME = 'panel1001';

async function until(ready: () => boolean, timeoutMs = 1000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!ready()) {
    if (Date.now() > deadline) throw new Error('condition not met');
    await Bun.sleep(10);
  }
}

function deviceAudit(deviceId: string): AuditCommittedEntry {
  return {
    type: 'device.connectionChanged',
    personaId: null,
    accessGroupId: null,
    deviceId,
    scheduleId: null,
    eventKey: { occurredAt: new Date(), id: 1n },
  };
}

describe('SIP-станция', () => {
  let db: IsolatedPrisma;
  let station: SipStation;
  let diagnostics: SipDiagnostics;
  let clock: ManualSipClock;
  let events: DomainEventsService;
  let deviceId: string;
  let sipLogs: string[] = [];
  let logSpy: { mockRestore: () => void } | null = null;

  beforeAll(async () => {
    db = await createIsolatedPrisma('sip-station');
    const device = await db.prisma.device.create({
      data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Дверь', host: '127.0.0.1', enabled: true, adoptionState: 'adopted' },
    });
    deviceId = device.id;
    const accounts = new SipAccountsRepository(new SipPasswordCipher(TEST_PIN_MASTER_KEY));
    await accounts.create(db.prisma as unknown as PrismaService, deviceId, USERNAME, PASSWORD);
    events = new DomainEventsService();
    diagnostics = new SipDiagnostics();
    clock = new ManualSipClock();
    clock.nowMs = Date.now();
    station = new SipStation(
      { intercomSipPort: 0, intercomSipBind: '127.0.0.1' } as AppConfigService,
      db.prisma as unknown as PrismaService,
      accounts,
      events,
      diagnostics,
      clock,
    );
    await station.start();
  });

  afterAll(async () => {
    await station?.close();
    await db?.close();
  });

  beforeEach(() => {
    station.resetRateLimits();
    station.onInvite(() => undefined);
    sipLogs = [];
    logSpy?.mockRestore();
    logSpy = spyOn(Logger.prototype, 'log').mockImplementation((message: unknown) => {
      sipLogs.push(String(message));
    });
  });

  afterEach(() => {
    logSpy?.mockRestore();
    logSpy = null;
  });

  function openTerminal(username = USERNAME, password = PASSWORD): Promise<FakeSipTerminal> {
    return startFakeSipTerminal({ station: { address: '127.0.0.1', port: station.boundPort }, username, password });
  }

  it('регистрация с верным паролем', async () => {
    const terminal = await openTerminal();
    expect(await terminal.register()).toBe(200);
    const view = diagnostics.view(deviceId);
    expect(view.line.startsWith('SIP: зарегистрирован до ')).toBe(true);
    expect(view.registeredUntil).not.toBeNull();
    expect(await terminal.register(0)).toBe(200);
    expect(diagnostics.view(deviceId).line).toBe('нет регистрации');
    await terminal.close();
  });

  it('неверный пароль — 403', async () => {
    const terminal = await openTerminal(USERNAME, 'WrongPassword123');
    expect(await terminal.register()).toBe(403);
    await terminal.close();
  });

  it('адрес не устройства — ответа нет', async () => {
    await db.prisma.device.update({ where: { id: deviceId }, data: { host: '10.9.8.7' } });
    events.emit('audit.committed', { entries: [deviceAudit(deviceId)] });
    await station.settled();
    const terminal = await openTerminal();
    const before = station.dropped;
    expect(await terminal.register()).toBeNull();
    expect(station.dropped).toBeGreaterThan(before);
    await db.prisma.device.update({ where: { id: deviceId }, data: { host: '127.0.0.1' } });
    events.emit('audit.committed', { entries: [deviceAudit(deviceId)] });
    await station.settled();
    await terminal.close();
  });

  it('INVITE без живой регистрации, адрес и From устройства — принимается', async () => {
    let invited = false;
    let incoming: SipIncomingCall | null = null;
    station.onInvite((call) => {
      invited = true;
      incoming = call;
      expect(call.deviceId).toBe(deviceId);
      expect(call.dialed).toBe('15');
      expect(call.offer).toContain('m=audio');
      call.ringing();
    });
    const terminal = await openTerminal();
    const call = await terminal.dial('15');
    await call.waitFor(180);
    expect(invited).toBe(true);
    expect(call.responses.some((response) => response.status === 403)).toBe(false);
    incoming!.reject(480);
    await terminal.close();
  });

  it('INVITE с чужим From — 403', async () => {
    let invited = false;
    station.onInvite(() => {
      invited = true;
    });
    const terminal = await openTerminal('somebodyelse');
    const call = await terminal.dial('15');
    await call.waitFor(403);
    expect(invited).toBe(false);
    await terminal.close();
  });

  it('вызов → ringing → answer → ACK → BYE с нашей стороны', async () => {
    let incoming: SipIncomingCall | null = null;
    let acked = false;
    let reason = '';
    station.onInvite((call) => {
      incoming = call;
      call.on('acked', () => {
        acked = true;
      });
      call.on('ended', (end) => {
        reason = end;
      });
      call.ringing();
      call.answer('v=0\r\n');
    });
    const terminal = await openTerminal();
    const call = await terminal.dial('15');
    await call.waitFor(180);
    await call.waitFor(200);
    await until(() => acked);
    incoming!.hangUp();
    await until(() => terminal.byes() === 1);
    expect(reason).toBe('local');
    expect(sipLogs.some((line) => line.includes('BYE') && line.includes('out'))).toBe(true);
    await terminal.close();
  });

  it('CANCEL', async () => {
    let cancelled = false;
    station.onInvite((call) => {
      call.on('cancelled', () => {
        cancelled = true;
      });
      call.ringing();
    });
    const terminal = await openTerminal();
    const call = await terminal.dial('15');
    await call.waitFor(180);
    await call.cancel();
    await call.waitFor(487);
    expect(cancelled).toBe(true);
    await terminal.close();
  });

  it('BYE от терминала', async () => {
    let reason = '';
    let acked = false;
    station.onInvite((call) => {
      call.on('acked', () => {
        acked = true;
      });
      call.on('ended', (end) => {
        reason = end;
      });
      call.ringing();
      call.answer('v=0\r\n');
    });
    const terminal = await openTerminal();
    const call = await terminal.dial('15');
    await call.waitFor(200);
    await until(() => acked);
    await call.bye();
    await until(() => reason === 'remote');
    expect(reason).toBe('remote');
    await terminal.close();
  });

  it('лимит сообщений', async () => {
    const terminal = await openTerminal();
    for (let n = 1; n <= 60; n++) {
      terminal.sendDatagram(
        Buffer.from(
          buildSipRequest({
            method: 'REGISTER',
            uri: 'sip:127.0.0.1',
            via: `SIP/2.0/UDP 127.0.0.1:${terminal.port};branch=z9hG4bKlimit${n};rport`,
            from: `<sip:${USERNAME}@127.0.0.1>;tag=t`,
            to: `<sip:${USERNAME}@127.0.0.1>`,
            callId: `lim-${n}`,
            cseq: n,
            extra: [['Expires', '60']],
          }),
        ),
      );
    }
    await Bun.sleep(300);
    expect(terminal.received()).toBe(50);
    const dropped = station.dropped;
    terminal.sendDatagram(Buffer.alloc(5000, 1));
    terminal.sendDatagram(Buffer.from('not-a-sip'));
    await Bun.sleep(50);
    expect(station.dropped).toBeGreaterThan(dropped);
    await terminal.close();
  });

  it('в логах нет пароля и SDP', async () => {
    station.onInvite((call) => {
      call.ringing();
      call.answer('v=0\r\n');
    });
    const terminal = await openTerminal();
    expect(await terminal.register()).toBe(200);
    const call = await terminal.dial('15');
    await call.waitFor(200);
    const text = sipLogs.join('\n');
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toContain('Talk session');
    expect(text).not.toContain('Authorization');
    expect(text).not.toContain('v=0');
    expect(text).toContain('REGISTER');
    expect(text).toContain('INVITE');
    await terminal.close();
  });

  it('OPTIONS — 200, прочее — 405 или 501, отказ вызова — код', async () => {
    const terminal = await openTerminal();
    const send = (method: string, n: number): void => {
      terminal.sendDatagram(
        Buffer.from(
          buildSipRequest({
            method,
            uri: 'sip:127.0.0.1',
            via: `SIP/2.0/UDP 127.0.0.1:${terminal.port};branch=z9hG4bK${method}${n};rport`,
            from: `<sip:${USERNAME}@127.0.0.1>;tag=t`,
            to: `<sip:${USERNAME}@127.0.0.1>`,
            callId: `${method}-${n}`,
            cseq: n,
          }),
        ),
      );
    };
    send('OPTIONS', 1);
    send('INFO', 2);
    send('ZZZ', 3);
    await Bun.sleep(200);
    const codes = sipLogs.map((line) => line.split(' ').at(-1));
    expect(codes).toContain('200');
    expect(codes).toContain('405');
    expect(codes).toContain('501');
    station.onInvite((call) => call.reject(486));
    const call = await terminal.dial('9');
    await call.waitFor(486);
    await terminal.close();
  });

  it('занятый порт — приложение стартует', async () => {
    const holder = createSocket('udp4');
    await new Promise<void>((resolve, reject) => {
      holder.once('error', reject);
      holder.bind({ port: 0, address: '127.0.0.1', exclusive: true }, () => {
        holder.off('error', reject);
        resolve();
      });
    });
    const port = holder.address().port;
    const app = await createE2eApp('sip-bind', { config: { intercomSipPort: port, intercomSipBind: '127.0.0.1' } });
    try {
      expect(app.get(SipDiagnostics).view(deviceId).line).toBe(UI_MESSAGES.intercom.sipNotListening);
    } finally {
      await app.close();
      await new Promise<void>((resolve) => holder.close(() => resolve()));
    }
  });

  it('hangUp до ответа — 480, без BYE', async () => {
    let reason = '';
    station.onInvite((call) => {
      call.on('ended', (end) => {
        reason = end;
      });
      call.ringing();
      call.hangUp();
    });
    const terminal = await openTerminal();
    const call = await terminal.dial('15');
    await call.waitFor(480);
    expect(terminal.byes()).toBe(0);
    expect(reason).toBe('local');
    await terminal.close();
  });

  it('hangUp после 200 до ACK останавливает повтор 200', async () => {
    let incoming: SipIncomingCall | null = null;
    station.onInvite((call) => {
      incoming = call;
      call.ringing();
      call.answer('v=0\r\n');
    });
    const terminal = await openTerminal();
    const call = await terminal.dial('15', { ack: false });
    await call.waitFor(200);
    const answers = call.responses.filter((response) => response.status === 200).length;
    incoming!.hangUp();
    await until(() => terminal.byes() === 1);
    clock.advance(8_000);
    await Bun.sleep(30);
    expect(call.responses.filter((response) => response.status === 200).length).toBe(answers);
    await terminal.close();
  });

  it('таймер H без ACK — BYE и timeout', async () => {
    let reason = '';
    station.onInvite((call) => {
      call.on('ended', (end) => {
        reason = end;
      });
      call.ringing();
      call.answer('v=0\r\n');
    });
    const terminal = await openTerminal();
    const call = await terminal.dial('15', { ack: false });
    await call.waitFor(200);
    clock.advance(32_000);
    await until(() => terminal.byes() === 1);
    await Bun.sleep(50);
    expect(reason).toBe('timeout');
    const answers = call.responses.filter((response) => response.status === 200).length;
    clock.advance(10_000);
    await Bun.sleep(30);
    expect(call.responses.filter((response) => response.status === 200).length).toBe(answers);
    await terminal.close();
  });

  it('INVITE во время reload — не 403', async () => {
    const deviceApi = db.prisma.device;
    const originalUnique = deviceApi.findUnique.bind(deviceApi);
    const originalMany = deviceApi.findMany.bind(deviceApi);
    let releaseUnique = (): void => undefined;
    let releaseMany = (): void => undefined;
    deviceApi.findUnique = (async (args: unknown) => {
      await new Promise<void>((resolve) => {
        releaseUnique = resolve;
      });
      return originalUnique(args as never);
    }) as typeof deviceApi.findUnique;
    deviceApi.findMany = (async (args: unknown) => {
      await new Promise<void>((resolve) => {
        releaseMany = resolve;
      });
      return originalMany(args as never);
    }) as typeof deviceApi.findMany;
    const live: SipIncomingCall[] = [];
    station.onInvite((call) => {
      live.push(call);
      call.ringing();
    });
    const terminal = await openTerminal();
    try {
      const pendingOne = station.reload(deviceId);
      await Bun.sleep(20);
      const duringOne = await terminal.dial('15');
      await duringOne.waitFor(180);
      expect(duringOne.responses.some((response) => response.status === 403)).toBe(false);
      releaseUnique();
      await pendingOne;
      const pendingAll = station.reload(null);
      await Bun.sleep(20);
      const duringAll = await terminal.dial('16');
      await duringAll.waitFor(180);
      expect(duringAll.responses.some((response) => response.status === 403)).toBe(false);
      releaseMany();
      await pendingAll;
    } finally {
      for (const call of live) call.reject(480);
      deviceApi.findUnique = originalUnique;
      deviceApi.findMany = originalMany;
      await terminal.close();
    }
  });

  it('кириллица в From возвращается байт в байт', async () => {
    const body = Buffer.from('ЯяЯ', 'utf8').toString('latin1');
    station.onInvite((call) => {
      call.answer(body);
    });
    const socket = createSocket('udp4');
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.bind(0, '127.0.0.1', () => {
        socket.off('error', reject);
        resolve();
      });
    });
    const port = socket.address().port;
    const chunks: Buffer[] = [];
    socket.on('message', (payload) => chunks.push(Buffer.from(payload)));
    const from = `"${Buffer.from('Дверь', 'utf8').toString('latin1')}" <sip:${USERNAME}@127.0.0.1>;tag=t`;
    const raw = buildSipRequest({
      method: 'INVITE',
      uri: 'sip:15@127.0.0.1',
      via: `SIP/2.0/UDP 127.0.0.1:${port};branch=z9hG4bKcyr;rport`,
      from,
      to: '<sip:15@127.0.0.1>',
      callId: 'cyr-1',
      cseq: 1,
      extra: [['Contact', `<sip:${USERNAME}@127.0.0.1:${port}>`]],
      body: 'v=0\r\n',
    });
    socket.send(Buffer.from(raw, 'latin1'), station.boundPort, '127.0.0.1');
    try {
      await until(() => chunks.some((chunk) => chunk.toString('latin1').includes('SIP/2.0 200')));
      const joined = Buffer.concat(chunks);
      expect(joined.includes(Buffer.from(`From: ${from}`, 'latin1'))).toBe(true);
      expect(joined.toString('latin1')).toContain(`Content-Length: ${Buffer.byteLength(body, 'latin1')}`);
      expect(joined.includes(Buffer.from(body, 'latin1'))).toBe(true);
    } finally {
      await new Promise<void>((resolve) => socket.close(() => resolve()));
    }
  });

  it('после вызова, REGISTER и OPTIONS карты пусты', async () => {
    station.onInvite((call) => {
      call.ringing();
      call.answer('v=0\r\n');
    });
    const terminal = await openTerminal();
    clock.advance(SIP_NONCE_TTL_MS);
    expect(await terminal.register()).toBe(200);
    const call = await terminal.dial('15');
    await call.waitFor(200);
    terminal.sendDatagram(
      Buffer.from(
        buildSipRequest({
          method: 'OPTIONS',
          uri: 'sip:127.0.0.1',
          via: `SIP/2.0/UDP 127.0.0.1:${terminal.port};branch=z9hG4bKopt;rport`,
          from: `<sip:${USERNAME}@127.0.0.1>;tag=t`,
          to: `<sip:${USERNAME}@127.0.0.1>`,
          callId: 'opt-empty',
          cseq: 1,
        }),
        'latin1',
      ),
    );
    await until(() => sipLogs.some((line) => line.includes('OPTIONS')));
    clock.advance(32_000);
    const { buckets, ...rest } = station.tracked();
    expect(rest).toEqual({ invites: 0, calls: 0, nonInvites: 0, timers: 0, clients: 0, nonces: 0 });
    expect(buckets).toBeLessThanOrEqual(1);
    await terminal.close();
  });
});
