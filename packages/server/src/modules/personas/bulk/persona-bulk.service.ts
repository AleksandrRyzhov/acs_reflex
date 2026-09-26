import { Inject, Injectable } from '@nestjs/common';
import {
  AppException,
  BULK_MAX_PERSONAS,
  BULK_PREVIEW_SAMPLE_SIZE,
  localDateString,
  personaFullName,
  UI_MESSAGES,
  type BulkApplyResult,
  type BulkCondition,
  type BulkDeleteDto,
  type BulkOperation,
  type BulkOperationSummary,
  type BulkPreview,
  type BulkPreviewDto,
  type BulkUpdateDto,
  type BulkUpdateOperation,
} from '@reflex/shared';
import type { User } from '../../../../generated/prisma/client';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import { PrismaService } from '../../../database/prisma.service';
import type { TransactionClient } from '../../../database/transaction.types';
import { AuditWriter, type AuditTarget } from '../../audit/audit.writer';
import { PersonaCardsRepository } from '../cards/persona-cards.repository';
import { PersonaHistoryWriter, type PersonaHistoryInput } from '../history/persona-history.writer';
import type { PersonaLabels } from '../history/persona-labels';
import { PersonaFilterService } from '../persona-filter.service';
import { PersonasRepository, type BulkPersonaUpdate } from '../personas.repository';
import { PersonaPinsRepository } from '../pin/persona-pins.repository';
import { PersonaPlatesRepository } from '../plates/persona-plates.repository';
import { PersonaBulkPlanner, type BulkPlan } from './persona-bulk.planner';

/**
 * Предел транзакции массовой операции. Умолчание Prisma — 5 с: тысяча
 * сотрудников на Pi подходит к нему вплотную, пять тысяч — точно за ним,
 * и оборванная транзакция откатилась бы целиком с 500 для оператора.
 * Минута — с запасом на BULK_MAX_PERSONAS на медленной SD-карте; дольше
 * держать блокировки тысяч сотрудников уже хуже, чем отказать.
 */
const BULK_TRANSACTION_TIMEOUT_MS = 60_000;

