import { afterEach, describe, expect, it } from 'bun:test';
import type { JournalEventType } from '@reflex/shared';
import type { AuditCommittedEntry } from '../../../common/events/audit-committed';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import type { DeviceConnections } from '../connection/device-connections';
import type { RuntimeDevice } from '../devices.repository';
import type { DeviceSyncRunner, SyncOutcome, SyncRequest } from './sync-runner';
import { SyncTrigger, type SyncTriggerSettings } from './sync-trigger';

/**
 * When a device is synced (step 109): on stubs of the connections and the
 * round. The signal itself (AuditWriter → withDomainEvents) is tested on a
 * real database in audit-committed.integration.spec.ts.
 */
type Call = { deviceId: string; request: SyncRequest; at: number };

const triggers: SyncTrigger[] = [];

afterEach(async () => {
  for (const trigger of triggers.splice(0)) await trigger.shutdown(1_000);
});

function device(id: string, overrides: Record<string, unknown> = {}): RuntimeDevice {
  return {
    id,
    name: id,
    adoptionState: 'adopted',
    enabled: true,
    host: '10.0.0.1',
    login: 'admin',
    passwordCipher: new Uint8Array([1]),
    scheme: 'http',
    tlsCertificatePem: null,
    authFailedAt: null,
    capabilities: null,
    ...overrides,
  } as unknown as RuntimeDevice;
}

function entry(type: JournalEventType, ids: Partial<Omit<AuditCommittedEntry, 'type'>> = {}): AuditCommittedEntry {
  return { type, personaId: null, accessGroupId: null, deviceId: null, scheduleId: null, ...ids };
}

function makeTrigger(settings: Partial<SyncTriggerSettings> = {}) {
  const events = new DomainEventsService();
  const online = new Map<string, number>();
  const calls: Call[] = [];
  const control = {
    /** While set, a round waits for it. */
    gate: null as Promise<void> | null,
    failures: 0,
    running: 0,
    maxRunning: 0,
    /** What the next rounds answer; `done` when empty. */
    outcomes: [] as SyncOutcome[],
  };
  const runner: DeviceSyncRunner = {
    run: async (target, request) => {
      calls.push({ deviceId: target.id, request, at: Date.now() });
      control.running += 1;
      control.maxRunning = Math.max(control.maxRunning, control.running);
      try {
        if (control.gate) await control.gate;
        if (control.failures > 0) {
          control.failures -= 1;
          throw new Error('database unavailable');
        }
      } finally {
        control.running -= 1;
      }
      return control.outcomes.shift() ?? { kind: 'done' };
    },
  };
  const trigger = new SyncTrigger(
    events,
    { onlineSince: (id: string) => online.get(id) ?? null } as unknown as DeviceConnections,
    runner,
    { debounceMs: 30, maxDelayMs: 100, safetyIntervalMs: 60_000, targetedLimit: 3, ...settings },
  );
  trigger.onModuleInit();
  triggers.push(trigger);
  const commit = (...entries: AuditCommittedEntry[]) => events.emit('audit.committed', { entries });
  return { trigger, online, calls, control, commit };
}

