import { afterEach, describe, expect, it } from 'bun:test';
import type { JournalEventType } from '@reflex/shared';
import type { AuditCommittedEntry } from '../../../common/events/audit-committed';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import type { DeviceConnections } from '../connection/device-connections';
import type { RuntimeDevice } from '../devices.repository';
import type { TransientEventsPublisher, TransientSignal } from '../../sse/transient-events.publisher';
import type { DeviceSyncRunner, SyncOutcome, SyncRequest } from './sync-runner';
import type { DeepReconcileAsk, DeepReconcileOutcome, DeviceDeepReconciler } from './deep-reconcile';
import { DeviceCaptures } from '../capture/device-captures';
import { nextDeepAt, SyncTrigger, type SyncTriggerSettings } from './sync-trigger';

/**
 * When a device is synced (step 109): on stubs of the connections and the
 * round. The signal itself (AuditWriter → withDomainEvents) is tested on a
 * real database in audit-committed.integration.spec.ts.
 */
type Call = { deviceId: string; request: SyncRequest; at: number };
type DeepCall = { deviceId: string; ask: DeepReconcileAsk; roundsRunning: number; at: number };

const triggers: SyncTrigger[] = [];

afterEach(async () => {
  for (const trigger of triggers.splice(0)) await trigger.shutdown(1_000);
});