@Injectable()
export class PersonaBulkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly filters: PersonaFilterService,
    private readonly planner: PersonaBulkPlanner,
    private readonly personas: PersonasRepository,
    private readonly cards: PersonaCardsRepository,
    private readonly plates: PersonaPlatesRepository,
    private readonly pins: PersonaPinsRepository,
    private readonly audit: AuditWriter,
    private readonly history: PersonaHistoryWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
  ) {}

  /**
   * Кого и как изменит операция — ничего не пишет и транзакцию не открывает.
   * `today` и `fingerprint` возвращаются клиенту: применение (шаг 76)
   * пересчитает план на ту же дату и сверит отпечаток.
   */
  async preview(dto: BulkPreviewDto): Promise<BulkPreview> {
    const today = localDateString(new Date());
    const where = await this.filters.toBulkWhere(this.prisma, dto.conditions, today);
    const plan = await this.planner.plan(this.prisma, where, dto.operation);

    const revoked =
      dto.operation.kind === 'delete'
        ? plan.affected.reduce(
            (sum, { persona }) => ({
              cards: sum.cards + persona.cards.length,
              plates: sum.plates + persona.plates.length,
              pins: sum.pins + (persona._count.pins > 0 ? 1 : 0),
            }),
            { cards: 0, plates: 0, pins: 0 },
          )
        : null;

    return {
      today,
      fingerprint: plan.fingerprint,
      matchedCount: plan.matched,
      affectedCount: plan.affected.length,
      unchangedCount: plan.unchanged,
      conflictCount: plan.conflicts.length,
      sample: plan.affected.slice(0, BULK_PREVIEW_SAMPLE_SIZE).map(({ persona, changes }) => ({
        id: persona.id,
        fio: personaFullName(persona),
        department: plan.labels.department(persona.departmentId),
        changes,
      })),
      conflictSample: plan.conflicts.slice(0, BULK_PREVIEW_SAMPLE_SIZE).map(({ persona, after }) => ({
        id: persona.id,
        fio: personaFullName(persona),
        // Конфликт по определению — обе даты заданы (см. PersonaBulkPlanner.plan).
        validFrom: after.validFrom!,
        validUntil: after.validUntil!,
      })),
      revoked,
    };
  }

  /**
   * Применить изменение ровно к тем, кого оператор видел в предпросмотре.
   * Одно событие на всю операцию (шаг 35), запись истории — у каждого затронутого.
   */
  async applyUpdate(dto: BulkUpdateDto, actor: User): Promise<BulkApplyResult> {
    return withDomainEvents(
      this.prisma,
      this.domainEvents,
      this.outbox,
      async (tx) => {
        const plan = await this.lockAndPlan(tx, dto.conditions, dto.operation, dto.today);
        this.assertFingerprint(plan, dto.fingerprint);

        const conflict = plan.conflicts[0];
        if (conflict) {
          throw new AppException('persona.bulkValidityConflict', {
            count: plan.conflicts.length,
            fio: personaFullName(conflict.persona),
            personaId: conflict.persona.id,
          });
        }

        if (plan.affected.length === 0) return { result: { affectedCount: 0 } };

        // Только из affected: у кого значение уже целевое, UPDATE не трогает —
        // не меняется updatedAt и не появляется запись в истории.
        const ids = plan.affected.map(({ persona }) => persona.id);
        await this.personas.updateManyByIds(tx, ids, updateData(dto.operation));

        await this.history.writeMany(
          tx,
          plan.affected.map(({ persona, changes }) => ({
            personaId: persona.id,
            type: 'persona.bulkUpdated',
            actor,
            changes,
          })),
        );

        const { summary, target } = describeOperation(dto.operation, plan.labels);
        await this.audit.write(tx, {
          type: 'persona.bulkUpdated',
          actor,
          target,
          affectedCount: ids.length,
          params: { operation: UI_MESSAGES.personaBulk.operationSummary(summary), count: ids.length },
        });

        return { result: { affectedCount: ids.length } };
      },
      { timeout: BULK_TRANSACTION_TIMEOUT_MS },
    );
  }

  /**
   * Удаление пачкой — то же, что одиночное (PersonasService.remove): отзывает
   * карты, автономера и пин-коды, фото оставляет. Но запросов — по одному
   * на пачку, событие — одно на всех, подробности — в истории каждого.
   */
  async applyDelete(dto: BulkDeleteDto, actor: User): Promise<BulkApplyResult> {
    return withDomainEvents(
      this.prisma,
      this.domainEvents,
      this.outbox,
      async (tx) => {
        const plan = await this.lockAndPlan(tx, dto.conditions, { kind: 'delete' }, dto.today);
        this.assertFingerprint(plan, dto.fingerprint);

        if (plan.affected.length === 0) return { result: { affectedCount: 0 } };

        // Карты и номера читаются после блокировки: выдача, идущая в эту же
        // секунду, держит ту же строку сотрудника (см. PersonasService.remove).
        const ids = plan.affected.map(({ persona }) => persona.id);
        const cards = await this.cards.findAllForPersonas(tx, ids);
        const plates = await this.plates.findAllForPersonas(tx, ids);
        const pinOwners = await this.pins.findPersonaIdsWithPin(tx, ids);

        await this.cards.deleteAllForPersonas(tx, ids);
        await this.plates.deleteAllForPersonas(tx, ids);
        await this.pins.deleteForPersonas(tx, ids);
        await this.personas.softDeleteMany(tx, ids);

        // Порядок массива задаёт id записей (шаг 71): удаление — последним,
        // чтобы в ленте каждого (новые сверху) оно стояло над своими отзывами.
        const entries: PersonaHistoryInput[] = [
          ...cards.map((card) => ({
            personaId: card.personaId,
            type: 'persona.cardRevoked' as const,
            actor,
            identifierValue: card.number,
          })),
          ...plates.map((plate) => ({
            personaId: plate.personaId,
            type: 'persona.plateRevoked' as const,
            actor,
            identifierValue: plate.originalNumber,
          })),
          // Без identifierValue: пин не пишется никуда (запрет №6).
          ...pinOwners.map((personaId) => ({ personaId, type: 'persona.pinCleared' as const, actor })),
          ...ids.map((personaId) => ({ personaId, type: 'persona.bulkDeleted' as const, actor })),
        ];
        await this.history.writeMany(tx, entries);

        await this.audit.write(tx, {
          type: 'persona.bulkDeleted',
          actor,
          affectedCount: ids.length,
          params: {
            count: ids.length,
            cardCount: cards.length,
            plateCount: plates.length,
            pinCount: pinOwners.length,
          },
        });

        return { result: { affectedCount: ids.length } };
      },
      { timeout: BULK_TRANSACTION_TIMEOUT_MS },
    );
  }

  /**
   * Отбор, блокировка и план — общий для изменения и удаления.
   *
   * План строится после блокировки той же функцией, что и предпросмотр:
   * кого успели изменить или удалить до неё, план увидит уже изменённым;
   * кто подошёл под условия после выборки ids, в план не попадёт — и в обоих
   * случаях отпечаток разойдётся с предпросмотром.
   */
  private async lockAndPlan(
    tx: TransactionClient,
    conditions: readonly BulkCondition[],
    operation: BulkOperation,
    today: string,
  ): Promise<BulkPlan> {
    const where = await this.filters.toBulkWhere(tx, conditions, today);
    const ids = await this.personas.findIdsForBulk(tx, where);
    // До блокировки: держать FOR UPDATE на тысячах строк ради отказа незачем.
    if (ids.length > BULK_MAX_PERSONAS) {
      throw new AppException('persona.bulkTooLarge', { count: ids.length, max: BULK_MAX_PERSONAS });
    }
    await this.personas.lockManyByIds(tx, ids);
    return this.planner.plan(tx, { AND: [where, { id: { in: ids } }] }, operation);
  }

  private assertFingerprint(plan: BulkPlan, fingerprint: string): void {
    if (plan.fingerprint !== fingerprint) {
      throw new AppException('persona.bulkSelectionChanged', { count: plan.affected.length });
    }
  }
}

