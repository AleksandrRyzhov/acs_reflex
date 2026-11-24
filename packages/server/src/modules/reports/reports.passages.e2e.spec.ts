import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import {
  REPORT_MESSAGES,
  addDays,
  zonedDateString,
  type ErrorResponse,
  type ReportResult,
  type ReportTableSection,
} from '@reflex/shared';
import type { Prisma } from '../../../generated/prisma/client';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';
import { withEventKind } from '../../testing/terminal-events';
import { EventsPartitionService } from '../events/events-partition.service';
import { LicenseService } from '../license/license.service';
import { PDFDocument } from 'pdf-lib';
import { REPORT_PDF_ROW_LIMIT, REPORT_ROW_LIMIT, REPORT_TIME_ZONE } from './report-definition';

const TZ = 'Europe/Moscow';
/** Маленький лимит строк (экран и PDF) на весь файл: каждый сценарий укладывается в него, кроме тестов лимита. */
const ROW_LIMIT = 3;
const MINUTE = 60_000;

const FACE_ACCESS = { major: 0x5, minor: 0x4b };
const FACE_DENIED = { major: 0x5, minor: 0x4c };

/**
 * «Проходы за период» — `GET /reports/passages` (шаг 141, ADR-0029). Строки
 * журнала кладутся прямо в `events`, как в журнале; каждый сценарий — со своей
 * дверью и сужением `devices=`, чтобы не видеть строки соседних.
 */
