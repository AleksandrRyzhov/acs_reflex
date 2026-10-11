import { Inject, Injectable, Logger } from '@nestjs/common';
import { ThrottledLog } from '../../../common/logging/throttled-log';
import {
  formatErrorMessage,
  type DeviceSettingsReading,
  type DeviceFaceDistance,
  type DeviceLanguage,
  type DeviceSettingsTerminalStatus,
  type DeviceVerifyMode,
  type DoorContactType,
  type ErrorCode,
} from '@reflex/shared';
import { BackgroundWork } from '../../../common/lifecycle/background-work';
import { addressOf, DeviceClients } from '../connection/device-clients';
import { EXPECTED_DOWNTIME_MS } from '../connection/device-connection.constants';
import { DeviceConnections } from '../connection/device-connections';
import { toDeviceException } from '../connection/device-errors';
import type { RuntimeDevice, SupervisedDevice } from '../devices.repository';
import { fetchable } from '../events/device-events';
import type { IsapiClient } from '../isapi/isapi-client';
import { IsapiError } from '../isapi/isapi-errors';
import { DeviceLanes } from '../runtime/device-lanes';
import { recognitionOfRow, SETTINGS_DOOR_NO } from './device-settings.repository';
import { readRecognition } from './recognition-settings';
import {
  cardSettingsResources,
  planJsonListResource,
  planJsonResource,
  planXmlResource,
  readAcsCfg,
  readCardReader,
  readDoorParam,
  readFaceCompare,
  readLanguage,
  readLockType,
  settingsResources,
  SETTINGS_PATHS,
  type SettingsResource,
  type WantedTerminalSettings,
} from './terminal-settings';

export type DeviceSettingsTiming = {
  /** Brought again this often while online — someone may change it at the terminal (plan: hourly). */
  recheckMs: number;
  /** After a failure. */
  retryMs: number;
};

export const DEVICE_SETTINGS_TIMING = Symbol('DEVICE_SETTINGS_TIMING');

export const DEFAULT_DEVICE_SETTINGS_TIMING: DeviceSettingsTiming = {
  recheckMs: 60 * 60_000,
  retryMs: 60_000,
};

type StatusError = { code: ErrorCode; params: Record<string, string> };

type Entry = {
  /** `onlineSince:wanted` the terminal was last brought to (or tried). */
  target: string | null;
  nextAt: number;
  running: Promise<void> | null;
  checkedAt: number | null;
  writtenAt: number | null;
  error: StatusError | null;
  /** A failure streak is logged once. */
  failing: boolean;
  /** Подключение (`onlineSince`), на котором настройки карт уже выставлены: следующее — только после переподключения. */
  cardsFor: number | null;
};

/** The settings rows of a device as the terminal should have them. */
export function wantedSettingsOf(device: SupervisedDevice): WantedTerminalSettings {
  // CHECKs keep the text columns to the shared lists.
  return {
    showName: device.settings?.showName ?? null,
    verifyMode: (device.settings?.verifyMode ?? null) as DeviceVerifyMode | null,
    language: (device.settings?.language ?? null) as DeviceLanguage | null,
    faceDistance: (device.settings?.faceDistance ?? null) as DeviceFaceDistance | null,
    doors: device.doorSettings.map((door) => ({
      doorNo: door.doorNo,
      openDuration: door.openDuration,
      alarmTimeout: door.alarmTimeout,
      doorSensor: door.doorSensor as DoorContactType | null,
      exitButton: door.exitButton as DoorContactType | null,
      lock: door.lockContact as DoorContactType | null,
    })),
    recognition: recognitionOfRow(device.settings),
  };
}

/**
 * Door and terminal parameters on the terminals (step 121; stage2 plan,
 * «Настройки»): on each connection, when the settings change and hourly,
 * every resource with a managed field is read, compared and — only when it
 * differs — written back whole (terminal-settings.ts). Nothing managed —
 * the terminal is not even read.
 *
 * Only adopted devices, as for events and passage photos: settings change on
 * a terminal only when the operator chose them in our UI (the customer's
 * decision, step 102), and a terminal not yet adopted is not ours.
 *
 * A changed setting reaches the terminal on the next tick: the supervisor
 * reads the settings with the devices, the target here includes them. No
 * call from the service (CLAUDE.md, «Устройства», п. 3), no database here.
 *
 * Every exchange goes through the device's lane at the `settings` priority,
 * outside a transaction; the read and the write of one object are ONE lane
 * task, so the passage photos' writer of `AcsCfg` cannot slip between them.
 * Bodies are never logged: `Door/param` carries the terminal's passwords.
 */
