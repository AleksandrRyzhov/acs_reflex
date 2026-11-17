import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { formatErrorMessage, UI_MESSAGES } from '@reflex/shared';
import type { AuditCommittedEntry } from '../../../common/events/audit-committed';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { BackgroundWork } from '../../../common/lifecycle/background-work';
import { AppConfigService } from '../../../config/app-config.service';
import { PrismaService } from '../../../database/prisma.service';
import { isIntercomModel } from '../../intercom/intercom-catalog';
import {
  diffPhonebook,
  parsePhoneSearch,
  phonebookHash,
  PHONEBOOK_COLLECTION_PATH,
  PHONEBOOK_PAGE_SIZE,
  phoneRecordBody,
  phoneSearchBody,
  type PhonebookRecord,
  type TerminalPhonebookRecord,
} from '../../intercom/phonebook/phonebook-diff';
import { DeviceClients } from '../connection/device-clients';
import { DeviceConnections } from '../connection/device-connections';
import type { SupervisedDevice } from '../devices.repository';
import { fetchable } from '../events/device-events';
import type { IsapiClient } from '../isapi/isapi-client';
import { IsapiError } from '../isapi/isapi-errors';
import { DeviceLanes } from '../runtime/device-lanes';
import { DEFAULT_SYNC_EXECUTOR_SETTINGS, failureAction, syncBackoffMs } from '../sync/sync-failures';
import { IntercomPhonebookRepository } from './intercom-phonebook.repository';

/** Токен пауз сверки справочника. В e2e дебаунс — 0, чтобы тик сразу видел номер. */
export const PHONEBOOK_SYNC_SETTINGS = Symbol('PHONEBOOK_SYNC_SETTINGS');

export type PhonebookSyncSettings = {
  debounceMs: number;
  /** Глубокая сверка: раз в сутки и после переподключения. */
  deepIntervalMs: number;
  backoffInitialMs: number;
  backoffMaxMs: number;
  devicePauseMs: number;
};

export const DEFAULT_PHONEBOOK_SYNC_SETTINGS: PhonebookSyncSettings = {
  debounceMs: 500,
  deepIntervalMs: 24 * 60 * 60_000,
  backoffInitialMs: 1_000,
  backoffMaxMs: 60_000,
  devicePauseMs: 5 * 60_000,
};

const NUMBER_EVENTS = new Set(['intercom.numberCreated', 'intercom.numberUpdated', 'intercom.numberDeleted']);
const DEVICE_EVENTS = new Set(['device.placementChanged', 'device.adopted', 'device.adoptedKeepingOwn']);

interface Entry {
  onlineSince: number | null;
  dirty: boolean;
  dirtyAt: number;
  deep: boolean;
  nextDeepAt: number;
  nextAt: number;
  failures: number;
  /** Отказ класса a держится, пока желаемый хеш тот же. */
  stickyHash: string | null;
  error: string | null;
  running: Promise<void> | null;
}

/**
 * Справочник номеров на терминале (шаг 214). Людей не снимает и не пишет:
 * только `PhoneNumberRecords`. Повтор с тем же хешем терминал не трогает.
 * Глубокая сверка читает книгу и стирает чужие записи, даже если хеш сошёлся,
 * но строку хеша без изменения не переписывает.
 */
