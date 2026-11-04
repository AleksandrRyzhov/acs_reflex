import { findCatalogModel } from '@reflex/shared';

/**
 * Имена «откуда» списком. Больше — счётчиками: примеры шага 212 —
 * «Цех, Главный вход» (два имени) и «2 терминала, 1 зона» (три пункта).
 */
export const ORIGIN_NAME_LIMIT = 2;

/** Сколько имён адресатов показываем до «и ещё N». */
export const RECIPIENT_NAME_LIMIT = 3;

export interface ReceivingTerminal {
  id: string;
  /** Зона двери; null — терминал не размещён. */
  territoryId: number | null;
}

export interface NumberReach {
  allTerminals: boolean;
  deviceIds: readonly string[];
  territoryIds: readonly number[];
}

/**
 * Сколько терминалов получат номер. Те же правила, что
 * `receivingTerminalCountsSql`: все, либо выбранный терминал, либо терминал
 * выбранной зоны. Повтор (и в списке, и в зоне) — один раз.
 * Без размещения — только «все» или явный выбор.
 */
export function countReceivingTerminals(terminals: readonly ReceivingTerminal[], reach: NumberReach): number {
  if (reach.allTerminals) return terminals.length;
  const devices = new Set(reach.deviceIds);
  const zones = new Set(reach.territoryIds);
  let count = 0;
  for (const terminal of terminals) {
    if (devices.has(terminal.id) || (terminal.territoryId !== null && zones.has(terminal.territoryId))) count += 1;
  }
  return count;
}

/** Вид «терминал» из справочника устройств: контроллер номер не получает. */
export function isFaceTerminal(catalogModel: string): boolean {
  return findCatalogModel(catalogModel)?.kind === 'faceTerminal';
}

export interface OriginParts {
  allTerminals: boolean;
  territoryNames: readonly string[];
  deviceNames: readonly string[];
}

export type OriginSummary =
  | { kind: 'all' }
  | { kind: 'names'; names: readonly string[] }
  | { kind: 'counts'; terminals: number; zones: number };

/** Как показать колонку «Откуда»: все, коротким списком имён или счётчиками. */
export function summarizeOrigin(parts: OriginParts): OriginSummary {
  if (parts.allTerminals) return { kind: 'all' };
  const names = [...parts.territoryNames, ...parts.deviceNames];
  if (names.length <= ORIGIN_NAME_LIMIT) return { kind: 'names', names };
  return { kind: 'counts', terminals: parts.deviceNames.length, zones: parts.territoryNames.length };
}

/** Как сервер: по числовому значению, при равенстве — по строке. */
export function compareIntercomNumbers(left: string, right: string): number {
  return Number(left) - Number(right) || left.localeCompare(right, 'ru');
}
