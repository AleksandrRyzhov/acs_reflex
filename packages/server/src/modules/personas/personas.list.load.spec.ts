import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { normalizePersonaName, type PersonaListPage } from '@reflex/shared';
import { createE2eApp, type E2eApp } from '../../testing/e2e-app';

/**
 * Шаг 59, критерий нагрузки README: «список 5000 персон < 50 мс».
 *
 * 5000 строк заводятся напрямую через Prisma (`createMany` пачками) —
 * не через POST /personas: тест измеряет GET, а не производительность
 * создания. `searchName` считается той же функцией, что и в репозитории
 * (`normalizePersonaName`), иначе поиск по нему не будет соответствовать
 * тому, что видел бы прод.
 */
describe('PersonasController — нагрузка на 5000 персон (e2e)', () => {
  let e2e: E2eApp;
  let departmentId: string;
  let accessGroupId: string;
  let searchDepartmentId: string;

  beforeAll(async () => {
    e2e = await createE2eApp('personas-load', { durable: true });

    const department = await e2e.superadmin().post<{ id: string }>('/departments', {
      name: 'Нагрузочный отдел',
      parentId: null,
    });
    departmentId = department.body.id;

    const accessGroup = await e2e.superadmin().post<{ id: string }>('/access-groups', {
      name: 'Нагрузочная группа',
      description: null,
      items: [],
    });
    accessGroupId = accessGroup.body.id;

    const searchDepartment = await e2e.superadmin().post<{ id: string }>('/departments', {
      name: 'Отдел для поиска',
      parentId: null,
    });
    searchDepartmentId = searchDepartment.body.id;

    const BATCH = 500;
    const TOTAL = 5000;
    for (let batchStart = 0; batchStart < TOTAL; batchStart += BATCH) {
      const rows = Array.from({ length: Math.min(BATCH, TOTAL - batchStart) }, (_, i) => {
        const index = batchStart + i;
        const lastName = `Фамилия${index}`;
        const firstName = `Имя${index}`;
        const searchName = normalizePersonaName({ lastName, firstName, middleName: null });
        return {
          id: randomUUID(),
          lastName,
          firstName,
          middleName: null,
          searchName,
          personnelNumber: `PN-${index}`,
          departmentId: index === 0 ? searchDepartmentId : departmentId,
          accessGroupId,
          positionId: null,
          phone: null,
          note: null,
          validFrom: null,
          validUntil: null,
        };
      });
      await e2e.prisma.persona.createMany({ data: rows });
    }
  }, 120_000);

  afterAll(async () => {
    await e2e?.close();
  });

  /**
   * Медиана 15 прогонов после одного прогревочного запроса. Пяти мало:
   * одна пауза сборщика мусора или планировщика ОС сдвигала медиану на
   * десятки процентов. Файл идёт вне параллельного прогона (`test:load`
   * в корневом package.json): под соседними потоками замер показывал
   * загрузку машины, а не скорость кода.
   */
  async function medianDurationMs(query: Record<string, string>): Promise<number> {
    const viewer = await e2e.operator(['personas.view']);

    await viewer.get<PersonaListPage>('/personas', query); // прогрев

    const durations: number[] = [];
    for (let i = 0; i < 15; i += 1) {
      const start = performance.now();
      const res = await viewer.get<PersonaListPage>('/personas', query);
      durations.push(performance.now() - start);
      expect(res.status).toBe(200);
    }
    durations.sort((a, b) => a - b);
    return durations[Math.floor(durations.length / 2)]!;
  }

  it('первая страница, сортировка по ФИО — медиана < 50 мс', async () => {
    const median = await medianDurationMs({ sort: 'fio', order: 'asc', page: '1', pageSize: '50' });
    console.log(`GET /personas sort=fio: медиана ${median.toFixed(1)} мс`);
    expect(median).toBeLessThan(50);
  });

  it('первая страница, сортировка по подразделению — медиана < 50 мс', async () => {
    const median = await medianDurationMs({ sort: 'department', order: 'asc', page: '1', pageSize: '50' });
    console.log(`GET /personas sort=department: медиана ${median.toFixed(1)} мс`);
    expect(median).toBeLessThan(50);
  });

  it('первая страница, с поиском — медиана < 50 мс', async () => {
    const median = await medianDurationMs({ q: 'Фамилия1 Имя1', page: '1', pageSize: '50' });
    console.log(`GET /personas q=Фамилия1 Имя1: медиана ${median.toFixed(1)} мс`);
    expect(median).toBeLessThan(50);
  });
});
