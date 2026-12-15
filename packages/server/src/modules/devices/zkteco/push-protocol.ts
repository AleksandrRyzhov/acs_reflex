/**
 * Текстовый протокол ZKTeco AC Terminal Push (V1.3 / Push V3.x).
 * Тела и SN не логируются снаружи этого модуля (AGENTS.md, устройства).
 */

const HT = '\t';
const LF = '\n';

export type PushServerOptions = {
  registryCode: string;
  sessionId: string;
  serverVersion?: string;
  serverName?: string;
  pushProtVer?: string;
  errorDelaySec?: number;
  /** Интервал опроса getrequest; 2 с — чтобы команды сверки/принятия не ждали десятки секунд. */
  requestDelaySec?: number;
  transTimes?: string;
  transIntervalMin?: number;
  transTables?: string;
  realtime?: 0 | 1;
  timeoutSec?: number;
};

/** Параметры сервера без registry=ok — ответ GET/POST /iclock/push (§7.5). */
export function buildPushServerOptions(input: PushServerOptions): string {
  const lines = [
    `ServerVersion=${input.serverVersion ?? 'Reflex 1.0'}`,
    `ServerName=${input.serverName ?? 'Reflex'}`,
    `PushVersion=${input.pushProtVer ?? '3.1.1'}`,
    `PushProtVer=${input.pushProtVer ?? '3.1.1'}`,
    `ErrorDelay=${input.errorDelaySec ?? 30}`,
    `RequestDelay=${input.requestDelaySec ?? 1}`,
    `TransTimes=${input.transTimes ?? '00:00;14:30'}`,
    `TransInterval=${input.transIntervalMin ?? 2}`,
    `TransTables=${input.transTables ?? 'UserTransaction'}`,
    `Realtime=${input.realtime ?? 1}`,
    `SessionID=${input.sessionId}`,
    `TimeoutSec=${input.timeoutSec ?? 10}`,
  ];
  return lines.join(LF);
}

/** Ответ «зарегистрирован» на GET /iclock/cdata?options=all. */
export function buildInitOptions(input: PushServerOptions): string {
  return ['registry=ok', `RegistryCode=${input.registryCode}`, buildPushServerOptions(input)].join(LF);
}

/** Строка команды к терминалу: `C:{id}:{body}`. */
export function formatPushCommand(cmdId: number, body: string): string {
  return `C:${cmdId}:${body}`;
}

export function encodeFields(fields: Record<string, string | number | null | undefined>): string {
  return Object.entries(fields)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${value === null ? '' : String(value)}`)
    .join(HT);
}

export function dataUpdate(table: string, fields: Record<string, string | number | null | undefined>): string {
  return `DATA UPDATE ${table} ${encodeFields(fields)}`;
}

export function dataDelete(table: string, cond: string): string {
  return `DATA DELETE ${table} ${cond}`;
}

/** Разбор тела rtlog / rtstate: строки `key=value` через TAB. */
export function parsePushRecords(body: string): Record<string, string>[] {
  const text = body.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (text === '') return [];
  return text.split('\n').flatMap((line) => {
    const trimmed = line.trim();
    if (trimmed === '') return [];
    const row: Record<string, string> = {};
    for (const part of trimmed.split(HT)) {
      const eq = part.indexOf('=');
      if (eq <= 0) continue;
      row[part.slice(0, eq).trim().toLowerCase()] = part.slice(eq + 1).trim();
    }
    return Object.keys(row).length > 0 ? [row] : [];
  });
}

/** Результат выполнения команды: `ID=…&return=…&CMD=…`. */
export function parseCommandResult(body: string): { id: number; returnCode: number; cmd: string } | null {
  const params = new URLSearchParams(body.replace(/\r?\n/g, '&').replace(/\t/g, '&'));
  const idRaw = params.get('ID') ?? params.get('id');
  const returnRaw = params.get('return') ?? params.get('Return');
  const cmd = params.get('CMD') ?? params.get('cmd') ?? '';
  if (idRaw === null || returnRaw === null) return null;
  const id = Number(idRaw);
  const returnCode = Number(returnRaw);
  if (!Number.isFinite(id) || !Number.isFinite(returnCode)) return null;
  return { id, returnCode, cmd };
}

export function controlDevice(hex: string): string {
  return `CONTROL DEVICE ${hex}`;
}

/** Открыть дверь 1 на N секунд (ADR-0053, CONTROL DEVICE 01…). */
export function controlOpenDoor(doorId = 1, seconds = 5): string {
  const door = doorId.toString(16).padStart(2, '0').toUpperCase();
  const time = Math.max(1, Math.min(255, seconds)).toString(16).padStart(2, '0').toUpperCase();
  return controlDevice(`01${door}01${time}`);
}

export function controlReboot(): string {
  return controlDevice('03000000');
}
