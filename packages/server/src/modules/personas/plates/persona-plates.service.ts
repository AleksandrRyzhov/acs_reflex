import { Inject, Injectable } from '@nestjs/common';
import {
  AppException,
  formatErrorMessage,
  normalizePlateNumber,
  PERSONA_PLATE_LIMIT,
  personaFullName,
  type AssignPlateDto,
  type PersonaPlateInfo,
} from '@reflex/shared';
import type { PersonaPlate, User } from '../../../../generated/prisma/client';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import { PrismaService } from '../../../database/prisma.service';
import type { PrismaLike } from '../../../database/transaction.types';
import { AuditWriter } from '../../audit/audit.writer';
import { PersonaHistoryWriter } from '../history/persona-history.writer';
import { freeSlotOrThrow, withOwnerRecheck } from '../identifier-assignment';
import { PersonasRepository } from '../personas.repository';
import { PersonaPlatesRepository } from './persona-plates.repository';

/** Имя уникального индекса нормализованного номера — из миграции persona_plates. */
const PLATE_NUMBER_INDEX = 'persona_plates_number_key';

/**
 * Автономера (шаг 66) — повторяет выдачу карт (шаг 65); новое только
 * нормализация. Уникальность и поиск — по нормальной форме, в событиях —
 * исходная, как её ввёл оператор (в журнале видно, что именно набирали).
 */
@Injectable()
export class PersonaPlatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly personas: PersonasRepository,
    private readonly plates: PersonaPlatesRepository,
    private readonly audit: AuditWriter,
    private readonly history: PersonaHistoryWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
  ) {}

  /** Порядок проверок тот же, что у карт: сотрудник → владелец номера → свободный slot. */
  async assign(personaId: string, dto: AssignPlateDto, actor: User): Promise<PersonaPlateInfo> {
    const originalNumber = dto.number;
    const number = normalizePlateNumber(originalNumber);
    // Схема уже отвергла такой ввод (plateNumberSchema) — ветка на случай
    // вызова сервиса в обход контроллера, чтобы не вставлять null.
    if (number === null) throw new AppException('common.validation');

    const plate = await withOwnerRecheck(
      PLATE_NUMBER_INDEX,
      () =>
        withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
          const persona = (await this.personas.lockById(tx, personaId))
            ? await this.personas.findById(tx, personaId)
            : null;
          if (!persona) throw new AppException('common.notFound');

          // Владелец — и когда это сам сотрудник: клиент покажет «уже у него».
          const taken = await this.plates.findByNumber(tx, number);
          if (taken) await this.throwIfOwned(tx, taken);

          const slot = freeSlotOrThrow(
            await this.plates.findAllForPersona(tx, personaId),
            PERSONA_PLATE_LIMIT,
            'persona.plateLimit',
          );

          const created = await this.plates.create(tx, { personaId, slot, number, originalNumber });
          const fio = personaFullName(persona);

          await this.audit.write(tx, {
            type: 'persona.plateAssigned',
            actor,
            target: { persona: { id: personaId, fio } },
            params: { fio, plateNo: created.originalNumber },
          });
          await this.history.write(tx, {
            personaId,
            type: 'persona.plateAssigned',
            actor,
            identifierValue: created.originalNumber,
          });

          return { result: created };
        }),
      async (cause) => {
        const taken = await this.plates.findByNumber(this.prisma, number);
        if (taken) await this.throwIfOwned(this.prisma, taken, cause);
      },
    );

    return toPlateInfo(plate);
  }

  /** Отзыв: номер ищется по паре (plateId, personaId) — через чужого сотрудника открепить нельзя. */
  async revoke(personaId: string, plateId: string, actor: User): Promise<void> {
    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      // Блокировка — чтобы два одновременных отзыва одного номера дали 404, а не 500 на втором delete.
      const persona = (await this.personas.lockById(tx, personaId))
        ? await this.personas.findById(tx, personaId)
        : null;
      if (!persona) throw new AppException('common.notFound');

      const plate = await this.plates.findForPersona(tx, personaId, plateId);
      if (!plate) throw new AppException('common.notFound');

      await this.plates.deleteById(tx, plate.id);
      const fio = personaFullName(persona);

      await this.audit.write(tx, {
        type: 'persona.plateRevoked',
        actor,
        target: { persona: { id: personaId, fio } },
        params: { fio, plateNo: plate.originalNumber },
      });
      await this.history.write(tx, {
        personaId,
        type: 'persona.plateRevoked',
        actor,
        identifierValue: plate.originalNumber,
      });

      return { result: undefined };
    });
  }

  /**
   * `persona.plateTaken` с id и ФИО владельца; `plateNo` — нормализованный:
   * именно он совпал, а исходные формы у двух операторов могут различаться
   * (кириллица и латиница). Неактивного владельца пропускаем — как у карт.
   */
  private async throwIfOwned(db: PrismaLike, plate: PersonaPlate, cause?: unknown): Promise<void> {
    const owner = await this.personas.findById(db, plate.personaId);
    if (!owner) return;

    const params = { plateNo: plate.number, fio: personaFullName(owner), personaId: owner.id };
    throw new AppException('persona.plateTaken', params, {
      fieldErrors: { number: formatErrorMessage('persona.plateTaken', params) },
      cause,
    });
  }
}

function toPlateInfo(plate: PersonaPlate): PersonaPlateInfo {
  return {
    id: plate.id,
    number: plate.number,
    originalNumber: plate.originalNumber,
    createdAt: plate.createdAt.toISOString(),
  };
}