/** Connects the devices and lets their connection rounds pass. */
async function connected(harness: ReturnType<typeof makeTrigger>, devices: readonly RuntimeDevice[]) {
  for (const target of devices) harness.online.set(target.id, 1);
  harness.trigger.maintain(devices);
  await harness.trigger.whenIdle();
  harness.calls.splice(0);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('SyncTrigger', () => {
  it('при подключении — полный раунд сразу; на той же связи — не повторяется, на новой — снова', async () => {
    const harness = makeTrigger();
    const a = device('a');
    harness.online.set('a', 100);

    harness.trigger.maintain([a]);
    await harness.trigger.whenIdle();
    harness.trigger.maintain([a]);
    await harness.trigger.whenIdle();
    expect(harness.calls.map((call) => call.request)).toEqual([{ reason: 'connected', scope: { kind: 'all' }, hot: [] }]);

    harness.online.set('a', 200);
    harness.trigger.maintain([a]);
    await harness.trigger.whenIdle();
    expect(harness.calls.map((call) => call.request.reason)).toEqual(['connected', 'connected']);
  });

  it('устройство не на связи, выключенное или не принятое не синхронизируется, его сигналы теряются', async () => {
    const harness = makeTrigger();
    const offline = device('offline');
    const disabled = device('disabled', { enabled: false });
    const foreign = device('foreign', { adoptionState: 'pending' });
    harness.online.set('disabled', 1);
    harness.online.set('foreign', 1);

    harness.trigger.maintain([offline, disabled, foreign]);
    harness.commit(entry('persona.updated', { personaId: 'p1' }));
    await harness.trigger.whenIdle();

    expect(harness.calls).toEqual([]);
  });

  it('снова доступное устройство (включили на той же связи) — полный раунд как при подключении', async () => {
    const harness = makeTrigger();
    await connected(harness, [device('a')]);

    harness.trigger.maintain([device('a', { enabled: false })]);
    harness.trigger.maintain([device('a')]);
    await harness.trigger.whenIdle();

    expect(harness.calls.map((call) => call.request.reason)).toEqual(['connected']);
  });

  it('сигналы пачкой — один точечный раунд на каждом устройстве, сотрудники «горячие»', async () => {
    const harness = makeTrigger();
    await connected(harness, [device('a'), device('b')]);

    harness.commit(entry('persona.cardRevoked', { personaId: 'p1' }));
    await sleep(10);
    harness.commit(entry('persona.pinCleared', { personaId: 'p2' }), entry('department.updated'));
    await harness.trigger.whenIdle();

    expect(harness.calls.map((call) => call.deviceId).sort()).toEqual(['a', 'b']);
    for (const call of harness.calls) {
      expect(call.request).toEqual({ reason: 'signal', scope: { kind: 'personas', personaIds: ['p1', 'p2'] }, hot: ['p1', 'p2'] });
    }
  });

  it('то, чего нет на терминале, раунда не запускает', async () => {
    const harness = makeTrigger();
    await connected(harness, [device('a')]);

    harness.commit(entry('persona.plateAssigned', { personaId: 'p1' }), entry('user.updated'));
    await harness.trigger.whenIdle();

    expect(harness.calls).toEqual([]);
  });

  it('непрерывный поток сигналов не держит раунд дольше предела', async () => {
    const harness = makeTrigger({ debounceMs: 100, maxDelayMs: 200 });
    await connected(harness, [device('a')]);

    const started = Date.now();
    for (let i = 0; i < 20; i++) {
      harness.commit(entry('persona.updated', { personaId: `p${i}` }));
      await sleep(30);
    }
    const finished = Date.now();
    await harness.trigger.whenIdle();

    // Each signal comes before the 100 ms debounce runs out: without the cap
    // the round would start only after the last one.
    expect(harness.calls.length).toBeGreaterThan(0);
    expect(harness.calls[0]!.at).toBeLessThan(finished);
    expect(harness.calls[0]!.at - started).toBeGreaterThanOrEqual(200);
  });

  it('событие устройства — полный раунд только его', async () => {
    const harness = makeTrigger();
    await connected(harness, [device('a'), device('b')]);

    harness.commit(entry('device.fullResyncRequested', { deviceId: 'b' }));
    await harness.trigger.whenIdle();

    expect(harness.calls.map((call) => [call.deviceId, call.request.scope.kind])).toEqual([['b', 'all']]);
  });

  it('массовая операция — полный раунд на всех устройствах', async () => {
    const harness = makeTrigger();
    await connected(harness, [device('a'), device('b')]);

    harness.commit(entry('persona.bulkDeleted'));
    await harness.trigger.whenIdle();

    expect(harness.calls.map((call) => [call.deviceId, call.request.scope.kind]).sort()).toEqual([
      ['a', 'all'],
      ['b', 'all'],
    ]);
  });

  it('полный раунд сохраняет «горячих» из сигналов', async () => {
    const harness = makeTrigger();
    await connected(harness, [device('a')]);

    harness.commit(entry('persona.deleted', { personaId: 'p1' }), entry('accessGroup.updated', { accessGroupId: 'g' }));
    await harness.trigger.whenIdle();

    expect(harness.calls.map((call) => call.request)).toEqual([{ reason: 'signal', scope: { kind: 'all' }, hot: ['p1'] }]);
  });

  it('больше предела сотрудников — полный раунд вместо точечного', async () => {
    const harness = makeTrigger({ targetedLimit: 3 });
    await connected(harness, [device('a')]);

    harness.commit(...['p1', 'p2', 'p3', 'p4'].map((personaId) => entry('persona.updated', { personaId })));
    await harness.trigger.whenIdle();

    expect(harness.calls.map((call) => call.request)).toEqual([
      { reason: 'signal', scope: { kind: 'all' }, hot: ['p1', 'p2', 'p3'] },
    ]);
  });

  it('один раунд в полёте на устройство; пришедшее во время него — следующим раундом', async () => {
    const harness = makeTrigger();
    await connected(harness, [device('a')]);

    let release!: () => void;
    harness.control.gate = new Promise((resolve) => {
      release = resolve;
    });
    harness.commit(entry('persona.updated', { personaId: 'p1' }));
    await sleep(60);
    expect(harness.calls).toHaveLength(1);

    harness.commit(entry('persona.updated', { personaId: 'p2' }));
    harness.commit(entry('persona.updated', { personaId: 'p3' }));
    await sleep(60);
    expect(harness.calls).toHaveLength(1);

    harness.control.gate = null;
    release();
    await harness.trigger.whenIdle();

    expect(harness.control.maxRunning).toBe(1);
    expect(harness.calls.map((call) => call.request.scope)).toEqual([
      { kind: 'personas', personaIds: ['p1'] },
      { kind: 'personas', personaIds: ['p2', 'p3'] },
    ]);
  });

  it('страховка — полный раунд, когда полного не было дольше интервала', async () => {
    const harness = makeTrigger({ safetyIntervalMs: 60_000 });
    const a = device('a');
    await connected(harness, [a]);

    harness.trigger.maintain([a], Date.now() + 30_000);
    await harness.trigger.whenIdle();
    expect(harness.calls).toEqual([]);

    harness.trigger.maintain([a], Date.now() + 60_001);
    await harness.trigger.whenIdle();
    expect(harness.calls.map((call) => call.request)).toEqual([{ reason: 'safety', scope: { kind: 'all' }, hot: [] }]);
  });

  it('упавший раунд не теряет запрошенное: оно уходит со следующим запуском', async () => {
    const harness = makeTrigger();
    await connected(harness, [device('a')]);

    harness.control.failures = 1;
    harness.commit(entry('persona.cardRevoked', { personaId: 'p1' }));
    await harness.trigger.whenIdle();
    // Not retried on its own: no loop against a database that is down.
    expect(harness.calls).toHaveLength(1);

    harness.commit(entry('persona.updated', { personaId: 'p2' }));
    await harness.trigger.whenIdle();

    expect(harness.calls.map((call) => call.request.scope)).toEqual([
      { kind: 'personas', personaIds: ['p1'] },
      { kind: 'personas', personaIds: ['p1', 'p2'] },
    ]);
  });

  it('раунд, урезанный бюджетом («more»), — следующий сразу, без дебаунса и с «горячими»', async () => {
    const harness = makeTrigger({ debounceMs: 200, maxDelayMs: 400 });
    await connected(harness, [device('a')]);
    harness.control.outcomes.push({ kind: 'more' }, { kind: 'more' });

    harness.commit(entry('persona.updated', { personaId: 'p1' }));
    await harness.trigger.whenIdle();

    expect(harness.calls.map((call) => call.request)).toEqual([
      { reason: 'signal', scope: { kind: 'personas', personaIds: ['p1'] }, hot: ['p1'] },
      { reason: 'signal', scope: { kind: 'personas', personaIds: ['p1'] }, hot: ['p1'] },
      { reason: 'signal', scope: { kind: 'personas', personaIds: ['p1'] }, hot: ['p1'] },
    ]);
    // The first waits for the debounce; the continuations go at once.
    expect(harness.calls[2]!.at - harness.calls[1]!.at).toBeLessThan(100);
  });

  it('сигнал во время длинной заливки сливается с продолжением: отзыв — в следующем раунде', async () => {
    const harness = makeTrigger();
    const a = device('a');
    let release!: () => void;
    harness.control.gate = new Promise((resolve) => {
      release = resolve;
    });
    harness.control.outcomes.push({ kind: 'more' });
    harness.online.set('a', 1);
    harness.trigger.maintain([a]);
    await sleep(10);
    expect(harness.calls).toHaveLength(1);

    harness.commit(entry('persona.deleted', { personaId: 'fired' }));
    harness.control.gate = null;
    release();
    await harness.trigger.whenIdle();

    expect(harness.calls.map((call) => call.request)).toEqual([
      { reason: 'connected', scope: { kind: 'all' }, hot: [] },
      { reason: 'connected', scope: { kind: 'all' }, hot: ['fired'] },
    ]);
  });

  it('временный отказ («retry») — то же самое после паузы устройства; сигнал паузу не сокращает', async () => {
    const harness = makeTrigger({ debounceMs: 10, maxDelayMs: 20 });
    await connected(harness, [device('a')]);
    harness.control.outcomes.push({ kind: 'retry', afterMs: 150 });

    harness.commit(entry('persona.updated', { personaId: 'p1' }));
    await sleep(40);
    harness.commit(entry('persona.updated', { personaId: 'p2' }));
    await harness.trigger.whenIdle();

    expect(harness.calls.map((call) => call.request.scope)).toEqual([
      { kind: 'personas', personaIds: ['p1'] },
      { kind: 'personas', personaIds: ['p1', 'p2'] },
    ]);
    expect(harness.calls[1]!.at - harness.calls[0]!.at).toBeGreaterThanOrEqual(140);
  });

  it('новое подключение снимает паузу после временного отказа', async () => {
    const harness = makeTrigger();
    const a = device('a');
    await connected(harness, [a]);
    harness.control.outcomes.push({ kind: 'retry', afterMs: 60_000 });
    harness.commit(entry('persona.updated', { personaId: 'p1' }));
    await sleep(80);
    expect(harness.calls).toHaveLength(1);

    harness.online.set('a', 2);
    harness.trigger.maintain([a]);
    await harness.trigger.whenIdle();

    expect(harness.calls.map((call) => call.request.scope)).toEqual([
      { kind: 'personas', personaIds: ['p1'] },
      { kind: 'all' },
    ]);
  });

  it('после остановки сигналы не запускают раундов', async () => {
    const harness = makeTrigger();
    await connected(harness, [device('a')]);

    harness.commit(entry('persona.updated', { personaId: 'p1' }));
    await harness.trigger.shutdown(1_000);
    harness.commit(entry('persona.updated', { personaId: 'p2' }));
    await sleep(60);

    expect(harness.calls).toEqual([]);
  });
});
