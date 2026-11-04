import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startFakeSipTerminal, type FakeSipTerminal } from './fake-sip-terminal';
import { parseXml, serializeXml, type XmlElement } from '../modules/devices/isapi/xml';
import type { FakeIsapiDevice, FakeIsapiRequest } from './fake-isapi-device';

const SAMPLES_DIR = join(import.meta.dir, '../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40');

const OK_XML = `<?xml version="1.0" encoding="UTF-8"?>
<ResponseStatus version="1.0" xmlns="http://www.hikvision.com/ver10/XMLSchema">
<statusCode>1</statusCode>
<statusString>OK</statusString>
<subStatusCode>ok</subStatusCode>
</ResponseStatus>
`;

const BAD_JSON = JSON.stringify({ statusCode: 6, statusString: 'Invalid Content', subStatusCode: 'badJsonContent' });

interface StoredRecord {
  id: string;
  roomNo: string;
  phones: string[];
}

/**
 * SIP/1, приоритет вызова и справочник номеров на фейковом терминале (шаг 214, Д13).
 * Регистрация на станции — только если registrar loopback: на чужой адрес UDP не шлём.
 * GET SIP/1 пароль не отдаёт, как живой терминал.
 */
export class FakeIntercomTerminal {
  private sipXml: XmlElement;
  private callPriority: unknown;
  private readonly records = new Map<string, StoredRecord>();
  private client: FakeSipTerminal | null = null;
  private readonly sentTo: string[] = [];

  constructor() {
    this.sipXml = parseXml(readFileSync(join(SAMPLES_DIR, 'intercom/read/sip-1.xml'), 'utf8'));
    this.callPriority = JSON.parse(readFileSync(join(SAMPLES_DIR, 'intercom/read/callPriority.json'), 'utf8'));
  }

  install(device: FakeIsapiDevice): void {
    device.route('GET', '/ISAPI/System/Network/SIP/1', () => xml(this.sipGet()));
    device.route('PUT', '/ISAPI/System/Network/SIP/1', (request) => this.putSip(request));
    device.route('GET', '/ISAPI/VideoIntercom/callPriority', () => json(JSON.stringify(this.callPriority)));
    device.route('PUT', '/ISAPI/VideoIntercom/callPriority', (request) => this.putCallPriority(request));
    device.route('POST', '/ISAPI/VideoIntercom/PhoneNumberRecords', (request) => this.postRecord(request));
    device.route('POST', '/ISAPI/VideoIntercom/PhoneNumberRecords/phoneSearch', (request) => this.search(request));
    device.routePattern('PUT', /^\/ISAPI\/VideoIntercom\/PhoneNumberRecords\/([^/]+)$/, (request) => this.putRecord(request));
    device.routePattern('DELETE', /^\/ISAPI\/VideoIntercom\/PhoneNumberRecords\/([^/]+)$/, (request) => this.deleteRecord(request));
  }

  async stop(): Promise<void> {
    await this.stopClient();
  }

  /** Чистое состояние образца: следующий тест не видит записи и SIP прошлого. */
  async reset(): Promise<void> {
    await this.stopClient();
    this.records.clear();
    this.sentTo.length = 0;
    this.sipXml = parseXml(readFileSync(join(SAMPLES_DIR, 'intercom/read/sip-1.xml'), 'utf8'));
    this.callPriority = JSON.parse(readFileSync(join(SAMPLES_DIR, 'intercom/read/callPriority.json'), 'utf8'));
  }

  registrar(): string {
    return this.sipField('registrar');
  }

  sipField(name: string): string {
    return this.sipXml.child('Standard')?.childText(name)?.trim() ?? '';
  }

  /** Куда фейк реально послал REGISTER. Чужой адрес сюда не попадает. */
  sentRegisters(): readonly string[] {
    return this.sentTo;
  }

  clearSent(): void {
    this.sentTo.length = 0;
  }

  recordsOf(): Array<{ id: string; roomNo: string; phones: string[] }> {
    return [...this.records.values()].map((record) => ({ ...record, phones: [...record.phones] }));
  }

  /** Чужая запись, которую сверка должна стереть. */
  putForeign(roomNo: string, phone: string): string {
    const id = recordId(roomNo);
    this.records.set(roomNo, { id, roomNo, phones: [phone] });
    return id;
  }

  private sipGet(): string {
    const copy = parseXml(serializeXml(this.sipXml));
    const standard = copy.child('Standard');
    const password = standard?.child('password');
    if (standard && password) standard.children = standard.children.filter((node) => node !== password);
    return serializeXml(copy);
  }

