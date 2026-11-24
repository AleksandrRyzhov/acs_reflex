import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  REPORT_MESSAGES,
  formatDocumentNumber,
  parseVerifyLink,
  type ErrorResponse,
  type ReportDocumentPublic,
  type ReportVerifyResult,
  type SystemInfo,
} from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { setStorageSettings } from '../../../testing/storage-settings';
import { TEST_PIN_MASTER_KEY } from '../../../testing/test-app-config';
import { LicenseService } from '../../license/license.service';
import type { TestingModuleBuilder } from '@nestjs/testing';
import { WorkerPool } from '../../../common/workers/worker-pool';
import { ReportPdfRenderer } from '../pdf/report-pdf-renderer';
import { REPORT_TIME_ZONE } from '../report-definition';
import { ReportOriginalStore } from './report-original-store';
import { ReportSigner } from './report-signer';

const TZ = 'Europe/Moscow';
const PUBLIC_BASE_URL = 'https://skud.example.ru';
const PDF_PATH = '/reports/passages/pdf?period=today';
const KEY_PATTERN = '[A-Za-z0-9_-]{22}';

/** Рендерер, который запоминает текст QR: декодировать картинку не нужно. */
interface RecordingQr {
  override: (builder: TestingModuleBuilder) => TestingModuleBuilder;
  texts: string[];
  /** Задержать следующую сборку до `release()`; `entered` — сборка дошла до рендерера. */
  hold(): { entered: Promise<void>; release: () => void };
}

