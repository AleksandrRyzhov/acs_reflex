import { Inject, Injectable } from '@nestjs/common';
import {
  AppException,
  formatErrorMessage,
  normalizePersonaName,
  personaFullName,
  type DeletedPersonaListQueryDto,
  type DeletedPersonaPage,
  type PersonaDepartmentCounts,
  type PersonaDetail,
  type PersonaGender,
  type PersonaListPage,
  type PersonaListQueryDto,
  type PersonaReference,
  type PersonaRestoreResult,
  type PersonaSort,
  type PhotoRejectionNotice,
  type RestorePersonaDto,
  type SavePersonaDto,
  type PersonaSearchField,
  PHOTO_FILTER_STATUSES,
  VALIDITY_STATUSES,
} from '@reflex/shared';
import type { Prisma, User } from '../../../generated/prisma/client';
import { isForeignKeyViolation, isUniqueViolation, violatedConstraint } from '../../common/database/prisma-errors';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../common/events/outbox-poker';
import { withDomainEvents } from '../../common/events/with-domain-events';
import type { PrismaLike, TransactionClient } from '../../database/transaction.types';
import { PrismaService } from '../../database/prisma.service';
import { AccessGroupsRepository } from '../access-groups/access-groups.repository';
import { AuditWriter } from '../audit/audit.writer';
import { DepartmentsRepository } from '../departments/departments.repository';
import { PositionsRepository } from '../positions/positions.repository';
import { PersonaCardsRepository } from './cards/persona-cards.repository';
import { diffPersona } from './history/persona-diff';
import { PersonaHistoryRepository } from './history/persona-history.repository';
import { PersonaHistoryWriter } from './history/persona-history.writer';
import { PersonaLabelsLoader } from './history/persona-labels';
import { personaState, stateFromDto } from './history/persona-state';
import { PersonaFilterService } from './persona-filter.service';
import { buildSearchWhere } from './persona-search.where';
import { PersonasRepository, personaValidity, type PersonaWithReferences } from './personas.repository';
import { photoThumbUrl, photoVerdict, toPersonaPhotoInfo, toPhotoDiscardInfo, toRejectReason } from './photo/photo-info';
import { PersonaPinsRepository } from './pin/persona-pins.repository';
import { PersonaPlatesRepository } from './plates/persona-plates.repository';

/** Частичный уникальный индекс табельного номера среди неудалённых (шаг 57). */
const PERSONNEL_NUMBER_INDEX = 'personas_personnel_number_active_key';

/** Сколько отказ по фото считается свежим для уведомления — как тревога двери (шаг 105). */
const PHOTO_REJECTION_WINDOW_MS = 10 * 60_000;
/** Больше за десять минут не бывает и при первой заливке терминала: уведомление всё равно сводное. */
const PHOTO_REJECTION_LIMIT = 200;

