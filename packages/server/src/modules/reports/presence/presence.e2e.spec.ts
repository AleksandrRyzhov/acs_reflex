import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import {
  REPORT_MESSAGES,
  type PresenceSnapshot,
  type PresenceSummary,
  type ReportResult,
  type ReportTableSection,
} from '@reflex/shared';
import { PDFDocument } from 'pdf-lib';
import type { Prisma } from '../../../../generated/prisma/client';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { EventsPartitionService } from '../../events/events-partition.service';
import { LicenseService } from '../../license/license.service';
import { REPORT_TIME_ZONE } from '../report-definition';
import { isapiEventKind } from '../../devices/driver/isapi-event-kinds';

const TZ = 'Europe/Moscow';
const MINUTE = 60_000;
const FACE_ACCESS = { major: 0x5, minor: 0x4b };

/**
 * Табло «Кто на объекте» — `GET /presence`, `/presence/summary` и отчёты
 * `presence`/`evacuation` (шаг 145). Каждый сценарий — со своими зонами и
 * сужением `territories=`, чтобы не видеть людей соседних.
 */
describe('Кто на объекте и эвакуация (e2e)', () => {
  let e2e: E2eApp;
  let viewer: E2eClient;
  const now = Date.now();
  const ago = (minutes: number) => new Date(now - minutes * MINUTE);
  let serial = 0;
  let departmentId: string;
  let groupId: string;

  beforeAll(async () => {
    e2e = await createE2eApp('presence', {
      override: (builder) => builder.overrideProvider(REPORT_TIME_ZONE).useValue(TZ),
    });
    viewer = await e2e.operator(['reports.view']);
    departmentId = (await e2e.prisma.department.create({ data: { name: 'Склад', parentId: null, depth: 0 } })).id;
    groupId = (await e2e.prisma.accessGroup.create({ data: { name: 'Присутствие', slot: 42 } })).id;
  });

  afterAll(async () => {
    await e2e?.close();
  });

  async function zone(name: string): Promise<number> {
    return (await e2e.prisma.territory.create({ data: { name } })).id;
  }

  async function persona(lastName: string): Promise<string> {
    const created = await e2e.prisma.persona.create({
      data: {
        lastName,
        firstName: 'Иван',
        searchName: `${lastName} иван`.toLowerCase(),
        departmentId,
        accessGroupId: groupId,
      },
    });
    return created.id;
  }

  /** Вход сотрудника через дверь в зону — строка терминала, как её пишет приём событий. */
  async function enter(deviceId: string, personaId: string, toTerritoryId: number, occurredAt: Date): Promise<void> {
    serial += 1;
    const row: Prisma.EventCreateManyInput = {
      occurredAt,
      deviceId,
      serialNo: BigInt(serial),
      deviceNameSnapshot: 'Дверь (снимок)',
      major: FACE_ACCESS.major,
      minor: FACE_ACCESS.minor,
      kind: isapiEventKind(FACE_ACCESS.major, FACE_ACCESS.minor),
      receivedAt: occurredAt,
      personaId,
      departmentId,
      toTerritoryId,
    };
    await e2e.get(EventsPartitionService).ensurePartitionsFor([occurredAt]);
    await e2e.prisma.event.createMany({ data: [row] });
  }

  it('без reports.view — 403', async () => {
    const journal = await e2e.operator(['journal.view', 'personas.view']);
    for (const path of ['/presence', '/presence/summary', '/reports/presence', '/reports/evacuation']) {
      expect((await journal.get(path)).status).toBe(403);
    }
    expect((await journal.raw('/reports/evacuation/pdf', { method: 'POST' })).status).toBe(403);
    expect((await e2e.anonymous().get('/presence')).status).toBe(401);
  });

  it('снимок: зоны со счётчиками, люди, overDay', async () => {
    const office = await zone('Офис-снимок');
    const warehouse = await zone('Склад-снимок');
    const empty = await zone('Пустая-снимок');
    const deviceId = (await e2e.prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Главный вход' } })).id;
    const ivanov = await persona('Иванов');
    const petrov = await persona('Петров');
    const sidorov = await persona('Сидоров');
    await enter(deviceId, petrov, office, ago(30));
    await enter(deviceId, ivanov, office, ago(25 * 60));
    await enter(deviceId, sidorov, warehouse, ago(10));

    const territories = [office, warehouse, empty].join(',');
    const res = await viewer.get<PresenceSnapshot>('/presence', { territories });
    expect(res.status).toBe(200);
    const snapshot = res.body;

    expect(snapshot.zones).toEqual([
      { territoryId: office, name: 'Офис-снимок', deleted: false, count: 2 },
      { territoryId: warehouse, name: 'Склад-снимок', deleted: false, count: 1 },
      { territoryId: empty, name: 'Пустая-снимок', deleted: false, count: 0 },
    ]);
    expect(snapshot.people.map((p) => [p.name, p.territoryId, p.overDay, p.deviceName, p.departmentName])).toEqual([
      ['Иванов Иван', office, true, 'Главный вход', 'Склад'],
      ['Петров Иван', office, false, 'Главный вход', 'Склад'],
      ['Сидоров Иван', warehouse, false, 'Главный вход', 'Склад'],
    ]);
    expect(snapshot.people[1]!.since).toBe(ago(30).toISOString());

    // Плашка главной — те же счётчики, без людей.
    const summary = await viewer.get<PresenceSummary>('/presence/summary');
    expect(summary.status).toBe(200);
    expect(summary.body.zones.find((z) => z.territoryId === office)?.count).toBe(2);
    expect(summary.body.total).toBeGreaterThanOrEqual(3);

    // Отчёт «Кто на объекте» — разделы по зонам, «дольше суток» — предупреждение.
    const report = await viewer.get<ReportResult>('/reports/presence', { territories });
    expect(report.status).toBe(200);
    expect(report.body.period).toBeNull();
    expect(report.body.kpis.map((kpi) => kpi.value)).toEqual(['3', '2', '1']);
    const rows = (report.body.sections[0] as ReportTableSection).rows;
    expect(rows.map((row) => (row.kind === 'group' ? row.title : row.cells.persona!.text))).toEqual([
      REPORT_MESSAGES.presence.zoneGroup('Офис-снимок', 2),
      'Иванов Иван',
      'Петров Иван',
      REPORT_MESSAGES.presence.zoneGroup('Склад-снимок', 1),
      'Сидоров Иван',
    ]);
    expect(rows[1]!.cells.since).toMatchObject({ tone: 'warning', hint: REPORT_MESSAGES.presence.overDayHint });
    expect(rows[2]!.cells.since!.tone).toBeUndefined();
  });

  it('двери с выходом только по кнопке', async () => {
    const hall = await zone('Холл-кнопка');
    const buttonOnly = await e2e.prisma.device.create({
      data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Выход кнопкой', territoryId: hall, terminalDirection: 'in', buttonDirection: 'out' },
    });
    const buttonOnlyNoTerminal = await e2e.prisma.device.create({
      data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Кнопка без терминала', territoryId: hall, buttonDirection: 'out' },
    });
    // Терминал выпускает наружу — выход учитывается, двери в списке нет.
    await e2e.prisma.device.create({
      data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Выход терминалом', territoryId: hall, terminalDirection: 'out', buttonDirection: 'out' },
    });
    // Не размещена — направления нет вовсе.
    await e2e.prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Не размещена' } });

    const res = await viewer.get<PresenceSnapshot>('/presence', { territories: String(hall) });
    expect(res.status).toBe(200);
    expect(res.body.exitButtonOnlyDoors).toEqual([
      { deviceId: buttonOnly.id, name: 'Выход кнопкой' },
      { deviceId: buttonOnlyNoTerminal.id, name: 'Кнопка без терминала' },
    ]);

    const report = await viewer.get<ReportResult>('/reports/presence', { territories: String(hall) });
    expect(report.body.notes).toContainEqual({
      tone: 'warning',
      text: REPORT_MESSAGES.presence.exitButtonNote(['Выход кнопкой', 'Кнопка без терминала']),
    });
  });

  it('эвакуационный PDF выгружается в ограниченном режиме', async () => {
    const yard = await zone('Двор-эвакуация');
    const deviceId = (await e2e.prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Ворота' } })).id;
    await enter(deviceId, await persona('Яковлев'), yard, ago(5));
    await enter(deviceId, await persona('Алексеев'), yard, ago(6));

    // Экранный вид: сквозной номер, внутри зоны — по ФИО, «Отметка» пустая.
    const screen = await viewer.get<ReportResult>('/reports/evacuation', { territories: String(yard) });
    expect(screen.status).toBe(200);
    const rows = (screen.body.sections[0] as ReportTableSection).rows.filter((row) => row.kind === 'data');
    expect(rows.map((row) => [row.cells.number!.text, row.cells.persona!.text, row.cells.mark!.text])).toEqual([
      ['1', 'Алексеев Иван', ''],
      ['2', 'Яковлев Иван', ''],
    ]);
    expect(screen.body.subtitle[0]).toStartWith('Сформирован ');

    const license = e2e.get(LicenseService);
    const original = await e2e.prisma.license.findUniqueOrThrow({ where: { id: 1 } });
    await e2e.prisma.license.update({ where: { id: 1 }, data: { hwidCpuSerial: 'other', hwidMac: 'other', hwidSdCid: 'other' } });
    await license.refresh();
    try {
      expect(license.getState().restricted).toBe(true);
      const res = await viewer.raw(`/reports/evacuation/pdf?territories=${yard}`, { method: 'POST' });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('application/pdf');
      const bytes = new Uint8Array(await res.arrayBuffer());
      expect((await PDFDocument.load(bytes)).getTitle()).toBe(REPORT_MESSAGES.types.evacuation.title);

      const number = (res.headers.get('x-document-number') ?? '').replaceAll('-', '');
      const document = await e2e.prisma.reportDocument.findUniqueOrThrow({ where: { id: number } });
      expect(document.reportType).toBe('evacuation');
      expect(document.periodFrom).toBeNull();
      expect(document.rowCount).toBe(2);
    } finally {
      await e2e.prisma.license.update({
        where: { id: 1 },
        data: { hwidCpuSerial: original.hwidCpuSerial, hwidMac: original.hwidMac, hwidSdCid: original.hwidSdCid },
      });
      await license.refresh();
    }
  });
});