function device(id: string, overrides: Record<string, unknown> = {}): RuntimeDevice {
  return {
    id,
    name: id,
    catalogModel: 'iflow.f-kd-3323pmc',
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
  return { type, personaId: null, accessGroupId: null, deviceId: null, scheduleId: null, eventKey: { occurredAt: new Date(0), id: 0n }, ...ids };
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
  const deepCalls: DeepCall[] = [];
  const deep = {
    /** What the next deep reconciles answer; `done` when empty. */
    outcomes: [] as DeepReconcileOutcome[],
    /** While set, a deep reconcile waits for it. */
    gate: null as Promise<void> | null,
    run: async (target: RuntimeDevice, ask: DeepReconcileAsk): Promise<DeepReconcileOutcome> => {
      // A deep reconcile and the device's round never overlap (the slot is one).
      deepCalls.push({ deviceId: target.id, ask, roundsRunning: control.running, at: Date.now() });
      if (deep.gate) await deep.gate;
      return deep.outcomes.shift() ?? { kind: 'done', removed: 0, forgotten: 0 };
    },
  };
  const signals: TransientSignal[] = [];
  const captures = new DeviceCaptures();
  const trigger = new SyncTrigger(
    events,
    { onlineSince: (id: string) => online.get(id) ?? null } as unknown as DeviceConnections,
    runner,
    deep as unknown as DeviceDeepReconciler,
    {
      debounceMs: 30,
      maxDelayMs: 100,
      safetyIntervalMs: 60_000,
      targetedLimit: 3,
      // Half a day away from now: the night run does not come into the tests
      // that are not about it, whatever the hour they run at.
      deepHour: (new Date().getHours() + 12) % 24,
      deepSpreadMs: 0,
      ...settings,
    },
    { publish: (signal: TransientSignal) => signals.push(signal) } as unknown as TransientEventsPublisher,
    captures,
  );
  trigger.onModuleInit();
  triggers.push(trigger);
  const commit = (...entries: AuditCommittedEntry[]) => events.emit('audit.committed', { entries });
  return { trigger, online, calls, control, commit, deep, deepCalls, signals, captures };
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

  it('снятие на терминале (шаг 124) держит раунды этого устройства; запрошенное идёт после снятия', async () => {
    const harness = makeTrigger();
    await connected(harness, [device('a'), device('b')]);

    const begun = harness.captures.begin('a');
    if (begun.kind !== 'started') throw new Error('capture did not start');
    harness.commit(entry('persona.updated', { personaId: 'p1' }));
    harness.commit(entry('device.updated', { deviceId: 'a' }));
    await sleep(150);
    // Другое устройство снятие не держит.
    expect(harness.calls.map((call) => call.deviceId)).toEqual(['b']);

    begun.end(Date.now());
    await sleep(150);
    await harness.trigger.whenIdle();
    expect(harness.calls.map((call) => [call.deviceId, call.request.scope.kind])).toEqual([
      ['b', 'personas'],
      ['a', 'all'],
    ]);
    expect(harness.calls[1]!.request.hot).toEqual(['p1']);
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

describe('SyncTrigger: глубокая сверка (шаг 117)', () => {
  const HOUR = 60 * 60_000;

  it('при подключении — сверка «по счётчикам», затем полный раунд; не одновременно с раундом', async () => {
    const harness = makeTrigger();
    harness.online.set('a', 1);

    harness.trigger.maintain([device('a')]);
    await harness.trigger.whenIdle();

    expect(harness.deepCalls.map((call) => call.ask)).toEqual([{ reason: 'counts', actor: null }]);
    expect(harness.deepCalls[0]!.roundsRunning).toBe(0);
    expect(harness.calls.map((call) => call.request.reason)).toEqual(['connected']);
    expect(harness.calls[0]!.at).toBeGreaterThanOrEqual(harness.deepCalls[0]!.at);
  });

  it('сигнал об изменении глубокую сверку не запускает', async () => {
    const harness = makeTrigger();
    await connected(harness, [device('a')]);
    harness.deepCalls.splice(0);

    harness.commit(entry('persona.updated', { personaId: 'p1' }), entry('accessGroup.updated'));
    await harness.trigger.whenIdle();

    expect(harness.calls).toHaveLength(1);
    expect(harness.deepCalls).toEqual([]);
  });

  it('ночью в свой час — сверка и полный раунд; в ту же ночь не повторяется, следующая — через сутки', async () => {
    const start = Date.now();
    // The safety round is not what this is about: hours pass in `now`.
    const harness = makeTrigger({ deepHour: new Date(start + 3 * HOUR).getHours(), safetyIntervalMs: 100 * HOUR });
    const a = device('a');
    await connected(harness, [a]);
    harness.deepCalls.splice(0);
    const slot = nextDeepAt('a', start, { deepHour: new Date(start + 3 * HOUR).getHours(), deepSpreadMs: 0 });

    harness.trigger.maintain([a], slot - 1);
    await harness.trigger.whenIdle();
    expect(harness.deepCalls).toEqual([]);

    harness.trigger.maintain([a], slot);
    await harness.trigger.whenIdle();
    harness.trigger.maintain([a], slot + HOUR);
    await harness.trigger.whenIdle();

    expect(harness.deepCalls.map((call) => call.ask)).toEqual([{ reason: 'nightly', actor: null }]);
    expect(harness.calls.map((call) => call.request)).toEqual([{ reason: 'deep', scope: { kind: 'all' }, hot: [] }]);

    const next = nextDeepAt('a', slot, { deepHour: new Date(start + 3 * HOUR).getHours(), deepSpreadMs: 0 });
    expect(next - slot).toBeGreaterThanOrEqual(23 * HOUR);
    expect(next - slot).toBeLessThanOrEqual(25 * HOUR);
  });

  it('первая ночная — не сразу после старта, даже если её час сегодня прошёл', async () => {
    const harness = makeTrigger({ deepHour: new Date(Date.now() - HOUR).getHours() });
    await connected(harness, [device('a')]);

    expect(harness.deepCalls.map((call) => call.ask.reason)).toEqual(['counts']);
  });

  it('сдвиг между устройствами: у каждого свой, в пределах окна и одинаковый после перезапуска', () => {
    const settings = { deepHour: 2, deepSpreadMs: 3 * HOUR };
    const after = new Date(2026, 9, 1, 12, 0).getTime();
    const base = new Date(2026, 9, 2, 2, 0).getTime();
    const ids = Array.from({ length: 40 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    const slots = ids.map((id) => nextDeepAt(id, after, settings));

    for (const slot of slots) {
      expect(slot).toBeGreaterThanOrEqual(base);
      expect(slot).toBeLessThan(base + 3 * HOUR);
    }
    expect(new Set(slots).size).toBeGreaterThan(30);
    expect(ids.map((id) => nextDeepAt(id, after, settings))).toEqual(slots);
  });

  it('ночная, пропущенная без связи, — при возвращении устройства', async () => {
    const start = Date.now();
    const deepHour = new Date(start + 3 * HOUR).getHours();
    const harness = makeTrigger({ deepHour });
    const a = device('a');
    await connected(harness, [a]);
    harness.deepCalls.splice(0);
    const slot = nextDeepAt('a', start, { deepHour, deepSpreadMs: 0 });

    // Due, but the round slot is busy — and then the line drops before it starts.
    let release!: () => void;
    harness.control.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    harness.commit(entry('persona.updated', { personaId: 'p1' }));
    await sleep(60);
    harness.trigger.maintain([a], slot);
    harness.online.delete('a');
    harness.trigger.maintain([a], slot + 1);
    harness.control.gate = null;
    release();

    harness.online.set('a', 2);
    harness.trigger.maintain([a], slot + HOUR);
    const deadline = Date.now() + 2_000;
    while (harness.deepCalls.length === 0 && Date.now() < deadline) await sleep(10);

    expect(harness.deepCalls.map((call) => call.ask.reason)).toEqual(['nightly']);
  });

  it('по кнопке — сверка от имени оператора; устройство не на связи — отказ', async () => {
    const harness = makeTrigger();
    await connected(harness, [device('a')]);
    harness.deepCalls.splice(0);
    const actor = { id: 'u1', login: 'operator', displayName: 'Оператор' };

    expect(harness.trigger.requestDeep('a', actor)).toBe(true);
    expect(harness.trigger.requestDeep('b', actor)).toBe(false);
    await harness.trigger.whenIdle();

    expect(harness.deepCalls.map((call) => call.ask)).toEqual([{ reason: 'operator', actor }]);
    expect(harness.calls.map((call) => call.request)).toEqual([{ reason: 'deep', scope: { kind: 'all' }, hot: [] }]);

    harness.online.delete('a');
    harness.trigger.maintain([device('a')]);
    expect(harness.trigger.requestDeep('a', actor)).toBe(false);
  });

  it('кнопка и подключение вместе — одна сверка, от имени оператора, без проверки счётчиков', async () => {
    const harness = makeTrigger();
    await connected(harness, [device('a')]);
    harness.deepCalls.splice(0);
    const actor = { id: 'u1', login: 'operator', displayName: 'Оператор' };

    let release!: () => void;
    harness.control.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    harness.commit(entry('persona.updated', { personaId: 'p1' }));
    await sleep(60);
    harness.trigger.requestDeep('a', actor);
    harness.online.set('a', 2);
    harness.trigger.maintain([device('a')]);
    harness.control.gate = null;
    release();
    const deadline = Date.now() + 2_000;
    while (harness.deepCalls.length === 0 && Date.now() < deadline) await sleep(10);

    expect(harness.deepCalls.map((call) => call.ask)).toEqual([{ reason: 'operator', actor }]);
  });

  it('временный сбой сверки — она же снова после паузы, раунд до неё не идёт; после успеха — не повторяется', async () => {
    const harness = makeTrigger();
    await connected(harness, [device('a')]);
    harness.deepCalls.splice(0);
    harness.deep.outcomes.push({ kind: 'retry', afterMs: 100 });

    harness.trigger.requestDeep('a', null);
    await harness.trigger.whenIdle();

    expect(harness.deepCalls.map((call) => call.ask.reason)).toEqual(['operator', 'operator']);
    expect(harness.deepCalls[1]!.at - harness.deepCalls[0]!.at).toBeGreaterThanOrEqual(90);
    expect(harness.calls).toHaveLength(1);
    expect(harness.calls[0]!.at).toBeGreaterThanOrEqual(harness.deepCalls[1]!.at);

    // A round cut by its budget goes on without the deep reconcile again.
    harness.control.outcomes.push({ kind: 'more' });
    harness.trigger.requestDeep('a', null);
    await harness.trigger.whenIdle();
    expect(harness.deepCalls).toHaveLength(3);
    expect(harness.calls).toHaveLength(3);
  });

  it('кнопка «Синхронизировать» — полный раунд сразу, от оператора; не на связи — отказ', async () => {
    const harness = makeTrigger({ debounceMs: 5_000, maxDelayMs: 5_000 });
    await connected(harness, [device('a')]);

    const asked = Date.now();
    expect(harness.trigger.requestFull('a')).toBe(true);
    expect(harness.trigger.requestFull('b')).toBe(false);
    await harness.trigger.whenIdle();

    expect(harness.calls.map((call) => call.request)).toEqual([{ reason: 'operator', scope: { kind: 'all' }, hot: [] }]);
    // Не ждёт дебаунса сигналов.
    expect(harness.calls[0]!.at - asked).toBeLessThan(1_000);

    harness.online.delete('a');
    harness.trigger.maintain([device('a')]);
    expect(harness.trigger.requestFull('a')).toBe(false);
  });

  it('состояние глубокой сверки: в очереди за идущим раундом, затем идёт, затем нет — и экран узнаёт о каждом', async () => {
    const harness = makeTrigger();
    await connected(harness, [device('a')]);
    harness.deepCalls.splice(0);
    expect(harness.trigger.deepStateOf('a')).toBeNull();

    let releaseRound!: () => void;
    harness.control.gate = new Promise<void>((resolve) => {
      releaseRound = resolve;
    });
    harness.commit(entry('persona.updated', { personaId: 'p1' }));
    await sleep(60);
    harness.signals.splice(0);
    harness.trigger.requestDeep('a', null);
    expect(harness.trigger.deepStateOf('a')).toBe('queued');

    let releaseDeep!: () => void;
    harness.deep.gate = new Promise<void>((resolve) => {
      releaseDeep = resolve;
    });
    harness.control.gate = null;
    releaseRound();
    const deadline = Date.now() + 2_000;
    while (harness.deepCalls.length === 0 && Date.now() < deadline) await sleep(10);
    expect(harness.trigger.deepStateOf('a')).toBe('running');

    harness.deep.gate = null;
    releaseDeep();
    await harness.trigger.whenIdle();
    expect(harness.trigger.deepStateOf('a')).toBeNull();
    // Запрошена, началась, закончилась — сигнал на каждое (троттлинг — у публикатора).
    expect(harness.signals).toHaveLength(3);
    expect(harness.signals.every((signal) => signal.type === 'device.syncProgress')).toBe(true);
  });

  it('проверка «по счётчикам» при подключении в очереди не показывается', async () => {
    const harness = makeTrigger();
    let release!: () => void;
    harness.control.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    harness.online.set('a', 1);
    harness.trigger.maintain([device('a')]);
    // Проверка счётчиков уже прошла, раунд подключения держит слот; новая связь — новая проверка в очереди.
    const deadline = Date.now() + 2_000;
    while (harness.control.running === 0 && Date.now() < deadline) await sleep(10);
    harness.online.set('a', 2);
    harness.trigger.maintain([device('a')]);
    expect(harness.trigger.deepStateOf('a')).toBeNull();
    harness.control.gate = null;
    release();
    await harness.trigger.whenIdle();
  });
});