@Injectable()
export class DeviceTerminalSettings {
  private readonly logger = new Logger(DeviceTerminalSettings.name);
  /** Lines that repeat per round or tick (step 125). */
  private readonly throttled = new ThrottledLog(this.logger);
  private readonly entries = new Map<string, Entry>();
  private readonly work = new BackgroundWork();

  constructor(
    private readonly connections: DeviceConnections,
    private readonly clients: DeviceClients,
    private readonly lanes: DeviceLanes,
    @Inject(DEVICE_SETTINGS_TIMING) private readonly timing: DeviceSettingsTiming,
  ) {}

  /** One supervisor tick: starts what is due and returns at once. */
  maintain(devices: readonly SupervisedDevice[], now: number = Date.now()): void {
    const ids = new Set(devices.map((device) => device.id));
    for (const id of this.entries.keys()) if (!ids.has(id)) this.entries.delete(id);

    for (const device of devices) {
      const entry = this.entryOf(device.id);
      const resources = settingsResources(wantedSettingsOf(device));
      const onlineSince = fetchable(device) ? this.connections.onlineSince(device.id) : null;
      if (onlineSince === null || resources.length === 0) {
        // Brought again on the next connection or choice; nothing managed — no error to show.
        entry.target = null;
        if (resources.length === 0) entry.error = null;
        continue;
      }
      const target = `${onlineSince}:${JSON.stringify(resources)}`;
      if (entry.target !== target) {
        entry.target = target;
        entry.nextAt = 0;
      }
      if (entry.running || now < entry.nextAt) continue;
      this.start(entry, () => this.bringTerminal(device, entry, resources, onlineSince));
    }
  }

  statusOf(deviceId: string): DeviceSettingsTerminalStatus {
    const entry = this.entries.get(deviceId);
    return {
      checkedAt: entry?.checkedAt == null ? null : new Date(entry.checkedAt).toISOString(),
      writtenAt: entry?.writtenAt == null ? null : new Date(entry.writtenAt).toISOString(),
      error:
        entry?.error == null
          ? null
          : { code: entry.error.code, message: formatErrorMessage(entry.error.code, entry.error.params) },
    };
  }

  /**
   * The settings as the terminal has them now — the device page shows these,
   * not the database. One lane task, eight GETs. An object the terminal
   * refuses with a status (no such resource on this firmware) reads as
   * `null` fields; anything else — the line, the password — fails the read.
   * Throws IsapiError: the caller maps it for the operator.
   */
  async read(device: RuntimeDevice): Promise<DeviceSettingsReading['values']> {
    const client = this.clients.clientOf(device);
    return this.lanes.laneOf(device.id).run('settings', async ({ signal }) => {
      const get = async <T>(path: string, parse: (response: Awaited<ReturnType<IsapiClient['request']>>) => T): Promise<T | null> => {
        try {
          return parse(await client.request({ method: 'GET', path, signal }));
        } catch (error) {
          if (error instanceof IsapiError && error.kind === 'status') return null;
          throw error;
        }
      };
      const acsBody = await get(SETTINGS_PATHS.acsCfg, (response) => response.json());
      const cardReaderBody = await get(SETTINGS_PATHS.cardReader, (response) => response.json());
      const door = await get(SETTINGS_PATHS.door(SETTINGS_DOOR_NO), (response) => readDoorParam(response.xml()));
      const language = await get(SETTINGS_PATHS.language, (response) => readLanguage(response.xml()));
      const lock = await get(SETTINGS_PATHS.lockType(SETTINGS_DOOR_NO), (response) => readLockType(response.json()));
      const faceCompare = await get(SETTINGS_PATHS.faceCompare, (response) => response.xml());
      const identityTerminal = await get(SETTINGS_PATHS.identityTerminal, (response) => response.xml());
      const maskDetection = await get(SETTINGS_PATHS.maskDetection, (response) => response.json());
      const acs = readAcsCfg(acsBody);
      return {
        showName: acs.showName,
        verifyMode: readCardReader(cardReaderBody),
        language,
        faceDistance: faceCompare === null ? null : readFaceCompare(faceCompare),
        ...readRecognition({ cardReader: cardReaderBody, acsCfg: acsBody, maskDetection, faceCompare, identityTerminal }),
        door: { ...(door ?? { openDuration: null, alarmTimeout: null, doorSensor: null, exitButton: null }), lock },
        passagePhotos: acs.passagePhotos,
      };
    });
  }

