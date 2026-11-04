import { serializeXml, XmlElement } from '../../devices/isapi/xml';

/**
 * SIP-сервер 1 и приоритет вызова (шаг 214). Формат — только образцы
 * `docs/iflow/recon/F-KD-3323PMC-V4.48.40`: `intercom/read/sip-1.xml`,
 * `intercom/read/callPriority.json`. Пароль в GET терминал не отдаёт.
 */

/** `PUT /ISAPI/System/Network/SIP/1`, XML, как в разведке 210. */
export const SIP_SETTINGS_PATH = '/ISAPI/System/Network/SIP/1';

/** `GET/PUT /ISAPI/VideoIntercom/callPriority?format=json`. */
export const CALL_PRIORITY_PATH = '/ISAPI/VideoIntercom/callPriority?format=json';

/**
 * `expires` в минутах (С8: 60 → SIP Expires 3600). 60 — как в образце sip-1.xml,
 * верх диапазона capabilities (15–99). Здоровье «нет регистрации» — 2× этого срока.
 */
export const SIP_EXPIRES_MINUTES = 60;

export const SIP_REGISTRATION_GRACE_MS = 2 * SIP_EXPIRES_MINUTES * 60_000;

/** Латиница, цифры и пробел — предел `displayName` 32 символа (capabilities SIP/1). Иначе `reflex`. */
const DISPLAY_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,31}$/;

export function sipDisplayName(name: string): string {
  const trimmed = name.trim();
  return DISPLAY_NAME.test(trimmed) ? trimmed : 'reflex';
}

export interface SipDesired {
  registrar: string;
  port: number;
  username: string;
  password: string;
  displayName: string;
}

/**
 * Приоритет по умолчанию (С5: VoIP первым не ставим). `platform`+`indoor` — 0,
 * `VoIP` — 1, пустая группа — 2, таймаут 60. Вложенность `targets.unitType` — как в образце.
 */
export const CALL_PRIORITY = {
  CallPriority: {
    Priorities: [
      { targets: { unitType: ['platform', 'indoor'] }, priority: 0, timeout: 60 },
      { targets: { unitType: ['VoIP'] }, priority: 1, timeout: 60 },
      { targets: { unitType: [] }, priority: 2, timeout: 60 },
    ],
  },
} as const;

/** `null` — объект тот, что нужен, писать нечего. Иначе всё тело целиком. */
export function planCallPriority(current: unknown): string | null {
  if (sameCallPriority(current)) return null;
  return JSON.stringify(CALL_PRIORITY);
}

function sameCallPriority(current: unknown): boolean {
  const wanted = priorityKeys(CALL_PRIORITY);
  const got = priorityKeys(current);
  if (wanted === null || got === null || got.length !== wanted.length) return false;
  const rest = new Set(got);
  return wanted.every((key) => rest.delete(key)) && rest.size === 0;
}

function priorityKeys(body: unknown): string[] | null {
  if (typeof body !== 'object' || body === null) return null;
  const priorities = (body as { CallPriority?: { Priorities?: unknown } }).CallPriority?.Priorities;
  if (!Array.isArray(priorities)) return null;
  const keys: string[] = [];
  for (const item of priorities) {
    if (typeof item !== 'object' || item === null) return null;
    const row = item as { targets?: { unitType?: unknown }; priority?: unknown; timeout?: unknown };
    if (!Array.isArray(row.targets?.unitType)) return null;
    if (typeof row.priority !== 'number' || typeof row.timeout !== 'number') return null;
    const types = row.targets.unitType.map((type) => String(type)).sort();
    keys.push(`${types.join(',')}|${row.priority}|${row.timeout}`);
  }
  return keys;
}

/**
 * Сверка SIP/1 без пароля: терминал его не возвращает. `null` — поля сошлись,
 * PUT не нужен. Нет `Standard` — прошивка без объекта, тоже без записи.
 * Пароль попадает в тело только когда писать уже решено.
 */
export function planSip(current: XmlElement, desired: SipDesired): string | null {
  const standard = current.child('Standard');
  if (!standard) return null;
  const fields: Readonly<Record<string, string>> = {
    enabled: 'true',
    registrar: desired.registrar,
    registrarPort: String(desired.port),
    proxy: desired.registrar,
    proxyPort: String(desired.port),
    userName: desired.username,
    authID: desired.username,
    displayName: desired.displayName,
    expires: String(SIP_EXPIRES_MINUTES),
  };
  let changed = false;
  for (const [name, value] of Object.entries(fields)) {
    const child = standard.child(name);
    if (!child || child.text.trim() !== value) {
      changed = true;
      break;
    }
  }
  if (!changed) return null;
  for (const [name, value] of Object.entries(fields)) ensureChild(standard, name).setText(value);
  ensureChild(standard, 'password').setText(desired.password);
  return serializeXml(current);
}

function ensureChild(parent: XmlElement, name: string): XmlElement {
  const found = parent.child(name);
  if (found) return found;
  const created = new XmlElement(name);
  parent.children.push(created);
  return created;
}
