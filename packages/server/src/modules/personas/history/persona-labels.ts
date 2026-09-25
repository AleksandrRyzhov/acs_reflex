import { Injectable } from '@nestjs/common';
import { departmentPathNames } from '@reflex/shared';
import type { PrismaLike } from '../../../database/transaction.types';
import { AccessGroupsRepository } from '../../access-groups/access-groups.repository';
import { DepartmentsRepository } from '../../departments/departments.repository';
import { PositionsRepository } from '../../positions/positions.repository';

/** Подписи ссылок на момент изменения. */
export interface PersonaLabels {
  /** Путь от корня: departmentPathNames(...).join(' / '). */
  department(id: string): string;
  position(id: string): string;
  accessGroup(id: string): string;
}

@Injectable()
export class PersonaLabelsLoader {
  constructor(
    private readonly departments: DepartmentsRepository,
    private readonly positions: PositionsRepository,
    private readonly accessGroups: AccessGroupsRepository,
  ) {}

  /**
   * Три запроса: все подразделения, должности и группы. Таблицы маленькие
   * (сотни строк, групп ≤ 128), поэтому один load на операцию дешевле, чем
   * запросы по id, — и массовые операции (шаги 75–76) переиспользуют его
   * для тысяч сотрудников.
   *
   * Последовательно, а не Promise.all: db — обычно транзакция, а у неё одно
   * соединение, параллельные запросы по нему всё равно встанут в очередь.
   */
  async load(db: PrismaLike): Promise<PersonaLabels> {
    const departments = await this.departments.findAll(db);
    const positions = await this.positions.findAll(db);
    const accessGroups = await this.accessGroups.findAll(db);

    const departmentPaths = new Map(
      departments.map((department) => [department.id, departmentPathNames(departments, department.id).join(' / ')]),
    );
    const positionNames = new Map(positions.map((position) => [position.id, position.name]));
    const accessGroupNames = new Map(accessGroups.map((group) => [group.id, group.name]));

    // Неизвестный id — ошибка разработчика, а не пользователя: ссылки проверены
    // раньше (assertReferencesExist), а FK не даст им исчезнуть внутри транзакции.
    return {
      department: (id) => labelOf(departmentPaths, 'department', id),
      position: (id) => labelOf(positionNames, 'position', id),
      accessGroup: (id) => labelOf(accessGroupNames, 'access group', id),
    };
  }
}

function labelOf(labels: ReadonlyMap<string, string>, kind: string, id: string): string {
  const label = labels.get(id);
  if (label === undefined) throw new Error(`Unknown ${kind} ${id}`);
  return label;
}