function recordingQr(): RecordingQr {
  const texts: string[] = [];
  let gate: { enter: () => void; released: Promise<void> } | null = null;
  class RecordingRenderer extends ReportPdfRenderer {
    override async render(...args: Parameters<ReportPdfRenderer['render']>): ReturnType<ReportPdfRenderer['render']> {
      if (args[1].qrText !== undefined) texts.push(args[1].qrText);
      if (gate) {
        const held = gate;
        gate = null;
        held.enter();
        await held.released;
      }
      return super.render(...args);
    }
  }
  return {
    texts,
    hold() {
      const entered = Promise.withResolvers<void>();
      const released = Promise.withResolvers<void>();
      gate = { enter: entered.resolve, released: released.promise };
      return { entered: entered.promise, release: released.resolve };
    },
    override: (builder) =>
      builder.overrideProvider(ReportPdfRenderer).useFactory({
        factory: (pool: WorkerPool) => new RecordingRenderer(TZ, pool),
        inject: [WorkerPool],
      }),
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
  let originalsDir: string;
  const qr = recordingQr();

  beforeAll(async () => {
    originalsDir = await mkdtemp(join(tmpdir(), 'reflex-report-originals-'));
    e2e = await createE2eApp('report-documents', {
      config: { reportOriginalsDir: originalsDir },
      override: (builder) =>
        qr.override(builder.overrideProvider(REPORT_TIME_ZONE).useValue(TZ)),
    });
    await setStorageSettings(e2e, { reportOriginalsRetentionDays: 365 });
    viewer = await e2e.operator(['reports.view']);
  });

  afterAll(async () => {
    await e2e?.close();
    await rm(originalsDir, { recursive: true, force: true });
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

    // Без PUBLIC_BASE_URL QR ведёт на проверенный Origin запроса (клиент e2e шлёт http://localhost:5173);
    // ключ оригинала — во фрагменте (ADR-0041, п. 5).
    expect(qr.texts.at(-1)).toMatch(new RegExp(`^http://localhost:5173/verify/${number}#${KEY_PATTERN}$`));
    // Ключа нет ни в записи журнала, ни в документе.
    const key = parseVerifyLink(qr.texts.at(-1)!)!.key!;
    expect(JSON.stringify(event, (_, value) => (typeof value === 'bigint' ? String(value) : value))).not.toContain(key);
    expect(JSON.stringify({ ...document, signature: null })).not.toContain(key);
  });

  it('PDF собирается в фоновом потоке (ADR-0050)', async () => {
    const { res } = await exportPdf();
    expect(res.status).toBe(200);
    expect(e2e.get(WorkerPool).stats().threads).toBeGreaterThanOrEqual(1);
  });

  it('обрыв до ответа — документ не выдан, журнал не пишется', async () => {
    const documentsBefore = await e2e.prisma.reportDocument.count();
    const exportsBefore = await e2e.prisma.event.count({ where: { type: 'report.exported' } });
    const held = qr.hold();
    const abort = new AbortController();
    const request = viewer.raw(PDF_PATH, { method: 'POST', signal: abort.signal }).catch((error: unknown) => error);
    await held.entered;
    abort.abort();
    expect(await request).toBeInstanceOf(Error);
    // Сервер видит обрыв по `close` ответа — даём ему дойти, затем отпускаем сборку.
    await Bun.sleep(100);
    held.release();
    await Bun.sleep(300);

    expect(await e2e.prisma.reportDocument.count()).toBe(documentsBefore);
    expect(await e2e.prisma.event.count({ where: { type: 'report.exported' } })).toBe(exportsBefore);
    // Следующая выгрузка — как обычно.
    expect((await exportPdf()).res.status).toBe(200);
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
      original: 'available',
      originalKeptUntil: expect.any(String),
    });
    // Срок хранения — год от выгрузки (срок оригиналов 365 у этого приложения).
    const keptFor = Date.parse(res.body.originalKeptUntil!) - Date.parse(res.body.generatedAt);
    expect(keptFor).toBe(365 * 24 * 60 * 60_000);
    // Ничего из содержимого отчёта: ни строк, ни показателей, ни подзаголовка.
    expect(Object.keys(res.body).sort()).toEqual(
      [
        'generatedAt',
        'generatedByName',
        'number',
        'original',
        'originalKeptUntil',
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

  /** Оригинал по ключу из QR (ADR-0041): свой адрес на сценарий — лимит считается по IP. */
  function requestOriginal(number: string, key: string, ip: string): Promise<Response> {
    return e2e.anonymous().raw(`/verify/${number}/original`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify({ key }),
    });
  }

  /** Номер и ключ из QR последней выгрузки. */
  function lastQr(): { number: string; key: string } {
    const link = parseVerifyLink(qr.texts.at(-1)!)!;
    return { number: link.number, key: link.key! };
  }

  it('оригинал по ключу из QR — те же байты, что у выгрузки; на диске — только шифротекст', async () => {
    const { bytes, number } = await exportPdf();
    const { key } = lastQr();

    const res = await requestOriginal(number, key, '10.3.0.1');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-disposition')).toContain(`report-${formatDocumentNumber(number)}.pdf`);
    expect(sha256(new Uint8Array(await res.arrayBuffer()))).toBe(sha256(bytes));

    // Файл на диске — не PDF и не содержит его байтов в открытом виде.
    const files = await readdir(originalsDir, { recursive: true });
    const name = files.find((file) => file.endsWith(`${number}.rxo`));
    expect(name).toBeDefined();
    const stored = new Uint8Array(await Bun.file(join(originalsDir, name!)).arrayBuffer());
    expect(new TextDecoder().decode(stored.subarray(0, 4))).toBe('RXO1');
    expect(Buffer.from(stored).includes(Buffer.from(bytes.subarray(0, 64)))).toBe(false);
  });

  it('чужой ключ — 400 originalKeyInvalid; ключ не своего формата — 400 валидации; неизвестный номер — 404', async () => {
    const { number } = await exportPdf();
    const first = lastQr();
    await exportPdf();
    const second = lastQr();

    // Ключ другого документа к этому номеру не подходит.
    const wrong = await requestOriginal(number, second.key, '10.4.0.1');
    expect(wrong.status).toBe(400);
    expect(((await wrong.json()) as ErrorResponse).code).toBe('reports.originalKeyInvalid');

    const malformed = await requestOriginal(number, 'short', '10.4.0.1');
    expect(malformed.status).toBe(400);
    expect(((await malformed.json()) as ErrorResponse).code).toBe('common.validation');

    const unknown = await requestOriginal('ZZZZZZZZZZZZ', first.key, '10.4.0.1');
    expect(unknown.status).toBe(404);
    expect(((await unknown.json()) as ErrorResponse).code).toBe('reports.documentNotFound');
  });

  it('файл оригинала пропал — состояние missing, запрос — 404 originalMissing', async () => {
    const { number } = await exportPdf();
    const { key } = lastQr();
    const files = await readdir(originalsDir, { recursive: true });
    await rm(join(originalsDir, files.find((file) => file.endsWith(`${number}.rxo`))!));

    const meta = await e2e.anonymous().get<ReportDocumentPublic>(`/verify/${number}`);
    expect(meta.body.original).toBe('missing');

    const res = await requestOriginal(number, key, '10.5.0.1');
    expect(res.status).toBe(404);
    expect(((await res.json()) as ErrorResponse).code).toBe('reports.originalMissing');
  });

  it('одиннадцатый запрос оригинала за минуту — 429', async () => {
    const { number } = await exportPdf();
    const { key } = lastQr();
    for (let index = 0; index < 10; index++) {
      expect((await requestOriginal(number, key, '10.6.0.1')).status).toBe(200);
    }
    const eleventh = await requestOriginal(number, key, '10.6.0.1');
    expect(eleventh.status).toBe(429);
    expect(((await eleventh.json()) as ErrorResponse).code).toBe('common.tooManyRequests');
  });

  it('GET /system отдаёт публичный ключ подписи', async () => {
    const res = await e2e.superadmin().get<SystemInfo>('/system');
    expect(res.status).toBe(200);
    expect(res.body.reportSigningKey).toBe(new ReportSigner(TEST_PIN_MASTER_KEY).publicKey);
  });
});

describe('Документы отчётов с PUBLIC_BASE_URL (e2e)', () => {
  let e2e: E2eApp;
  let originalsDir: string;
  const qr = recordingQr();

  beforeAll(async () => {
    originalsDir = await mkdtemp(join(tmpdir(), 'reflex-report-originals-url-'));
    e2e = await createE2eApp('report-documents-url', {
      config: { publicBaseUrl: PUBLIC_BASE_URL, reportOriginalsDir: originalsDir },
      override: (builder) =>
        qr.override(builder.overrideProvider(REPORT_TIME_ZONE).useValue(TZ)),
    });
    // Заодно — оригиналы выключены (срок 0, как во всех e2e по умолчанию): одно приложение на два сценария.
    await setStorageSettings(e2e, { reportOriginalsRetentionDays: 0 });
  });

  afterAll(async () => {
    await e2e?.close();
    if (originalsDir) await rm(originalsDir, { recursive: true, force: true });
  });

  it('PUBLIC_BASE_URL задан — QR ведёт туда', async () => {
    const viewer = await e2e.operator(['reports.view']);
    const res = await viewer.raw(PDF_PATH, { method: 'POST' });
    expect(res.status).toBe(200);
    const number = (res.headers.get('x-document-number') ?? '').replaceAll('-', '');

    expect(qr.texts).toHaveLength(1);
    expect(qr.texts[0]).toMatch(new RegExp(`^${PUBLIC_BASE_URL}/verify/${number}#${KEY_PATTERN}$`));
  });

  it('срок оригиналов 0 — оригинал не хранится: missing, срока нет, запрос — 404', async () => {
    const viewer = await e2e.operator(['reports.view']);
    const res = await viewer.raw(PDF_PATH, { method: 'POST' });
    expect(res.status).toBe(200);
    const { number, key } = parseVerifyLink(qr.texts.at(-1)!)!;

    const meta = await e2e.anonymous().get<ReportDocumentPublic>(`/verify/${number}`);
    expect(meta.body.original).toBe('missing');
    expect(meta.body.originalKeptUntil).toBeNull();

    const original = await e2e.anonymous().raw(`/verify/${number}/original`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key }),
    });
    expect(original.status).toBe(404);
    expect(((await original.json()) as ErrorResponse).code).toBe('reports.originalMissing');
  });

  it('срок 0 у оригиналов включается на лету: 0 — документ без оригинала, 365 — следующий с оригиналом (ADR-0047, п. 3)', async () => {
    const viewer = await e2e.operator(['reports.view']);
    const state = async (): Promise<ReportDocumentPublic> => {
      const res = await viewer.raw(PDF_PATH, { method: 'POST' });
      expect(res.status).toBe(200);
      const { number } = parseVerifyLink(qr.texts.at(-1)!)!;
      return (await e2e.anonymous().get<ReportDocumentPublic>(`/verify/${number}`)).body;
    };

    expect((await state()).original).toBe('missing');

    await setStorageSettings(e2e, { reportOriginalsRetentionDays: 365 });
    const kept = await state();
    expect(kept.original).toBe('available');
    expect(kept.originalKeptUntil).not.toBeNull();
    expect((await readdir(originalsDir, { recursive: true })).some((name) => name.endsWith('.rxo'))).toBe(true);

    // И обратно: срок 0 — очередная уборка удаляет и сегодняшний оригинал.
    await setStorageSettings(e2e, { reportOriginalsRetentionDays: 0 });
    await e2e.get(ReportOriginalStore).sweepSoon();
    expect((await readdir(originalsDir, { recursive: true })).some((name) => name.endsWith('.rxo'))).toBe(false);
  });
});
