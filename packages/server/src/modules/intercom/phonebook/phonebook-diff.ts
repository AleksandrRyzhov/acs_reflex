import { createHash } from 'node:crypto';

/**
 * Справочник терминала (шаг 214, Д13). В запросе телефоны — `PhoneNumbers`,
 * в ответе поиска — `phoneNumbers`. Порядок телефонов на сверку не влияет.
 * Одна запись — один запрос; страница поиска — 30 (С9).
 */

export const PHONEBOOK_COLLECTION_PATH = '/ISAPI/VideoIntercom/PhoneNumberRecords';
export const PHONEBOOK_PAGE_SIZE = 30;

export interface PhonebookRecord {
  roomNo: string;
  phoneNumbers: string[];
}

export interface TerminalPhonebookRecord extends PhonebookRecord {
  id: string;
}

export interface PhonebookDiff {
  create: PhonebookRecord[];
  update: Array<{ id: string; record: PhonebookRecord }>;
  remove: string[];
}

/** Канонический вид: комнаты по возрастанию, телефоны по алфавиту. Получателей в хеше нет. */
export function phonebookHash(records: readonly PhonebookRecord[]): string {
  const canonical = records
    .map((record) => ({ roomNo: record.roomNo, phoneNumbers: [...record.phoneNumbers].sort() }))
    .sort((left, right) => (left.roomNo < right.roomNo ? -1 : left.roomNo > right.roomNo ? 1 : 0));
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export function phoneRecordBody(record: PhonebookRecord): string {
  return JSON.stringify({
    PhoneNumberRecord: {
      roomNo: record.roomNo,
      PhoneNumbers: record.phoneNumbers.map((phoneNumber) => ({ phoneNumber })),
    },
  });
}

export function phoneSearchBody(searchID: string, searchResultPosition: number): string {
  return JSON.stringify({
    PhoneSearchDescription: { searchID, maxResults: PHONEBOOK_PAGE_SIZE, searchResultPosition },
  });
}

/** Список телефонов: и `PhoneNumbers`, и `phoneNumbers`. */
export function readPhoneNumbers(raw: unknown): string[] {
  if (typeof raw !== 'object' || raw === null) return [];
  const record = raw as { PhoneNumbers?: unknown; phoneNumbers?: unknown };
  const list = record.PhoneNumbers ?? record.phoneNumbers;
  if (!Array.isArray(list)) return [];
  const phones: string[] = [];
  for (const item of list) {
    if (typeof item === 'string' && item !== '') phones.push(item);
    else if (typeof item === 'object' && item !== null && 'phoneNumber' in item) {
      const phone = String((item as { phoneNumber: unknown }).phoneNumber);
      if (phone !== '') phones.push(phone);
    }
  }
  return phones;
}

export function parsePhoneSearch(body: unknown): { status: string; records: TerminalPhonebookRecord[] } {
  const root =
    typeof body === 'object' && body !== null && 'PhoneSearchResult' in body
      ? (body as { PhoneSearchResult: unknown }).PhoneSearchResult
      : body;
  if (typeof root !== 'object' || root === null) return { status: '', records: [] };
  const result = root as { responseStatusStrg?: unknown; PhoneNumberRecords?: unknown };
  const status = typeof result.responseStatusStrg === 'string' ? result.responseStatusStrg : '';
  if (!Array.isArray(result.PhoneNumberRecords)) return { status, records: [] };
  const records: TerminalPhonebookRecord[] = [];
  for (const item of result.PhoneNumberRecords) {
    if (typeof item !== 'object' || item === null) continue;
    const row = item as { id?: unknown; roomNo?: unknown };
    const id = row.id === undefined || row.id === null ? '' : String(row.id);
    const roomNo = row.roomNo === undefined || row.roomNo === null ? '' : String(row.roomNo);
    if (id === '' || roomNo === '') continue;
    records.push({ id, roomNo, phoneNumbers: readPhoneNumbers(item) });
  }
  return { status, records };
}

/**
 * Чего нет — создать, чужие и лишние копии комнаты — удалить, другой набор
 * телефонов — записать поверх. Порядок телефонов разницей не считается.
 */
export function diffPhonebook(desired: readonly PhonebookRecord[], actual: readonly TerminalPhonebookRecord[]): PhonebookDiff {
  const wanted = new Map<string, PhonebookRecord>();
  for (const record of desired) wanted.set(record.roomNo, record);
  const byRoom = new Map<string, TerminalPhonebookRecord[]>();
  for (const record of actual) {
    const list = byRoom.get(record.roomNo) ?? [];
    list.push(record);
    byRoom.set(record.roomNo, list);
  }

  const create: PhonebookRecord[] = [];
  const update: PhonebookDiff['update'] = [];
  const remove: string[] = [];
  for (const [roomNo, record] of wanted) {
    const found = byRoom.get(roomNo);
    if (!found || found.length === 0) {
      create.push(record);
      continue;
    }
    const [keep, ...extra] = found;
    if (keep && phoneKey(keep.phoneNumbers) !== phoneKey(record.phoneNumbers)) {
      update.push({ id: keep.id, record });
    }
    for (const row of extra) remove.push(row.id);
    byRoom.delete(roomNo);
  }
  for (const rows of byRoom.values()) for (const row of rows) remove.push(row.id);
  return { create, update, remove };
}

function phoneKey(phones: readonly string[]): string {
  return [...phones].sort().join('\n');
}