@Injectable()
export class PersonasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: PersonasRepository,
    private readonly departments: DepartmentsRepository,
    private readonly accessGroups: AccessGroupsRepository,
    private readonly positions: PositionsRepository,
    private readonly filters: PersonaFilterService,
    private readonly cards: PersonaCardsRepository,
    private readonly plates: PersonaPlatesRepository,
    private readonly pins: PersonaPinsRepository,
    private readonly audit: AuditWriter,
    private readonly history: PersonaHistoryWriter,
    private readonly historyReader: PersonaHistoryRepository,
    private readonly labels: PersonaLabelsLoader,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
  ) {}

  /**
   * Справочник для формы: подразделения, должности, группы доступа —
   * под правом `personas.view`, независимо от прав на сами справочники
   * (тот же приём, что и у AccessGroupsService.reference, шаг 54).
   */
  async reference(): Promise<PersonaReference> {
    const [departments, positions, accessGroups] = await Promise.all([
      this.departments.findAll(this.prisma),
      this.positions.findAll(this.prisma),
      this.accessGroups.findAll(this.prisma),
    ]);
    return {
      departments: departments.map((department) => ({
        id: department.id,
        name: department.name,
        parentId: department.parentId,
        sortOrder: department.sortOrder,
      })),
      positions: positions.map((position) => ({ id: position.id, name: position.name })),
      accessGroups: accessGroups.map((accessGroup) => ({ id: accessGroup.id, name: accessGroup.name })),
    };
  }

  /**
   * Свежие отказы терминалов по фото — уведомление на любом экране. Окно —
   * как у тревог двери: клиент запоминает первый ответ и показывает только
   * новые, а отказ, пришедший без связи, не теряется, пока он свежий.
   */
  async photoRejections(): Promise<PhotoRejectionNotice[]> {
    const since = new Date(Date.now() - PHOTO_REJECTION_WINDOW_MS);
    const rows = await this.repository.findRecentPhotoRejections(this.prisma, since, PHOTO_REJECTION_LIMIT);
    return rows.map((row) => ({
      personaId: row.id,
      fio: personaFullName(row),
      reason: toRejectReason(row.reason),
      deviceId: row.deviceId,
      deviceName: row.deviceName,
      checkedAt: row.at.toISOString(),
      photoRemoved: row.photoRemoved,
    }));
  }

  /** Число активных сотрудников по подразделению — только прямые, сумму по поддереву считает клиент. */
  async departmentCounts(): Promise<PersonaDepartmentCounts> {
    const counts = await this.repository.countActiveByDepartment(this.prisma);
    return Object.fromEntries(counts);
  }

  /**
   * Страница списка сотрудников (шаг 59): поиск + обычная постраничная
   * выдача по номерам страниц (не keyset — набор стабилен, оператору
   * нужны «страница N из M», см. задание шага). Фильтр (шаг 63) и поиск
   * объединяются по И; `deletedAt: null` по-прежнему ставит репозиторий.
   */
  async list(query: PersonaListQueryDto): Promise<PersonaListPage> {
    const [filterWhere, searchWhere] = await Promise.all([
      this.filters.toWhere(this.prisma, query.filter),
      this.searchWhere(query.q, query.field),
    ]);
    const where: Prisma.PersonaWhereInput = { AND: [filterWhere, searchWhere] };
    const orderBy = buildOrderBy(query.sort, query.order);
    const skip = (query.page - 1) * query.pageSize;

    const [rows, total] = await Promise.all([
      this.repository.findPage(this.prisma, { where, orderBy, skip, take: query.pageSize }),
      this.repository.count(this.prisma, where),
    ]);

    return {
      items: rows.map(toListItem),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Поиск по выбранному полю. Срок доступа и фото — не текст, а статус:
   * их условие строит фильтр (шаг 64), тот же, что у `?val=` и `?photo=`,
   * чтобы «Истёк» в поиске и в фильтре значило одно и то же.
   * Неизвестный статус — пустая выдача, а не «все».
   */
  private async searchWhere(q: string | undefined, field: PersonaSearchField): Promise<Prisma.PersonaWhereInput> {
    if (!q) return {};
    if (field === 'validity') {
      const status = VALIDITY_STATUSES.find((value) => value === q);
      return status ? this.filters.toWhere(this.prisma, { validity: [status] }) : { id: { in: [] } };
    }
    if (field === 'photo') {
      const status = PHOTO_FILTER_STATUSES.find((value) => value === q);
      return status ? this.filters.toWhere(this.prisma, { photo: [status] }) : { id: { in: [] } };
    }
    return buildSearchWhere(q, field);
  }

  /**
   * Корзина удалённых (шаг 78): тот же поиск, что в списке. «Кто удалил» —
   * одним запросом к истории на всю страницу, после неё: нужны id страницы.
   */
  async listDeleted(query: DeletedPersonaListQueryDto): Promise<DeletedPersonaPage> {
    const where = buildSearchWhere(query.q);
    const skip = (query.page - 1) * query.pageSize;

    const [rows, total] = await Promise.all([
      this.repository.findDeletedPage(this.prisma, { where, skip, take: query.pageSize }),
      this.repository.countDeleted(this.prisma, where),
    ]);
    const deletedBy = await this.historyReader.findLatestDeletions(
      this.prisma,
      rows.map((row) => row.id),
    );

    return {
      items: rows.map((persona) => ({
        id: persona.id,
        fio: personaFullName(persona),
        personnelNumber: persona.personnelNumber,
        department: persona.department,
        position: persona.position,
        accessGroup: persona.accessGroup,
        // В выборке только удалённые — deletedAt заполнен всегда.
        deletedAt: persona.deletedAt!.toISOString(),
        deletedBy: deletedBy.get(persona.id) ?? null,
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async get(id: string): Promise<PersonaDetail> {
    const persona = await this.repository.findById(this.prisma, id);
    if (!persona) throw new AppException('common.notFound');
    return toPersonaDetail(persona);
  }

  async create(dto: SavePersonaDto, actor: User): Promise<PersonaDetail> {
    const searchName = normalizePersonaName(dto);

    if (!dto.confirmDuplicateFio) {
      await this.assertNoDuplicateFio(this.prisma, searchName);
    }

    const created = await this.wrapConstraintViolations(dto, async () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        await this.assertReferencesExist(tx, dto);
        await this.assertPersonnelNumberFree(tx, dto.personnelNumber);

        const persona = await this.repository.create(tx, dto, searchName);
        const fio = personaFullName(persona);

        await this.audit.write(tx, {
          type: 'persona.created',
          actor,
          target: { persona: { id: persona.id, fio } },
          params: { fio },
        });

        const labels = await this.labels.load(tx);
        await this.history.write(tx, {
          personaId: persona.id,
          type: 'persona.created',
          actor,
          changes: diffPersona(null, personaState(persona), labels),
        });

        return { result: persona };
      }),
    );

    return toPersonaDetail(created);
  }

  async update(id: string, dto: SavePersonaDto, actor: User): Promise<PersonaDetail> {
    const existing = await this.repository.findById(this.prisma, id);
    if (!existing) throw new AppException('common.notFound');

    const searchName = normalizePersonaName(dto);
    if (searchName !== existing.searchName && !dto.confirmDuplicateFio) {
      await this.assertNoDuplicateFio(this.prisma, searchName, id);
    }

    const updated = await this.wrapConstraintViolations(dto, async () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        // «Было» читается под блокировкой строки, а не до транзакции: два оператора,
        // сохраняющие одного сотрудника одновременно, иначе оба прочитали бы исходное
        // состояние, и у второго в истории «было» оказалось бы значением, которого
        // к моменту его записи уже не существовало.
        if (!(await this.repository.lockById(tx, id))) throw new AppException('common.notFound');
        const before = await this.repository.findById(tx, id);
        if (!before) throw new AppException('common.notFound');

        // До подписей: подпись несуществующей ссылки — ошибка разработчика, а не пользователя.
        await this.assertReferencesExist(tx, dto);
        await this.assertPersonnelNumberFree(tx, dto.personnelNumber, id);

        const labels = await this.labels.load(tx);
        const changes = diffPersona(personaState(before), stateFromDto(dto), labels);
        if (changes.length === 0) {
          // Без изменений — без записи в БД, события и истории: лишняя запись
          // на SD-карту и мусор в журнале ради операции, которая ничего не меняет.
          return { result: before };
        }

        const persona = await this.repository.update(tx, id, dto, searchName);
        const fio = personaFullName(persona);

        await this.audit.write(tx, {
          type: 'persona.updated',
          actor,
          target: { persona: { id: persona.id, fio } },
          params: { fio },
        });

        await this.history.write(tx, { personaId: persona.id, type: 'persona.updated', actor, changes });

        return { result: persona };
      }),
    );

    return toPersonaDetail(updated);
  }

  async remove(id: string, actor: User): Promise<void> {
    const existing = await this.repository.findById(this.prisma, id);
    if (!existing) throw new AppException('common.notFound');

    const fio = personaFullName(existing);

    // Карты, номера и пин отзываются с событием на каждый, до persona.deleted
    // (см. README, «Мягкое удаление отзывает пропуска»).
    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      // Блокировка до чтения карт и номеров: выдача, идущая в эту же секунду,
      // держит ту же строку — иначе её карта могла бы закоммититься после
      // нашего чтения и остаться у удалённого сотрудника, занимая номер навсегда.
      if (!(await this.repository.lockById(tx, id))) throw new AppException('common.notFound');

      // Карты и автономера уволенного отзываются: иначе номер навсегда занят
      // уникальным индексом. Восстановленный сотрудник (шаг 78) возвращается без них.
      const cards = await this.cards.findAllForPersona(tx, id);
      await this.cards.deleteAllForPersona(tx, id);
      for (const card of cards) {
        await this.audit.write(tx, {
          type: 'persona.cardRevoked',
          actor,
          target: { persona: { id, fio } },
          params: { fio, cardNo: card.number },
        });
        await this.history.write(tx, { personaId: id, type: 'persona.cardRevoked', actor, identifierValue: card.number });
      }

      const plates = await this.plates.findAllForPersona(tx, id);
      await this.plates.deleteAllForPersona(tx, id);
      for (const plate of plates) {
        await this.audit.write(tx, {
          type: 'persona.plateRevoked',
          actor,
          target: { persona: { id, fio } },
          params: { fio, plateNo: plate.originalNumber },
        });
        await this.history.write(tx, {
          personaId: id,
          type: 'persona.plateRevoked',
          actor,
          identifierValue: plate.originalNumber,
        });
      }

      // Пин уволенного иначе навсегда занят уникальным HMAC, а шифртекст
      // без нужды лежит в базе. Ключ не нужен — работает и при чужом ключе.
      if (await this.pins.deleteForPersona(tx, id)) {
        await this.audit.write(tx, {
          type: 'persona.pinCleared',
          actor,
          target: { persona: { id, fio } },
          params: { fio },
        });
        await this.history.write(tx, { personaId: id, type: 'persona.pinCleared', actor });
      }

      await this.repository.softDelete(tx, id);

      await this.audit.write(tx, {
        type: 'persona.deleted',
        actor,
        target: { persona: { id, fio } },
        params: { fio },
      });
      // Последней — чтобы в ленте (новые сверху) удаление стояло над отзывами.
      await this.history.write(tx, { personaId: id, type: 'persona.deleted', actor });

      return { result: undefined };
    });
  }

  /**
   * Восстановление из корзины (шаг 78). Пропуска не возвращаются: карт,
   * номеров и пина у удалённого нет — их отозвали при удалении. Фото
   * осталось. Подразделение и группа доступа существуют всегда (их удаление
   * запрещено, пока на них ссылается хоть кто-то, в том числе удалённый),
   * должность могла обнулиться — это нормально.
   *
   * Табельный номер могли выдать другому, пока сотрудник был удалён:
   * тогда он восстанавливается без номера, а ответ говорит, у кого номер
   * (решение владельца продукта — отказ завёл бы в тупик: удалённого нельзя
   * отредактировать).
   */
  async restore(id: string, dto: RestorePersonaDto, actor: User): Promise<PersonaRestoreResult> {
    // Нет — значит сотрудника не существует или он не удалён: восстанавливать нечего.
    const deleted = await this.repository.findDeletedById(this.prisma, id);
    if (!deleted) throw new AppException('common.notFound');

    try {
      return await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        // Второе параллельное восстановление ждёт здесь и после коммита первого
        // получает false: сотрудник уже не удалён.
        if (!(await this.repository.lockDeletedById(tx, id))) throw new AppException('common.notFound');

        // Как при создании: удалённого могли «вернуть» вручную, заведя заново.
        // Только после блокировки: до неё второе параллельное восстановление
        // увидело бы восстановленного первым как тёзку и ответило 409, а не 404.
        if (!dto.confirmDuplicateFio) {
          await this.assertNoDuplicateFio(tx, deleted.searchName);
        }

        const number = deleted.personnelNumber;
        const owner = number !== null ? await this.repository.findActiveByPersonnelNumber(tx, number) : null;

        const persona = await this.repository.restore(tx, id, { clearPersonnelNumber: owner !== null });
        const fio = personaFullName(persona);

        await this.audit.write(tx, {
          type: 'persona.restored',
          actor,
          target: { persona: { id, fio } },
          params: { fio },
        });
        await this.history.write(tx, {
          personaId: id,
          type: 'persona.restored',
          actor,
          changes: owner !== null ? [{ field: 'personnelNumber', before: number, after: null }] : [],
        });

        return {
          result: {
            persona: toPersonaDetail(persona),
            clearedPersonnelNumber:
              owner !== null && number !== null
                ? { number, ownerId: owner.id, ownerFio: personaFullName(owner) }
                : null,
          },
        };
      });
    } catch (error) {
      // Номер заняли между проверкой и коммитом. Повторное восстановление
      // увидит владельца и очистит номер — поэтому 409 с его id, а не 500.
      if (
        isUniqueViolation(error) &&
        violatedConstraint(error) === PERSONNEL_NUMBER_INDEX &&
        deleted.personnelNumber !== null
      ) {
        const owner = await this.repository.findActiveByPersonnelNumber(this.prisma, deleted.personnelNumber);
        if (owner) {
          throw new AppException(
            'persona.personnelNumberTaken',
            { personnelNumber: deleted.personnelNumber, fio: personaFullName(owner), personaId: owner.id },
            { cause: error },
          );
        }
      }
      throw error;
    }
  }

  /** Проверка однофамильцев — предупреждение, а не инвариант: гонка здесь не важна, идёт до транзакции. */
  private async assertNoDuplicateFio(db: PrismaLike, searchName: string, excludeId?: string): Promise<void> {
    const duplicates = await this.repository.findActiveByName(db, searchName, excludeId);
    if (duplicates.length > 0) {
      const first = duplicates[0]!;
      throw new AppException('persona.fioExists', {
        fio: personaFullName(first),
        personaId: first.id,
        count: duplicates.length,
      });
    }
  }

  private async assertReferencesExist(tx: TransactionClient, dto: SavePersonaDto): Promise<void> {
    // Последовательно, а не Promise.all: у транзакции одно соединение.
    const department = await this.departments.findById(tx, dto.departmentId);
    const accessGroup = await this.accessGroups.findById(tx, dto.accessGroupId);
    const position = dto.positionId ? await this.positions.findById(tx, dto.positionId) : null;

    const message = formatErrorMessage('persona.referenceNotFound');
    const fieldErrors: Record<string, string> = {};
    if (!department) fieldErrors.departmentId = message;
    if (!accessGroup) fieldErrors.accessGroupId = message;
    if (dto.positionId && !position) fieldErrors.positionId = message;

    if (Object.keys(fieldErrors).length > 0) {
      throw new AppException('persona.referenceNotFound', {}, { fieldErrors });
    }
  }

  private async assertPersonnelNumberFree(
    tx: TransactionClient,
    personnelNumber: string | null,
    excludeId?: string,
  ): Promise<void> {
    if (personnelNumber === null) return;

    const owner = await this.repository.findActiveByPersonnelNumber(tx, personnelNumber, excludeId);
    if (owner) {
      const params = { personnelNumber, fio: personaFullName(owner), personaId: owner.id };
      throw new AppException('persona.personnelNumberTaken', params, {
        fieldErrors: { personnelNumber: formatErrorMessage('persona.personnelNumberTaken', params) },
      });
    }
  }

  /**
   * P2002 по индексу табельного номера → перечитать владельца (гонка
   * между предварительной проверкой и коммитом) и бросить ту же доменную
   * ошибку. P2003 → ссылка на подразделение/группу/должность исчезла
   * между проверкой и вставкой.
   */
  private async wrapConstraintViolations<T>(
    dto: SavePersonaDto,
    operation: () => Promise<T>,
  ): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (isUniqueViolation(error) && dto.personnelNumber !== null) {
        const owner = await this.repository.findActiveByPersonnelNumber(this.prisma, dto.personnelNumber);
        if (owner) {
          const params = { personnelNumber: dto.personnelNumber, fio: personaFullName(owner), personaId: owner.id };
          throw new AppException('persona.personnelNumberTaken', params, {
            fieldErrors: { personnelNumber: formatErrorMessage('persona.personnelNumberTaken', params) },
            cause: error,
          });
        }
      }
      if (isForeignKeyViolation(error)) {
        throw new AppException('persona.referenceNotFound', {}, { cause: error });
      }
      throw error;
    }
  }
}

