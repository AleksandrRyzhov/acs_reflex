import { Inject, Injectable } from '@nestjs/common';
import { AppException, formatErrorMessage, personaFullName, type SetPinDto } from '@reflex/shared';
import type { User } from '../../../../generated/prisma/client';
import { isUniqueViolation, violatedConstraint } from '../../../common/database/prisma-errors';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import { PrismaService } from '../../../database/prisma.service';
import { AuditWriter } from '../../audit/audit.writer';
import { PersonaHistoryWriter } from '../history/persona-history.writer';
import { PersonasRepository } from '../personas.repository';
import { PersonaPinsRepository } from './persona-pins.repository';
import { PIN_CIPHER, type PinCipher } from './pin-cipher';
import { PinKeyCheckService } from './pin-key-check.service';

/** Имя уникального индекса HMAC пина — из миграции persona_pins. */
const PIN_LOOKUP_INDEX = 'persona_pins_lookup_hmac_key';

/**
 * Установка и сброс пин-кода (шаг 67, ADR-0009). Сам пин живёт здесь только
 * до шифрования: дальше — в Prisma, в журнал, в ответ — уходят лишь
 * шифртекст, HMAC и `fio` (запрет №6 в CLAUDE.md).
 */
@Injectable()
export class PersonaPinsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly personas: PersonasRepository,
    private readonly pins: PersonaPinsRepository,
    private readonly keyCheck: PinKeyCheckService,
    @Inject(PIN_CIPHER) private readonly cipher: PinCipher,
    private readonly audit: AuditWriter,
    private readonly history: PersonaHistoryWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
  ) {}

  async set(personaId: string, dto: SetPinDto, actor: User): Promise<void> {
    // Чужой ключ: новый HMAC не совпал бы со старыми — уникальность сломалась бы молча.
    if (this.keyCheck.mismatch) throw new AppException('persona.pinKeyMismatch');

    // Криптография — до транзакции: внутри неё только БД (docs/PATTERNS.md).
    const encrypted = this.cipher.encrypt(personaId, dto.pin);
    const lookup = this.cipher.lookup(dto.pin);

    try {
      await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        const persona = (await this.personas.lockById(tx, personaId))
          ? await this.personas.findById(tx, personaId)
          : null;
        if (!persona) throw new AppException('common.notFound');

        const taken = await this.pins.findByLookup(tx, lookup);
        if (taken && taken.personaId !== personaId) throw pinTaken();
        // Тот же пин тому же сотруднику — ничего не меняется, событие не пишем.
        if (taken) return { result: undefined };

        await this.pins.upsert(tx, personaId, encrypted, lookup);
        const fio = personaFullName(persona);

        await this.audit.write(tx, {
          type: 'persona.pinSet',
          actor,
          target: { persona: { id: personaId, fio } },
          params: { fio },
        });
        // Без identifierValue — запрет №6: ни пина, ни маски, ни длины.
        await this.history.write(tx, { personaId, type: 'persona.pinSet', actor });

        return { result: undefined };
      });
    } catch (error) {
      // Гонка: тот же пин назначили другому между проверкой и коммитом.
      if (isUniqueViolation(error) && violatedConstraint(error) === PIN_LOOKUP_INDEX) throw pinTaken(error);
      throw error;
    }
  }

  /** Сброс: пина нет — ничего не делаем и событие не пишем. Ключ не нужен — работает и при mismatch. */
  async clear(personaId: string, actor: User): Promise<void> {
    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      const persona = (await this.personas.lockById(tx, personaId))
        ? await this.personas.findById(tx, personaId)
        : null;
      if (!persona) throw new AppException('common.notFound');

      if (!(await this.pins.deleteForPersona(tx, personaId))) return { result: undefined };
      const fio = personaFullName(persona);

      await this.audit.write(tx, {
        type: 'persona.pinCleared',
        actor,
        target: { persona: { id: personaId, fio } },
        params: { fio },
      });
      await this.history.write(tx, { personaId, type: 'persona.pinCleared', actor });

      return { result: undefined };
    });
  }
}

/**
 * Без `params` и без владельца — осознанно: «пин занят у Иванова» раскрыл бы
 * чужой пин (ADR-0009, «Компромиссы»).
 */
function pinTaken(cause?: unknown): AppException {
  return new AppException('persona.pinTaken', undefined, {
    fieldErrors: { pin: formatErrorMessage('persona.pinTaken') },
    cause,
  });
}