@Injectable()
export class IntercomPhonebookSync implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(IntercomPhonebookSync.name);
  private readonly entries = new Map<string, Entry>();
  private readonly work = new BackgroundWork();
  private unsubscribe: (() => void) | undefined;
  private pendingAll = false;
  private readonly pendingIds = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: IntercomPhonebookRepository,
    private readonly connections: DeviceConnections,
    private readonly clients: DeviceClients,
    private readonly lanes: DeviceLanes,
    private readonly domainEvents: DomainEventsService,
    @Inject(PHONEBOOK_SYNC_SETTINGS) private readonly settings: PhonebookSyncSettings,
    private readonly config: AppConfigService,
  ) {}

  onModuleInit(): void {
    // Домофония выключена (ADR-0052): правки номеров не копим — сверку и не зовут (`DeviceSupervisor`).
    if (!this.config.intercomEnabled) return;
    this.unsubscribe = this.domainEvents.on('audit.committed', ({ entries }) => this.note(entries));
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }

  /** Один тик надзирателя: что пора — стартует и сразу возвращается. */
  maintain(devices: readonly SupervisedDevice[], now: number = Date.now()): void {
    const ids = new Set(devices.map((device) => device.id));
    for (const id of this.entries.keys()) if (!ids.has(id)) this.entries.delete(id);

    const all = this.pendingAll;
    const pending = new Set(this.pendingIds);
    this.pendingAll = false;
    this.pendingIds.clear();

    for (const device of devices) {
      if (!isIntercomModel(device.catalogModel)) continue;
      const entry = this.entryOf(device.id);
      if (all || pending.has(device.id)) {
        entry.dirty = true;
        entry.dirtyAt = now;
      }
      const since = fetchable(device) ? this.connections.onlineSince(device.id) : null;
      if (since === null) {
        entry.onlineSince = null;
        continue;
      }
      if (entry.onlineSince !== since) {
        entry.onlineSince = since;
        entry.deep = true;
      }
      if (entry.running) continue;
      const dueDeep = entry.deep || now >= entry.nextDeepAt;
      const dueDirty = entry.dirty && now >= entry.dirtyAt + this.settings.debounceMs;
      const dueRetry = entry.failures > 0 && now >= entry.nextAt;
      if (!dueDeep && !dueDirty && !dueRetry) continue;
      this.start(device, entry, since, now);
    }
  }

  async whenIdle(): Promise<void> {
    for (;;) {
      const waits = [...this.entries.values()].flatMap((entry) => (entry.running ? [entry.running] : []));
      if (waits.length === 0) return;
      await Promise.allSettled(waits);
    }
  }

  shutdown(deadlineMs: number): Promise<boolean> {
    return this.work.stop({ deadlineMs });
  }

  /** Строка диагностики. Терминал не спрашиваем: хеш в базе против желаемого списка. */
  async lineOf(deviceId: string): Promise<{ matches: boolean; line: string }> {
    const error = this.entries.get(deviceId)?.error;
    if (error) return { matches: false, line: error };
    const desired = await this.repository.desired(this.prisma, deviceId);
    const applied = await this.repository.hashOf(this.prisma, deviceId);
    const hash = phonebookHash(desired);
    if (applied === hash) return { matches: true, line: UI_MESSAGES.intercom.phonebookMatches(desired.length) };
    if (applied === null) return { matches: false, line: UI_MESSAGES.intercom.phonebookUnchecked };
    return { matches: false, line: UI_MESSAGES.intercom.phonebookDiffers };
  }

  private note(entries: readonly AuditCommittedEntry[]): void {
    for (const entry of entries) {
      if (NUMBER_EVENTS.has(entry.type)) this.pendingAll = true;
      else if (DEVICE_EVENTS.has(entry.type)) {
        if (entry.deviceId) this.pendingIds.add(entry.deviceId);
        else this.pendingAll = true;
      }
    }
  }

  private start(device: SupervisedDevice, entry: Entry, onlineSince: number, now: number): void {
    const deep = entry.deep || now >= entry.nextDeepAt;
    entry.dirty = false;
    entry.deep = false;
    const started = this.work.run(() => this.pass(device, entry, onlineSince, deep, now));
    if (!started) return;
    const running = started.finally(() => {
      if (entry.running === running) entry.running = null;
    });
    entry.running = running;
  }

  private async pass(device: SupervisedDevice, entry: Entry, onlineSince: number, deep: boolean, now: number): Promise<void> {
    let desired: PhonebookRecord[];
    try {
      desired = await this.repository.desired(this.prisma, device.id);
    } catch (error) {
      this.logger.error(`Device ${device.id}: phonebook desired failed`, error instanceof Error ? error.stack : undefined);
      entry.dirty = true;
      entry.nextAt = Date.now() + this.settings.backoffInitialMs;
      entry.failures = Math.max(entry.failures, 1);
      return;
    }
    const hash = phonebookHash(desired);
    if (entry.stickyHash === hash && !deep) return;

    let applied: string | null;
    try {
      applied = await this.repository.hashOf(this.prisma, device.id);
    } catch (error) {
      this.logger.error(`Device ${device.id}: phonebook hash failed`, error instanceof Error ? error.stack : undefined);
      entry.dirty = true;
      entry.failures = Math.max(entry.failures, 1);
      entry.nextAt = Date.now() + this.settings.backoffInitialMs;
      return;
    }

    if (!deep && applied === hash) {
      entry.failures = 0;
      entry.stickyHash = null;
      entry.error = null;
      return;
    }

    if (this.connections.onlineSince(device.id) !== onlineSince) return;
    let client: IsapiClient;
    try {
      client = this.clients.clientOf(device);
    } catch {
      return;
    }
    const lane = this.lanes.laneOf(device.id);
    try {
      const actual = await this.readBook(client, lane, onlineSince, device.id);
      if (actual === null) {
        // Прошивка без справочника — не ошибка и не повод писать хеш.
        entry.failures = 0;
        entry.error = null;
        if (deep) entry.nextDeepAt = Date.now() + this.settings.deepIntervalMs;
        return;
      }
      const diff = diffPhonebook(desired, actual);
      for (const record of diff.create) {
        await this.write(client, lane, onlineSince, device.id, 'POST', `${PHONEBOOK_COLLECTION_PATH}?format=json`, phoneRecordBody(record));
      }
      for (const change of diff.update) {
        await this.write(
          client,
          lane,
          onlineSince,
          device.id,
          'PUT',
          `${PHONEBOOK_COLLECTION_PATH}/${encodeURIComponent(change.id)}?format=json`,
          phoneRecordBody(change.record),
        );
      }
      for (const id of diff.remove) {
        await this.remove(client, lane, onlineSince, device.id, id);
      }
      const wrote = await this.repository.save(this.prisma, device.id, hash, new Date());
      entry.failures = 0;
      entry.stickyHash = null;
      entry.error = null;
      entry.nextAt = 0;
      if (deep) entry.nextDeepAt = Date.now() + this.settings.deepIntervalMs;
      if (wrote) this.logger.log(`Device ${device.id}: phonebook applied (${desired.length})`);
    } catch (error) {
      if (error instanceof StopPass) return;
      await this.fail(device, entry, hash, error);
    }
  }

  private async readBook(
    client: IsapiClient,
    lane: ReturnType<DeviceLanes['laneOf']>,
    onlineSince: number,
    deviceId: string,
  ): Promise<TerminalPhonebookRecord[] | null> {
    const searchID = randomUUID();
    const records: TerminalPhonebookRecord[] = [];
    let position = 0;
    for (let page = 0; page < 100; page++) {
      if (this.connections.onlineSince(deviceId) !== onlineSince) throw new StopPass();
      let response: Awaited<ReturnType<IsapiClient['request']>>;
      try {
        response = await lane.run('apply', ({ signal }) =>
          client.request({
            method: 'POST',
            path: `${PHONEBOOK_COLLECTION_PATH}/phoneSearch?format=json`,
            body: phoneSearchBody(searchID, position),
            contentType: 'application/json',
            signal,
          }),
        );
      } catch (error) {
        if (error instanceof IsapiError && error.kind === 'status' && error.httpStatus === 404) return null;
        throw error;
      }
      const parsed = parsePhoneSearch(response.json());
      records.push(...parsed.records);
      if (parsed.status !== 'MORE') return records;
      position += parsed.records.length > 0 ? parsed.records.length : PHONEBOOK_PAGE_SIZE;
    }
    return records;
  }

  private async write(
    client: IsapiClient,
    lane: ReturnType<DeviceLanes['laneOf']>,
    onlineSince: number,
    deviceId: string,
    method: 'POST' | 'PUT',
    path: string,
    body: string,
  ): Promise<void> {
    if (this.connections.onlineSince(deviceId) !== onlineSince) throw new StopPass();
    await lane.run('apply', ({ signal }) => client.request({ method, path, body, contentType: 'application/json', signal }));
  }

  private async remove(
    client: IsapiClient,
    lane: ReturnType<DeviceLanes['laneOf']>,
    onlineSince: number,
    deviceId: string,
    id: string,
  ): Promise<void> {
    if (this.connections.onlineSince(deviceId) !== onlineSince) throw new StopPass();
    try {
      await lane.run('apply', ({ signal }) =>
        client.request({
          method: 'DELETE',
          path: `${PHONEBOOK_COLLECTION_PATH}/${encodeURIComponent(id)}?format=json`,
          signal,
        }),
      );
    } catch (error) {
      // Запись уже исчезла — для нас это сделано.
      if (error instanceof IsapiError && error.kind === 'status' && error.httpStatus === 404) return;
      throw error;
    }
  }

  private async fail(device: SupervisedDevice, entry: Entry, hash: string, error: unknown): Promise<void> {
    if (error instanceof IsapiError && error.kind === 'aborted' && this.work.isStopped) return;
    const message = formatErrorMessage('intercom.phonebookNotApplied', { name: device.name, deviceId: device.id });
    entry.error = message;
    if (!(error instanceof IsapiError)) {
      this.logger.error(`Device ${device.id}: phonebook failed`, error instanceof Error ? error.stack : undefined);
      entry.dirty = true;
      entry.failures = Math.max(entry.failures, 1);
      entry.nextAt = Date.now() + this.settings.backoffInitialMs;
      return;
    }
    const action = failureAction(error);
    if (action.kind === 'stop') {
      await this.connections.recordAuthFailure(device);
      return;
    }
    if (action.kind === 'person' && action.errorClass === 'data') {
      entry.stickyHash = hash;
      this.logger.warn(`Device ${device.id}: phonebook not applied (data)`);
      return;
    }
    if (action.kind === 'pause') {
      entry.failures = 1;
      entry.nextAt = Date.now() + this.settings.devicePauseMs;
      this.logger.warn(`Device ${device.id}: phonebook not applied (device)`);
      return;
    }
    entry.failures += 1;
    entry.nextAt =
      Date.now() +
      syncBackoffMs(entry.failures, {
        ...DEFAULT_SYNC_EXECUTOR_SETTINGS,
        backoffInitialMs: this.settings.backoffInitialMs,
        backoffMaxMs: this.settings.backoffMaxMs,
      });
    entry.dirty = true;
    this.logger.warn(`Device ${device.id}: phonebook not applied (retry ${entry.failures})`);
  }

  private entryOf(deviceId: string): Entry {
    let entry = this.entries.get(deviceId);
    if (!entry) {
      entry = {
        onlineSince: null,
        dirty: false,
        dirtyAt: 0,
        deep: false,
        nextDeepAt: 0,
        nextAt: 0,
        failures: 0,
        stickyHash: null,
        error: null,
        running: null,
      };
      this.entries.set(deviceId, entry);
    }
    return entry;
  }
}

/** Связь оборвалась посреди прохода — хеш не пишем, следующий тик начнёт сначала. */
class StopPass extends Error {
  constructor() {
    super('phonebook pass stopped');
  }
}