/**
 * `sort` → `orderBy`: белый список из `personaSortSchema` (задание шага —
 * не принимать имя поля строкой). Последним полем всегда `id` — без
 * уникального хвоста строки с равным значением сортировки меняются
 * местами между запросами (см. примечание к шагу 59).
 */
function buildOrderBy(sort: PersonaSort, order: 'asc' | 'desc'): Prisma.PersonaOrderByWithRelationInput[] {
  const tail: Prisma.PersonaOrderByWithRelationInput[] = [{ searchName: 'asc' }, { id: 'asc' }];

  switch (sort) {
    case 'fio':
      return [{ searchName: order }, { id: 'asc' }];
    case 'personnelNumber':
      return [{ personnelNumber: { sort: order, nulls: 'last' } }, ...tail];
    case 'department':
      return [{ department: { name: order } }, ...tail];
    case 'position':
      return [{ position: { name: order } }, ...tail];
    case 'accessGroup':
      return [{ accessGroup: { name: order } }, ...tail];
    case 'validUntil':
      return [{ validUntil: { sort: order, nulls: 'last' } }, ...tail];
    case 'createdAt':
      return [{ createdAt: order }, { id: 'asc' }];
    case 'photo':
      // LEFT JOIN на фото: у персоны без фото колонка NULL, а Postgres ставит
      // NULL последним при ASC и первым при DESC — asc даёт «сначала с фото».
      // Внутри группы с фото — по дате загрузки (Prisma не сортирует по
      // «есть/нет» связи), без фото — по ФИО из хвоста.
      return [{ photo: { uploadedAt: order } }, ...tail];
  }
}

