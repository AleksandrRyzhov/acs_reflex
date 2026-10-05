import { Inject, Injectable } from '@nestjs/common';
import {
  AppException,
  formatErrorMessage,
  PERSONA_CARD_LIMIT,
  personaFullName,
  type AssignCardDto,
  type PersonaCardInfo,
  type PersonaCardOwner,
} from '@reflex/shared';
import type { PersonaCard, User } from '../../../../generated/prisma/client';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import { PrismaService } from '../../../database/prisma.service';
import type { PrismaLike } from '../../../database/transaction.types';
import { AuditWriter } from '../../audit/audit.writer';
import { PersonaHistoryWriter } from '../history/persona-history.writer';
import { freeSlotOrThrow, withOwnerRecheck } from '../identifier-assignment';
import { PersonasRepository } from '../personas.repository';
import { PersonaCardsRepository } from './persona-cards.repository';

/** Имя уникального индекса номера карты — из миграции persona_cards. */
const CARD_NUMBER_INDEX = 'persona_cards_number_key';

@Injectable()
export class PersonaCardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly personas: PersonasRepository,
    private readonly cards: PersonaCardsRepository,
    private readonly audit: AuditWriter,
    private readonly history: PersonaHistoryWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
  ) {}

  /**
   * Выдача карты. Порядок проверок — из задания шага: сотрудник → владелец
   * номера → свободный slot. Блокировка строки сотрудника выстраивает
   * выдачи одному сотруднику в очередь: вторая параллельная выдача увидит
   * слот, занятый первой, а не выберет тот же.
   */
  async assign(personaId: string, dto: AssignCardDto, actor: User): Promise<PersonaCardInfo> {
    const card = await withOwnerRecheck(
      CARD_NUMBER_INDEX,
      () =>
        withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
          const persona = (await this.personas.lockById(tx, personaId))
            ? await this.personas.findById(tx, personaId)
            : null;
          if (!persona) throw new AppException('common.notFound');

          // Владелец — и когда это сам сотрудник: клиент покажет «уже у него».
          const taken = await this.cards.findByNumber(tx, dto.number);
          if (taken) await this.throwIfOwned(tx, taken);

          const slot = freeSlotOrThrow(
            await this.cards.findAllForPersona(tx, personaId),
            PERSONA_CARD_LIMIT,
            'persona.cardLimit',
          );

          const created = await this.cards.create(tx, { personaId, slot, number: dto.number });
          const fio = personaFullName(persona);

          await this.audit.write(tx, {
            type: 'persona.cardAssigned',
            actor,
            target: { persona: { id: personaId, fio } },
            params: { fio, cardNo: created.number },
          });
          await this.history.write(tx, {
            personaId,
            type: 'persona.cardAssigned',
            actor,
            identifierValue: created.number,
          });

          return { result: created };
        }),
      async (cause) => {
        const taken = await this.cards.findByNumber(this.prisma, dto.number);
        if (taken) await this.throwIfOwned(this.prisma, taken, cause);
      },
    );

    return toCardInfo(card);
  }

  /** Отзыв: карта ищется по паре (cardId, personaId) — через чужого сотрудника отозвать нельзя. */
  async revoke(personaId: string, cardId: string, actor: User): Promise<void> {
    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      // Блокировка — чтобы два одновременных отзыва одной карты дали 404, а не 500 на втором delete.
      const persona = (await this.personas.lockById(tx, personaId))
        ? await this.personas.findById(tx, personaId)
        : null;
      if (!persona) throw new AppException('common.notFound');

      const card = await this.cards.findForPersona(tx, personaId, cardId);
      if (!card) throw new AppException('common.notFound');

      await this.cards.deleteById(tx, card.id);
      const fio = personaFullName(persona);

      await this.audit.write(tx, {
        type: 'persona.cardRevoked',
        actor,
        target: { persona: { id: personaId, fio } },
        params: { fio, cardNo: card.number },
      });
      await this.history.write(tx, { personaId, type: 'persona.cardRevoked', actor, identifierValue: card.number });

      return { result: undefined };
    });
  }

  /**
   * Владелец карты — для поиска по карте над списком сотрудников. Номер
   * сравнивается целиком, по уникальному индексу: «карта 123» не должна
   * находить «0012345». У удалённого сотрудника карт нет (их отзывает
   * удаление), но владельца всё равно читаем через репозиторий — он
   * фильтрует удалённых.
   */
  async findOwner(cardNo: string): Promise<PersonaCardOwner> {
    const card = await this.cards.findByNumber(this.prisma, cardNo);
    const owner = card ? await this.personas.findById(this.prisma, card.personaId) : null;
    if (!owner) throw new AppException('persona.cardNotFound', { cardNo });
    return { personaId: owner.id, fio: personaFullName(owner) };
  }

  /**
   * `persona.cardTaken` с id и ФИО владельца. Если владелец уже не активен
   * (его удаляют в эту же секунду — удаление отзовёт и карту), ошибку не
   * бросаем: решит уникальный индекс, а при P2002 — повторное чтение.
   */
  private async throwIfOwned(db: PrismaLike, card: PersonaCard, cause?: unknown): Promise<void> {
    const owner = await this.personas.findById(db, card.personaId);
    if (!owner) return;

    const params = { cardNo: card.number, fio: personaFullName(owner), personaId: owner.id };
    throw new AppException('persona.cardTaken', params, {
      fieldErrors: { number: formatErrorMessage('persona.cardTaken', params) },
      cause,
    });
  }
}

function toCardInfo(card: PersonaCard): PersonaCardInfo {
  return { id: card.id, number: card.number, createdAt: card.createdAt.toISOString() };
}