/** Данные одного UPDATE для всех. У срока — только те даты, что не `keep`. */
function updateData(operation: BulkUpdateOperation): BulkPersonaUpdate {
  switch (operation.kind) {
    case 'accessGroup':
      return { accessGroupId: operation.accessGroupId };
    case 'department':
      return { departmentId: operation.departmentId };
    case 'position':
      return { positionId: operation.positionId };
    case 'validity': {
      const data: BulkPersonaUpdate = {};
      if (operation.validFrom.mode !== 'keep') {
        data.validFrom = operation.validFrom.mode === 'set' ? operation.validFrom.date : null;
      }
      if (operation.validUntil.mode !== 'keep') {
        data.validUntil = operation.validUntil.mode === 'set' ? operation.validUntil.date : null;
      }
      return data;
    }
  }
}

/**
 * Текст операции для события и его предметная сущность — новая группа,
 * подразделение или должность. У подразделения в снимок идёт путь, а не имя:
 * в журнале «Завод / Цех 1» узнаётся, а «Цех 1» может встречаться не раз.
 */
function describeOperation(
  operation: BulkUpdateOperation,
  labels: PersonaLabels,
): { summary: BulkOperationSummary; target?: AuditTarget } {
  switch (operation.kind) {
    case 'accessGroup': {
      const name = labels.accessGroup(operation.accessGroupId);
      return { summary: { kind: 'accessGroup', name }, target: { accessGroup: { id: operation.accessGroupId, name } } };
    }
    case 'department': {
      const path = labels.department(operation.departmentId);
      return {
        summary: { kind: 'department', path },
        target: { department: { id: operation.departmentId, name: path } },
      };
    }
    case 'position': {
      if (operation.positionId === null) return { summary: { kind: 'position', name: null } };
      const name = labels.position(operation.positionId);
      return { summary: { kind: 'position', name }, target: { position: { id: operation.positionId, name } } };
    }
    case 'validity':
      return { summary: { kind: 'validity' } };
  }
}
