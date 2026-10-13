import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  REPORT_MESSAGES,
  formatDocumentNumber,
  type ErrorResponse,
  type ReportDocumentPublic,
  type ReportVerifyResult,
  type SystemInfo,
} from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { TEST_PIN_MASTER_KEY } from '../../../testing/test-app-config';
import { LicenseService } from '../../license/license.service';
import { QR_FACTORY, createQrMatrix, type QrFactory } from '../pdf/qr';
import { REPORT_TIME_ZONE } from '../report-definition';
import { ReportSigner } from './report-signer';

const TZ = 'Europe/Moscow';
const PUBLIC_BASE_URL = 'https://skud.example.ru';
const PDF_PATH = '/reports/passages/pdf?period=today';

/** Фабрика QR, которая запоминает текст: декодировать картинку не нужно. */
function recordingQr(): { factory: QrFactory; texts: string[] } {
  const texts: string[] = [];
  return {
    texts,
    factory: (text) => {
      texts.push(text);
      return createQrMatrix(text);
    },
  };
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Документы отчётов и проверка подлинности (шаг 143, ADR-0030): выгрузка
 * `POST /reports/passages/pdf`, публичные `GET /verify/:number` и `POST /verify`.
 */
describe('Документы отчётов и проверка подлинности (e2e)', () => {
  let e2e: E2eApp;
  let viewer: E2eClient;
  const qr = recordingQr();

  beforeAll(async () => {
    e2e = await createE2eApp('report-documents', {
      override: (builder) =>
        builder.overrideProvider(REPORT_TIME_ZONE).useValue(TZ).overrideProvider(QR_FACTORY).useValue(qr.factory),
    });
    viewer = await e2e.operator(['reports.view']);
  });

  afterAll(async () => {
    await e2e?.close();
  });

  async function exportPdf(client: E2eClient = viewer): Promise<{ res: Response; bytes: Uint8Array; number: string }> {
    const res = await client.raw(PDF_PATH, { method: 'POST' });
    const bytes = new Uint8Array(await res.arrayBuffer());
    return { res, bytes, number: (res.headers.get('x-document-number') ?? '').replaceAll('-', '') };
  }

  /** Отдельный адрес на сценарий: лимит частоты считается по IP, `trust proxy` верит loopback. */
  function verifyFile(bytes: Uint8Array, ip: string): Promise<Response> {
    return e2e.anonymous().raw('/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/pdf', 'x-forwarded-for': ip },
      body: bytes,
    });
  }

  it('выгрузка без права — 403', async () => {
    const journal = await e2e.operator(['journal.view']);
    const res = await journal.raw(PDF_PATH, { method: 'POST' });

    expect(res.status).toBe(403);
    expect(((await res.json()) as ErrorResponse).code).toBe('permission.denied');
  });

  it('выгрузка пишет документ и запись журнала, sha256 ответа совпадает с записанным', async () => {
    const { res, bytes, number } = await exportPdf();

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('x-document-number')).toBe(formatDocumentNumber(number));

    const document = await e2e.prisma.reportDocument.findUniqueOrThrow({ where: { id: number } });
    expect(document.fileSha256).toBe(sha256(bytes));
    expect(document.reportType).toBe('passages');
    expect(document.title).toBe(REPORT_MESSAGES.types.passages.title);
    expect(document.source).toBe('manual');
    expect(document.generatedByName).toBe('Тестовый оператор');
    expect(document.pageCount).toBe(1);
    expect(new ReportSigner(TEST_PIN_MASTER_KEY).verify(number, document.fileSha256, document.signature)).toBe(true);

    const event = await e2e.prisma.event.findFirstOrThrow({ where: { type: 'report.exported', entityId: number } });
    expect(event.entityType).toBe('reportDocument');
    expect(event.summary).toContain(formatDocumentNumber(number));
    expect(event.summary).toContain(REPORT_MESSAGES.types.passages.title);

    // Без PUBLIC_BASE_URL QR ведёт на проверенный Origin запроса (клиент e2e шлёт http://localhost:5173).
    expect(qr.texts.at(-1)).toBe(`http://localhost:5173/verify/${number}`);
  });

  it('выгрузка в ограниченном режиме лицензии разрешена', async () => {
    const license = e2e.get(LicenseService);
    const original = await e2e.prisma.license.findUniqueOrThrow({ where: { id: 1 } });
    await e2e.prisma.license.update({ where: { id: 1 }, data: { hwidCpuSerial: 'other', hwidMac: 'other', hwidSdCid: 'other' } });
    await license.refresh();
    try {
      expect(license.getState().restricted).toBe(true);
      const { res, number } = await exportPdf();
      expect(res.status).toBe(200);
      expect(await e2e.prisma.reportDocument.count({ where: { id: number } })).toBe(1);
    } finally {
      await e2e.prisma.license.update({
        where: { id: 1 },
        data: { hwidCpuSerial: original.hwidCpuSerial, hwidMac: original.hwidMac, hwidSdCid: original.hwidSdCid },
      });
      await license.refresh();
    }
  });

  it('GET /verify по номеру — метаданные без содержимого, signatureValid = true', async () => {
    const { bytes, number } = await exportPdf();

    // Номер — как его введут с бумаги: строчными, с дефисами, O вместо 0 не пробуем — номер случайный.
    const res = await e2e.anonymous().get<ReportDocumentPublic>(`/verify/${formatDocumentNumber(number).toLowerCase()}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      number,
      reportType: 'passages',
      title: REPORT_MESSAGES.types.passages.title,
      period: expect.any(Object),
      generatedAt: expect.any(String),
      generatedByName: 'Тестовый оператор',
      source: 'manual',
      pageCount: 1,
      rowCount: 0,
      sha256: sha256(bytes),
      signatureValid: true,
      publicKey: new ReportSigner(TEST_PIN_MASTER_KEY).publicKey,
    });
    // Ничего из содержимого отчёта: ни строк, ни показателей, ни подзаголовка.
    expect(Object.keys(res.body).sort()).toEqual(
      [
        'generatedAt',
        'generatedByName',
        'number',
        'pageCount',
        'period',
        'publicKey',
        'reportType',
        'rowCount',
        'sha256',
        'signatureValid',
        'source',
        'title',
      ].sort(),
    );
  });

  it('POST /verify с тем же файлом — match, с одним изменённым байтом — нет', async () => {
    const { bytes, number } = await exportPdf();

    const same = await verifyFile(bytes, '10.1.0.1');
    expect(same.status).toBe(200);
    const matched = (await same.json()) as ReportVerifyResult;
    expect(matched.match).toBe(true);
    expect(matched.match && matched.document.number).toBe(number);

    const changed = new Uint8Array(bytes);
    changed[Math.floor(changed.length / 2)]! ^= 0x01;
    const other = await verifyFile(changed, '10.1.0.1');
    expect(other.status).toBe(200);
    expect(await other.json()).toEqual({ match: false });
  });

  it('неизвестный номер — 404, неразборчивый — 400', async () => {
    const unknown = await e2e.anonymous().get<ErrorResponse>('/verify/ZZZZ-ZZZZ-ZZZZ');
    expect(unknown.status).toBe(404);
    expect(unknown.body.code).toBe('reports.documentNotFound');

    const garbage = await e2e.anonymous().get<ErrorResponse>('/verify/not-a-number');
    expect(garbage.status).toBe(400);
    expect(garbage.body.code).toBe('reports.documentNumberInvalid');
  });

  it('одиннадцатый POST /verify за минуту — 429', async () => {
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    for (let index = 0; index < 10; index++) {
      expect((await verifyFile(bytes, '10.2.0.1')).status).toBe(200);
    }
    const eleventh = await verifyFile(bytes, '10.2.0.1');
    expect(eleventh.status).toBe(429);
    expect(((await eleventh.json()) as ErrorResponse).code).toBe('common.tooManyRequests');

    // Лимит — на адрес: соседний адрес проверяет как обычно.
    expect((await verifyFile(bytes, '10.2.0.2')).status).toBe(200);
  });

  it('GET /system отдаёт публичный ключ подписи', async () => {
    const res = await e2e.superadmin().get<SystemInfo>('/system');
    expect(res.status).toBe(200);
    expect(res.body.reportSigningKey).toBe(new ReportSigner(TEST_PIN_MASTER_KEY).publicKey);
  });
});

describe('Документы отчётов с PUBLIC_BASE_URL (e2e)', () => {
  let e2e: E2eApp;
  const qr = recordingQr();

  beforeAll(async () => {
    e2e = await createE2eApp('report-documents-url', {
      config: { publicBaseUrl: PUBLIC_BASE_URL },
      override: (builder) =>
        builder.overrideProvider(REPORT_TIME_ZONE).useValue(TZ).overrideProvider(QR_FACTORY).useValue(qr.factory),
    });
  });

  afterAll(async () => {
    await e2e?.close();
  });

  it('PUBLIC_BASE_URL задан — QR ведёт туда', async () => {
    const viewer = await e2e.operator(['reports.view']);
    const res = await viewer.raw(PDF_PATH, { method: 'POST' });
    expect(res.status).toBe(200);
    const number = (res.headers.get('x-document-number') ?? '').replaceAll('-', '');

    expect(qr.texts).toEqual([`${PUBLIC_BASE_URL}/verify/${number}`]);
  });
});