describe('Отчёт «Проходы за период» — GET /reports/passages (e2e)', () => {
  let e2e: E2eApp;
  let viewer: E2eClient;
  // Вчера и сегодня по Москве — события за последний час всегда внутри.
  const now = Date.now();
  const period = {
    period: 'custom',
    from: addDays(zonedDateString(new Date(now), TZ), -1),
    to: zonedDateString(new Date(now), TZ),
  };
  const at = (minutesAgo: number) => new Date(now - minutesAgo * MINUTE);

  let serial = 0;
  let departmentId: string;
  let groupId: string;

  beforeAll(async () => {
    e2e = await createE2eApp('reports-passages', {
      override: (builder) =>
        builder
          .overrideProvider(REPORT_TIME_ZONE)
          .useValue(TZ)
          .overrideProvider(REPORT_ROW_LIMIT)
          .useValue(ROW_LIMIT)
          .overrideProvider(REPORT_PDF_ROW_LIMIT)
          .useValue(ROW_LIMIT),
    });
    viewer = await e2e.operator(['reports.view']);
    departmentId = (await e2e.prisma.department.create({ data: { name: 'Склад', parentId: null, depth: 0 } })).id;
    groupId = (await e2e.prisma.accessGroup.create({ data: { name: 'Отчёты', slot: 41 } })).id;
  });

  afterAll(async () => {
    await e2e?.close();
  });

  async function door(name: string): Promise<string> {
    return (await e2e.prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name } })).id;
  }

  async function persona(lastName: string): Promise<string> {
    const created = await e2e.prisma.persona.create({
      data: {
        lastName,
        firstName: 'Иван',
        middleName: 'Петрович',
        searchName: `${lastName} иван петрович`.toLowerCase(),
        departmentId,
        accessGroupId: groupId,
      },
    });
    return created.id;
  }

  /** Строка терминала, как её пишет приём событий; возвращает ключ для итога датчика. */
  async function terminal(
    data: { deviceId: string; personaId: string | null; occurredAt: Date } & Partial<Prisma.EventCreateManyInput>,
    code = FACE_ACCESS,
  ): Promise<{ occurredAt: Date; deviceId: string; serialNo: bigint }> {
    serial += 1;
    const row: Prisma.EventCreateManyInput = withEventKind({
      serialNo: BigInt(serial),
      deviceNameSnapshot: 'Дверь (снимок)',
      major: code.major,
      minor: code.minor,
      receivedAt: data.occurredAt,
      departmentId,
      ...data,
    });
    await e2e.get(EventsPartitionService).ensurePartitionsFor([data.occurredAt]);
    await e2e.prisma.event.createMany({ data: [row] });
    return { occurredAt: data.occurredAt, deviceId: data.deviceId, serialNo: BigInt(serial) };
  }

  const report = (query: Record<string, string>, client = viewer) =>
    client.get<ReportResult>('/reports/passages', { ...period, ...query });

  const table = (result: ReportResult) => result.sections[0] as ReportTableSection;
  const column = (result: ReportResult, key: string) => table(result).rows.map((row) => row.cells[key]!.text);
  const kpis = (result: ReportResult) => result.kpis.map((kpi) => kpi.value);

  it('без reports.view — 403', async () => {
    const journal = await e2e.operator(['journal.view', 'personas.view']);
    expect((await report({}, journal)).status).toBe(403);
    expect((await e2e.anonymous().get('/reports/passages')).status).toBe(401);
  });

  it('строки и показатели совпадают с проходами периода', async () => {
    const deviceId = await door('Главный вход');
    const ivanov = await persona('Иванов');
    const petrov = await persona('Петров');
    const office = (await e2e.prisma.territory.create({ data: { name: 'Офис' } })).id;

    const confirmed = await terminal({ deviceId, personaId: ivanov, occurredAt: at(30), toTerritoryId: office });
    await e2e.prisma.passageOutcome.create({
      data: { ...confirmed, outcome: 'confirmed', doorOccurredAt: confirmed.occurredAt, doorSerialNo: confirmed.serialNo + 1000n },
    });
    await terminal({ deviceId, personaId: petrov, occurredAt: at(20) });
    // Отказ от прохода по датчику — не проход.
    const abandoned = await terminal({ deviceId, personaId: ivanov, occurredAt: at(10) });
    await e2e.prisma.passageOutcome.create({ data: { ...abandoned, outcome: 'abandoned' } });
    // Отказ терминала — не проход.
    await terminal({ deviceId, personaId: petrov, occurredAt: at(5) }, FACE_DENIED);

    const res = await report({ devices: deviceId });
    expect(res.status).toBe(200);
    const result = res.body;

    expect(result.reportType).toBe('passages');
    expect(result.title).toBe(REPORT_MESSAGES.types.passages.title);
    expect(result.period).toEqual({ from: period.from, to: period.to });
    expect(result.subtitle).toEqual([
      REPORT_MESSAGES.periodLine(period.from, period.to),
      REPORT_MESSAGES.scope.devices(['Главный вход']),
    ]);
    expect(result.orientation).toBe('landscape');
    expect(result.truncated).toBe(false);
    expect(result.rowCount).toBe(2);

    expect(table(result).columns.map((c) => [c.key, c.weight])).toEqual([
      ['occurredAt', 2],
      ['persona', 3],
      ['department', 3],
      ['device', 2],
      ['movement', 3],
      ['outcome', 2],
    ]);
    expect(column(result, 'persona')).toEqual(['Иванов Иван Петрович', 'Петров Иван Петрович']);
    expect(column(result, 'department')).toEqual(['Склад', 'Склад']);
    expect(column(result, 'device')).toEqual(['Главный вход', 'Главный вход']);
    expect(column(result, 'movement')).toEqual([REPORT_MESSAGES.movement(null, 'Офис'), REPORT_MESSAGES.empty]);
    expect(column(result, 'outcome')).toEqual([REPORT_MESSAGES.passages.outcomeConfirmed, REPORT_MESSAGES.empty]);
    expect(kpis(result)).toEqual(['2', '2', '1']);
    expect(result.notes.map((note) => note.text)).toEqual([REPORT_MESSAGES.passages.noDirectionNote]);

    // Ссылки: время — журнал вокруг прохода, сотрудник — карточка.
    const first = table(result).rows[0]!.cells;
    expect(first.persona!.link).toEqual({ kind: 'persona', personaId: ivanov });
    expect(first.occurredAt!.link).toEqual({
      kind: 'journal',
      personaId: ivanov,
      from: new Date(confirmed.occurredAt.getTime() - MINUTE).toISOString(),
      to: new Date(confirmed.occurredAt.getTime() + MINUTE).toISOString(),
    });
  });

  it('период длиннее 93 дней — 400 с fieldErrors.period', async () => {
    const res = await viewer.get<ErrorResponse>('/reports/passages', { period: 'custom', from: '2026-01-01', to: '2026-04-04' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('reports.periodTooLong');
    expect(res.body.fieldErrors?.period).toBeDefined();

    // Ровно 93 дня — можно.
    const ok = await viewer.get('/reports/passages', { period: 'custom', from: '2026-01-01', to: '2026-04-03' });
    expect(ok.status).toBe(200);
  });

  it('удалённый сотрудник — с именем и пометкой, скрытая зона — с пометкой', async () => {
    const deviceId = await door('Склад, ворота');
    const fired = await persona('Сидоров');
    await e2e.prisma.persona.update({ where: { id: fired }, data: { deletedAt: new Date() } });
    const yard = await e2e.prisma.territory.create({ data: { name: 'Двор' } });
    await e2e.prisma.territory.update({ where: { id: yard.id }, data: { deletedAt: new Date() } });

    await terminal({ deviceId, personaId: fired, occurredAt: at(15), fromTerritoryId: yard.id });

    const res = await report({ devices: deviceId });
    expect(res.status).toBe(200);
    expect(column(res.body, 'persona')).toEqual([REPORT_MESSAGES.deletedPersona('Сидоров Иван Петрович')]);
    expect(table(res.body).rows[0]!.cells.persona!.tone).toBe('muted');
    expect(column(res.body, 'movement')).toEqual([
      REPORT_MESSAGES.movement(REPORT_MESSAGES.hiddenTerritory('Двор'), null),
    ]);
  });

  it('лимит строк: лишняя строка даёт truncated и примечание', async () => {
    const deviceId = await door('Турникет');
    const worker = await persona('Кузнецов');
    for (let index = 0; index <= ROW_LIMIT; index++) {
      await terminal({ deviceId, personaId: worker, occurredAt: at(40 - index) });
    }

    const res = await report({ devices: deviceId });
    expect(res.status).toBe(200);
    expect(res.body.truncated).toBe(true);
    expect(res.body.rowCount).toBe(ROW_LIMIT);
    expect(table(res.body).rows).toHaveLength(ROW_LIMIT);
    // Показатели — за весь период, а не по показанной части.
    expect(kpis(res.body)).toEqual([String(ROW_LIMIT + 1), '1', '1']);
    expect(res.body.notes.map((note) => note.text)).toContain(REPORT_MESSAGES.passages.truncatedNote(ROW_LIMIT));
  });

  const pdfPath = (query: Record<string, string>) =>
    `/reports/passages/pdf?${new URLSearchParams({ ...period, ...query }).toString()}`;

  it('PDF (шаги 142–143): POST, application/pdf с именем файла по-русски, право — как у отчёта', async () => {
    const deviceId = await door('Проходная PDF');
    await terminal({ deviceId, personaId: await persona('Смирнов'), occurredAt: at(15) });

    const res = await viewer.raw(pdfPath({ devices: deviceId }), { method: 'POST' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    const fileName = REPORT_MESSAGES.pdf.fileName(REPORT_MESSAGES.types.passages.title, { from: period.from, to: period.to });
    expect(res.headers.get('content-disposition')).toBe(
      `attachment; filename="report-${res.headers.get('x-document-number')}.pdf"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    );
    const pdf = await PDFDocument.load(new Uint8Array(await res.arrayBuffer()));
    expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getTitle()).toBe(REPORT_MESSAGES.types.passages.title);

    const journal = await e2e.operator(['journal.view', 'personas.view']);
    expect((await journal.raw(pdfPath({}), { method: 'POST' })).status).toBe(403);
    expect((await e2e.anonymous().raw(pdfPath({}), { method: 'POST' })).status).toBe(401);
  });

  it('PDF: строк больше лимита PDF — 422 reports.tooLarge, а не обрезанный документ', async () => {
    const deviceId = await door('Турникет PDF');
    const worker = await persona('Соколов');
    for (let index = 0; index <= ROW_LIMIT; index++) {
      await terminal({ deviceId, personaId: worker, occurredAt: at(50 - index) });
    }

    const res = await viewer.raw(pdfPath({ devices: deviceId }), { method: 'POST' });
    expect(res.status).toBe(422);
    const body = (await res.json()) as ErrorResponse;
    expect(body.code).toBe('reports.tooLarge');
    expect(body.params).toEqual({ maxRows: ROW_LIMIT });
  });

  it('ограниченный режим лицензии — отчёт открывается', async () => {
    const license = e2e.get(LicenseService);
    const original = await e2e.prisma.license.findUniqueOrThrow({ where: { id: 1 } });
    // Отпечаток лицензии больше не совпадает с оборудованием — как в access.matrix.e2e.spec.ts.
    await e2e.prisma.license.update({ where: { id: 1 }, data: { hwidCpuSerial: 'other', hwidMac: 'other', hwidSdCid: 'other' } });
    await license.refresh();
    try {
      expect(license.getState().restricted).toBe(true);
      const res = await report({ period: 'today' });
      expect(res.status).toBe(200);
      expect(res.body.reportType).toBe('passages');
    } finally {
      await e2e.prisma.license.update({
        where: { id: 1 },
        data: { hwidCpuSerial: original.hwidCpuSerial, hwidMac: original.hwidMac, hwidSdCid: original.hwidSdCid },
      });
      await license.refresh();
    }
  });
});