  /**
   * The operator's save, now: each resource read, compared and written whole
   * if it differs — as the hourly check does. Returns the fields the terminal
   * did not have (the rest of their objects is still written). Throws
   * IsapiError: the caller maps it for the operator.
   */
  async apply(device: RuntimeDevice, resources: readonly SettingsResource[]): Promise<{ unsupported: string[] }> {
    const client = this.clients.clientOf(device);
    const lane = this.lanes.laneOf(device.id);
    const entry = this.entryOf(device.id);
    const unsupported: string[] = [];
    for (const resource of resources) {
      const outcome = await lane.run('settings', ({ signal }) => this.bringResource(client, resource, signal));
      unsupported.push(...outcome.unsupported);
      if (!outcome.wrote) continue;
      entry.writtenAt = Date.now();
      this.logger.log(`Device ${device.id}: ${pathOf(resource)} written by the operator (${fieldNames(resource)})`);
      if (outcome.rebootRequired) this.connections.expectDowntime(device.id, Date.now() + EXPECTED_DOWNTIME_MS);
    }
    entry.checkedAt = Date.now();
    if (unsupported.length === 0) {
      entry.error = null;
      entry.failing = false;
    }
    return { unsupported };
  }

  /** Terminal settings in flight (tests). */
  async whenIdle(): Promise<void> {
    for (;;) {
      const waits = [...this.entries.values()].flatMap((entry) => (entry.running ? [entry.running] : []));
      if (waits.length === 0) return;
      await Promise.allSettled(waits);
    }
  }

  /** Waits for the work in flight, at most `deadlineMs` (DeviceSupervisor shutdown). */
  shutdown(deadlineMs: number): Promise<boolean> {
    return this.work.stop({ deadlineMs });
  }

  private start(entry: Entry, job: () => Promise<void>): void {
    const started = this.work.run(async () => {
      try {
        await job();
      } catch (error) {
        // Not the device (handled in bringTerminal): the database, recording a refused password.
        this.throttled.error('job', 'Terminal settings failed', error instanceof Error ? error.stack : String(error));
        entry.nextAt = Date.now() + this.timing.retryMs;
      }
    });
    if (!started) return;
    const running = started.finally(() => {
      if (entry.running === running) entry.running = null;
    });
    entry.running = running;
  }