  private async putSip(request: FakeIsapiRequest): Promise<Response> {
    const tree = parseXml(request.text());
    const standard = tree.child('Standard');
    this.sipXml = tree;
    const enabled = standard?.childText('enabled')?.trim() === 'true';
    const registrar = standard?.childText('registrar')?.trim() ?? '';
    const port = Number(standard?.childText('registrarPort')?.trim() ?? '');
    const username = standard?.childText('userName')?.trim() ?? '';
    const password = standard?.childText('password')?.trim() ?? '';
    const expires = Number(standard?.childText('expires')?.trim() ?? '') || 60;
    if (enabled && isLoopback(registrar) && username !== '' && password !== '' && port > 0) {
      await this.stopClient();
      const client = await startFakeSipTerminal({ station: { address: registrar, port }, username, password });
      this.client = client;
      this.sentTo.push(`${registrar}:${port}`);
      await client.register(expires * 60);
    } else {
      await this.stopClient();
    }
    return xml(OK_XML);
  }

  private putCallPriority(request: FakeIsapiRequest): Response {
    this.callPriority = request.json();
    return json(JSON.stringify({ statusCode: 1, statusString: 'OK', subStatusCode: 'ok' }));
  }

  private postRecord(request: FakeIsapiRequest): Response {
    const record = readRecord(request.json());
    if (!record) return json(BAD_JSON, 400);
    this.records.set(record.roomNo, { id: recordId(record.roomNo), roomNo: record.roomNo, phones: record.phones });
    return json(JSON.stringify({ statusCode: 1, statusString: 'OK', subStatusCode: 'ok' }));
  }

  private putRecord(request: FakeIsapiRequest): Response {
    const id = pathId(request.url.pathname);
    const found = [...this.records.values()].find((record) => record.id === id);
    if (!found) return json(BAD_JSON, 404);
    const record = readRecord(request.json());
    if (!record) return json(BAD_JSON, 400);
    this.records.delete(found.roomNo);
    this.records.set(record.roomNo, { id, roomNo: record.roomNo, phones: record.phones });
    return json(JSON.stringify({ statusCode: 1, statusString: 'OK', subStatusCode: 'ok' }));
  }

  private deleteRecord(request: FakeIsapiRequest): Response {
    const id = pathId(request.url.pathname);
    for (const [room, record] of this.records) {
      if (record.id !== id) continue;
      this.records.delete(room);
      return json(JSON.stringify({ statusCode: 1, statusString: 'OK', subStatusCode: 'ok' }));
    }
    return json(BAD_JSON, 404);
  }

  private search(request: FakeIsapiRequest): Response {
    const body = request.json<{ PhoneSearchDescription?: { maxResults?: unknown; searchResultPosition?: unknown; searchID?: unknown } }>();
    const description = body.PhoneSearchDescription;
    const maxResults = Number(description?.maxResults ?? 0);
    if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > 30) return json(BAD_JSON, 400);
    const position = Number(description?.searchResultPosition ?? 0);
    const all = [...this.records.values()].sort((left, right) => (left.roomNo < right.roomNo ? -1 : left.roomNo > right.roomNo ? 1 : 0));
    const page = all.slice(position, position + maxResults);
    const status = all.length === 0 ? 'NO MATCH' : position + page.length < all.length ? 'MORE' : 'OK';
    const result: Record<string, unknown> = {
      searchID: description?.searchID ?? '',
      responseStatusStrg: status,
      numOfMatches: page.length,
      totalMatches: all.length,
    };
    if (page.length > 0) {
      result.PhoneNumberRecords = page.map((record) => ({
        id: record.id,
        roomNo: record.roomNo,
        phoneNumbers: record.phones.map((phoneNumber) => ({ phoneNumber })),
      }));
    }
    return json(JSON.stringify({ PhoneSearchResult: result }));
  }

  private async stopClient(): Promise<void> {
    const client = this.client;
    this.client = null;
    if (client) await client.close();
  }
}

function recordId(roomNo: string): string {
  return `1001011${roomNo.padStart(4, '0')}`;
}

function pathId(pathname: string): string {
  return decodeURIComponent(pathname.split('/').pop() ?? '');
}

function readRecord(body: unknown): { roomNo: string; phones: string[] } | null {
  if (typeof body !== 'object' || body === null) return null;
  const record = (body as { PhoneNumberRecord?: { roomNo?: unknown; PhoneNumbers?: unknown; phoneNumbers?: unknown } }).PhoneNumberRecord;
  if (!record || record.roomNo === undefined || record.roomNo === null) return null;
  const list = record.PhoneNumbers ?? record.phoneNumbers;
  if (!Array.isArray(list)) return null;
  const phones = list.map((item) => {
    if (typeof item === 'object' && item !== null && 'phoneNumber' in item) return String((item as { phoneNumber: unknown }).phoneNumber);
    return '';
  });
  return { roomNo: String(record.roomNo), phones };
}

function isLoopback(host: string): boolean {
  return host === '127.0.0.1' || host === '::1' || host === 'localhost';
}

function xml(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'application/xml' } });
}

function json(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'application/xml' } });
}
