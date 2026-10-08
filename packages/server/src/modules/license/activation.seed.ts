
import type { PasswordService } from '../auth/password.service';
import type { TransactionClient } from '../../database/transaction.types';

interface SuperadminInput {
  login: string;
  password: string;
}

/** Расписание «круглосуточно» — все семь дней, целиком. */
const ALL_DAY_MINUTES = { start: 0, end: 1440 };
const ALL_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];

/** Стартовые должности — типовые для большинства объектов. */
const INITIAL_POSITIONS = ['Руководитель', 'Специалист', 'Охранник', 'Рабочий'];

/** Стартовые подразделения: корень и пара типовых узлов. */
const ROOT_DEPARTMENT = 'Организация';
const INITIAL_CHILD_DEPARTMENTS = ['Администрация', 'Основное производство'];

/**
 * Заполняет систему начальными данными при активации.
 *
 * Без этого первого сотрудника завести невозможно: подразделение
 * и группа доступа — обязательные поля, а создавать их вручную
 * до начала работы неудобно.
 *
 * Все созданные записи обычные: их можно переименовать и удалить.
 */
export async function seedInitialData(
  tx: TransactionClient,
  passwords: PasswordService,
  superadmin: SuperadminInput,
): Promise<void> {
  await createSuperadmin(tx, passwords, superadmin);
  await createDepartments(tx);
  await createPositions(tx);
  await createDefaultAccessGroup(tx);
}

async function createSuperadmin(
  tx: TransactionClient,
  passwords: PasswordService,
  input: SuperadminInput,
): Promise<void> {
  await tx.user.create({
    data: {
      login: input.login,
      passwordHash: await passwords.hash(input.password),
      displayName: 'Главный администратор',
      isSuperadmin: true,
      isActive: true,
      // Права суперадмина не хранятся строками: он имеет всё всегда,
      // и снять их нельзя. Запись в user_permissions создавала бы
      // ложное впечатление, что их можно отредактировать.
    },
  });
}

async function createDepartments(tx: TransactionClient): Promise<void> {
  const root = await tx.department.create({
    data: { name: ROOT_DEPARTMENT, path: '', depth: 0, sortOrder: 0 },
  });

  await Promise.all(
    INITIAL_CHILD_DEPARTMENTS.map((name, index) =>
      tx.department.create({
        data: { name, parentId: root.id, path: root.id, depth: 1, sortOrder: index },
      }),
    ),
  );
}

async function createPositions(tx: TransactionClient): Promise<void> {
  await tx.position.createMany({
    data: INITIAL_POSITIONS.map((name) => ({ name })),
  });
}

/**
 * Расписание «24/7» и группа доступа «Всегда».
 *
 * Группа создаётся без строк: зон ещё нет. После разметки объекта
 * оператор добавляет в группу зоны с расписаниями (ADR-0026).
 */
async function createDefaultAccessGroup(tx: TransactionClient): Promise<void> {
  await tx.schedule.create({
    data: {
      name: '24/7',
      description: 'Круглосуточный доступ во все дни недели',
      intervals: {
        // По одному интервалу на день — slot всегда 1.
        create: ALL_WEEKDAYS.map((weekday) => ({
          weekday,
          startMinute: ALL_DAY_MINUTES.start,
          endMinute: ALL_DAY_MINUTES.end,
          slot: 1,
        })),
      },
    },
  });

  await tx.accessGroup.create({
    data: {
      name: 'Всегда',
      description: 'Доступ на все устройства без ограничений по времени',
      slot: 1,
    },
  });
}