  private async bringTerminal(
    device: SupervisedDevice,
    entry: Entry,
    settings: readonly SettingsResource[],
    onlineSince: number,
  ): Promise<void> {
    // Карты — раз на подключение (принятие, переподключение), не каждый час.
    const resources = entry.cardsFor === onlineSince ? settings : [...settings, ...cardSettingsResources()];
    let client: IsapiClient;
    try {
      client = this.clients.clientOf(device);
    } catch {
      // Password under another PIN_MASTER_KEY: DeviceConnections reports it.
      return;
    }
    const lane = this.lanes.laneOf(device.id);
    const unsupported: string[] = [];
    let wrote = false;
    try {
      for (const resource of resources) {
        // Between resources the connection may be gone or quarantined (another
        // terminal at the address): not a request more — and no writes into a
        // stranger. The next connection brings everything again.
        if (this.connections.onlineSince(device.id) !== onlineSince) return;
        const outcome = await lane.run('settings', ({ signal }) => this.bringResource(client, resource, signal));
        unsupported.push(...outcome.unsupported);
        if (!outcome.wrote) continue;
        wrote = true;
        // Field names only: never values — they sit next to the terminal's passwords.
        this.logger.log(`Device ${device.id}: ${pathOf(resource)} written (${fieldNames(resource)})`);
        if (outcome.rebootRequired) {
          // Our own write takes the terminal off the line: not an accident (plan, «Ожидаемый простой»).
          this.connections.expectDowntime(device.id, Date.now() + EXPECTED_DOWNTIME_MS);
        }
      }
    } catch (error) {
      if (!(error instanceof IsapiError)) throw error;
      // Shutdown cut the request: nothing is known.
      if (error.kind === 'aborted' && this.work.isStopped) return;
      if (error.kind === 'authFailed') {
        // One refusal stops every client of the device; whoever got it records it (ADR-0012).
        await this.connections.recordAuthFailure(device);
        return;
      }
      if (wrote) entry.writtenAt = Date.now();
      entry.nextAt = Date.now() + this.timing.retryMs;
      const reason = toDeviceException(error, { id: device.id, name: device.name, address: addressOf(device) });
      this.fail(device, entry, { code: reason.code, params: stringParams(reason.params) });
      return;
    }

    const now = Date.now();
    entry.cardsFor = onlineSince;
    entry.checkedAt = now;
    if (wrote) entry.writtenAt = now;
    // Unsupported fields are not retried sooner: only a new firmware (a new connection) changes that.
    entry.nextAt = now + this.timing.recheckMs;
    if (unsupported.length > 0) {
      this.fail(device, entry, { code: 'device.notSupported', params: { name: device.name, deviceId: device.id } });
      return;
    }
    if (entry.failing) this.logger.log(`Device ${device.id}: terminal settings applied again`);
    entry.failing = false;
    entry.error = null;
  }

  /** GET, compare, PUT the whole object if needed — inside one lane task. */
  private async bringResource(
    client: IsapiClient,
    resource: SettingsResource,
    signal: AbortSignal,
  ): Promise<{ wrote: boolean; rebootRequired: boolean; unsupported: string[] }> {
    let current: Awaited<ReturnType<IsapiClient['request']>>;
    try {
      current = await client.request({ method: 'GET', path: resource.path, signal });
    } catch (error) {
      // Объекта нет у этой прошивки — постоянную настройку просто не держим.
      if (resource.optional && error instanceof IsapiError && error.kind === 'status') {
        return { wrote: false, rebootRequired: false, unsupported: [] };
      }
      throw error;
    }
    const plan =
      resource.format === 'json'
        ? planJsonResource(current.json(), resource.root, resource.fields, resource.optionalFields)
        : resource.format === 'jsonList'
          ? planJsonListResource(current.json(), resource)
          : planXmlResource(current.xml(), resource.fields, resource.optionalFields);
    if (plan.update === null) return { wrote: false, rebootRequired: false, unsupported: plan.unsupported };
    const written = await client.request({
      method: 'PUT',
      path: resource.path,
      body: plan.update,
      ...(resource.format !== 'xml' && { contentType: 'application/json' }),
      signal,
    });
    return { wrote: true, rebootRequired: written.rebootRequired, unsupported: plan.unsupported };
  }

  private fail(device: SupervisedDevice, entry: Entry, error: StatusError): void {
    entry.error = error;
    if (!entry.failing) this.logger.warn(`Device ${device.id}: terminal settings not applied (${error.code})`);
    entry.failing = true;
  }

  private entryOf(deviceId: string): Entry {
    let entry = this.entries.get(deviceId);
    if (!entry) {
      entry = {
        target: null,
        nextAt: 0,
        running: null,
        checkedAt: null,
        writtenAt: null,
        error: null,
        failing: false,
        cardsFor: null,
      };
      this.entries.set(deviceId, entry);
    }
    return entry;
  }
}

/** Path without query — safe for logs. */
function pathOf(resource: SettingsResource): string {
  return resource.path.split('?')[0]!;
}

function stringParams(params: Readonly<Record<string, unknown>> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(params ?? {})) out[key] = String(value);
  return out;
}

/** Имена управляемых полей для лога — без значений: рядом с ними пароли терминала. */
function fieldNames(resource: SettingsResource): string {
  return [...Object.keys(resource.fields), ...Object.keys(resource.optionalFields ?? {})].join(', ');
}