function toListItem(persona: PersonaWithReferences): PersonaListPage['items'][number] {
  const validity = personaValidity(persona);
  return {
    id: persona.id,
    fio: personaFullName(persona),
    personnelNumber: persona.personnelNumber,
    department: persona.department,
    position: persona.position,
    accessGroup: persona.accessGroup,
    phone: persona.phone,
    validFrom: validity.validFrom,
    validUntil: validity.validUntil,
    cardNumbers: persona.cards.map((card) => card.number),
    plateNumbers: persona.plates.map((plate) => plate.number),
    hasPin: persona.pins.length > 0,
    photoThumbUrl: photoThumbUrl(persona.id, persona.photo),
    photoVerdict: photoVerdict(persona.photo, persona.photoDiscard),
    createdAt: persona.createdAt.toISOString(),
  };
}

function toPersonaDetail(persona: PersonaWithReferences): PersonaDetail {
  const validity = personaValidity(persona);
  return {
    id: persona.id,
    lastName: persona.lastName,
    firstName: persona.firstName,
    middleName: persona.middleName,
    fio: personaFullName(persona),
    gender: persona.gender as PersonaGender,
    personnelNumber: persona.personnelNumber,
    terminalNo: persona.terminalNo,
    department: persona.department,
    position: persona.position,
    accessGroup: persona.accessGroup,
    phone: persona.phone,
    email: persona.email,
    telegram: persona.telegram,
    note: persona.note,
    validFrom: validity.validFrom,
    validUntil: validity.validUntil,
    cards: persona.cards.map((card) => ({
      id: card.id,
      number: card.number,
      createdAt: card.createdAt.toISOString(),
    })),
    plates: persona.plates.map((plate) => ({
      id: plate.id,
      number: plate.number,
      originalNumber: plate.originalNumber,
      createdAt: plate.createdAt.toISOString(),
    })),
    hasPin: persona.pins.length > 0,
    photo: toPersonaPhotoInfo(persona.id, persona.photo),
    photoDiscard: toPhotoDiscardInfo(persona.photoDiscard),
    createdAt: persona.createdAt.toISOString(),
    updatedAt: persona.updatedAt.toISOString(),
  };
}
