import { Injectable } from '@nestjs/common';
import {
  AppException,
  REPORT_MESSAGES,
  personaFullName,
  type PresencePerson,
  type PresenceQueryDto,
  type PresenceSnapshot,
  type PresenceSummary,
  type PresenceZone,
} from '@reflex/shared';
import { isQueryCanceled } from '../../../common/database/prisma-errors';
import { PrismaService } from '../../../database/prisma.service';
import type { TransactionClient } from '../../../database/transaction.types';
import { DepartmentsRepository } from '../../departments/departments.repository';
import { DevicesRepository } from '../../devices/devices.repository';
import { PersonasRepository } from '../../personas/personas.repository';
import { TerritoriesRepository } from '../../territories/territories.repository';
import { presenceSql, type PresenceScope } from '../sql/presence.sql';

/** Строка `presenceSql`. */
interface PresenceRow {
  persona_id: string;
  department_id: string;
  territory_id: number;
  since: Date;
  device_id: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Транзакция табло — чуть дольше `statement_timeout` (5 с): отменить запрос должен Postgres. */
const TRANSACTION_TIMEOUT_MS = 7_000;
const TRANSACTION_MAX_WAIT_MS = 5_000;

/**
 * «Кто на объекте» (шаг 145, ADR-0029, п. 4): снимок по `presenceSql` — для
 * табло (`GET /presence`), плашки на главной и отчётов `presence`/`evacuation`.
 *
 * Табло идёт мимо лимитера отчётов (его зовут на каждый проход), но в своей
 * транзакции `READ ONLY` с `statement_timeout = '5s'`. Отчёты зовут `read` в
 * транзакции каркаса — под лимитером.
 */
@Injectable()
export class PresenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly departments: DepartmentsRepository,
    private readonly personas: PersonasRepository,
    private readonly territories: TerritoriesRepository,
    private readonly devices: DevicesRepository,
  ) {}

  snapshot(query: PresenceQueryDto, now: Date = new Date()): Promise<PresenceSnapshot> {
    return this.readOnly(async (tx) => {
      const departmentIds =
        query.departments && query.includeNested
          ? await this.departments.findSubtreeIdsMany(tx, query.departments)
          : query.departments;
      return this.read(tx, { now, departmentIds, territoryIds: query.territories });
    });
  }

  /** Плашка на главной: зоны и общее число — без имён сотрудников. */
  summary(now: Date = new Date()): Promise<PresenceSummary> {
    return this.readOnly(async (tx) => {
      const zones = await this.zones(tx, await this.rows(tx, { now }), undefined);
      return { generatedAt: now.toISOString(), zones, total: zones.reduce((sum, zone) => sum + zone.count, 0) };
    });
  }

  /** Снимок в транзакции вызывающего: подразделения в `scope` уже раскрыты. */
  async read(tx: TransactionClient, scope: PresenceScope): Promise<PresenceSnapshot> {
    const rows = await this.rows(tx, scope);
    const zones = await this.zones(tx, rows, scope.territoryIds);
    const people = await this.people(tx, rows, scope.now);
    const doors = await this.devices.findExitButtonOnlyDoors(tx);
    return {
      generatedAt: scope.now.toISOString(),
      zones,
      people,
      exitButtonOnlyDoors: doors.map((door) => ({ deviceId: door.id, name: door.name })),
    };
  }

  private rows(tx: TransactionClient, scope: PresenceScope): Promise<PresenceRow[]> {
    return tx.$queryRaw<PresenceRow[]>(presenceSql(scope));
  }

  /**
   * Нескрытые зоны — все, и с нулём (табло отличает «никого нет» от «зон нет»);
   * скрытая — только если в ней кто-то числится. По убыванию числа, затем по имени.
   */
  private async zones(
    tx: TransactionClient,
    rows: readonly PresenceRow[],
    territoryIds: readonly number[] | undefined,
  ): Promise<PresenceZone[]> {
    const counts = new Map<number, number>();
    for (const row of rows) counts.set(row.territory_id, (counts.get(row.territory_id) ?? 0) + 1);

    const zones = new Map<number, PresenceZone>();
    for (const zone of await this.devices.findActiveZones(tx)) {
      zones.set(zone.id, { territoryId: zone.id, name: zone.name, deleted: false, count: counts.get(zone.id) ?? 0 });
    }
    const occupied = await this.territories.findNamesByIdsIncludingDeleted(tx, [...counts.keys()]);
    for (const [id, zone] of occupied) {
      if (!zones.has(id)) zones.set(id, { territoryId: id, name: zone.name, deleted: zone.deleted, count: counts.get(id)! });
    }

    const shown = territoryIds === undefined ? null : new Set(territoryIds);
    return [...zones.values()]
      .filter((zone) => shown === null || shown.has(zone.territoryId))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ru'));
  }

  /** По ФИО; имена — текущие (сотрудники активные, подразделение не удаляется при людях). */
  private async people(tx: TransactionClient, rows: readonly PresenceRow[], now: Date): Promise<PresencePerson[]> {
    // По запросу на вид; последовательно — у транзакции одно соединение.
    const personas = await this.personas.findNamesByIdsIncludingDeleted(tx, rows.map((row) => row.persona_id));
    const departments = await this.departments.findNamesByIds(tx, rows.map((row) => row.department_id));
    const devices = await this.devices.findNamesByIds(tx, rows.map((row) => row.device_id));

    return rows
      .map((row): PresencePerson => {
        const persona = personas.get(row.persona_id);
        return {
          personaId: row.persona_id,
          name: persona ? personaFullName(persona) : REPORT_MESSAGES.empty,
          departmentId: row.department_id,
          departmentName: departments.get(row.department_id) ?? REPORT_MESSAGES.empty,
          territoryId: row.territory_id,
          since: row.since.toISOString(),
          deviceName: devices.get(row.device_id) ?? null,
          overDay: now.getTime() - row.since.getTime() > DAY_MS,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'ru') || a.since.localeCompare(b.since));
  }

  private async readOnly<T>(work: (tx: TransactionClient) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SET TRANSACTION READ ONLY`;
          await tx.$executeRaw`SET LOCAL statement_timeout = '5s'`;
          // DISTINCT ON сортирует проходы 14 дней (~66 тыс. строк на 2000 человек): при
          // 4 МБ по умолчанию — сортировка на диске, ~390 мс; с 16 МБ — в памяти, ~100 мс (шаг 157).
          await tx.$executeRaw`SET LOCAL work_mem = '16MB'`;
          return work(tx);
        },
        { timeout: TRANSACTION_TIMEOUT_MS, maxWait: TRANSACTION_MAX_WAIT_MS },
      );
    } catch (error) {
      if (isQueryCanceled(error)) throw new AppException('reports.presenceTimeout', undefined, { cause: error });
      throw error;
    }
  }
}
