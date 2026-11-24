import { describe, expect, it } from 'bun:test';
import {
  ALL_PERMISSIONS,
  expandPermissions,
  findExcessPermissions,
  groupPermissionsByCategory,
  isPermission,
  PERMISSION_CATALOG,
  PERMISSION_GROUPS,
  permissionFeature,
  withoutDisabledFeatures,
  type Permission,
} from './catalog';

/** Определение права без сужения union — каталог объявлен через `satisfies`. */
interface Definition {
  group: string;
  title: string;
  implies?: readonly string[];
}

const entries = Object.entries(PERMISSION_CATALOG) as [Permission, Definition][];

describe('каталог прав', () => {
  it('каждое право принадлежит существующей группе', () => {
    for (const [permission, definition] of entries) {
      expect(PERMISSION_GROUPS, permission).toHaveProperty(definition.group);
    }
  });

  it('у каждого права непустой русский заголовок', () => {
    // Заголовки попадают в UI управления правами (шаг 32) — английский здесь ошибка.
    for (const [permission, definition] of entries) {
      expect(definition.title.length, permission).toBeGreaterThan(0);
      expect(definition.title, permission).toMatch(/[а-яА-ЯёЁ]/);
    }
  });

  it('ключи следуют формату группа.действие и префикс совпадает с группой', () => {
    for (const [permission, definition] of entries) {
      expect(permission, permission).toMatch(/^[a-z][a-zA-Z]*\.[a-z][a-zA-Z]*$/);
      expect(permission.split('.')[0], permission).toBe(definition.group);
    }
  });

  it('каждое право из implies существует в каталоге', () => {
    for (const [permission, definition] of entries) {
      for (const implied of definition.implies ?? []) {
        expect(isPermission(implied), `${permission} → ${implied}`).toBe(true);
      }
    }
  });

  it('право не включает само себя', () => {
    for (const [permission, definition] of entries) {
      expect(definition.implies ?? [], permission).not.toContain(permission);
    }
  });

  it('граф implies ацикличен', () => {
    // Цикл не сломал бы expandPermissions (там есть защита от повторного
    // посещения), но означал бы, что два права неразрывно выдаются вместе —
    // это ошибка проектирования каталога, а не рантайма.
    const inProgress = new Set<string>();
    const done = new Set<string>();

    const visit = (permission: Permission, path: string[]): void => {
      if (done.has(permission)) return;
      expect(inProgress.has(permission), `цикл: ${[...path, permission].join(' → ')}`).toBe(false);

      inProgress.add(permission);
      const definition = PERMISSION_CATALOG[permission] as Definition;
      for (const implied of definition.implies ?? []) {
        if (isPermission(implied)) visit(implied, [...path, permission]);
      }
      inProgress.delete(permission);
      done.add(permission);
    };

    for (const permission of ALL_PERMISSIONS) visit(permission, []);
  });

  it('в каждой группе есть хотя бы одно право', () => {
    // Пустая группа дала бы пустой раздел в интерфейсе выдачи прав.
    for (const group of Object.keys(PERMISSION_GROUPS)) {
      const found = entries.some(([, definition]) => definition.group === group);
      expect(found, group).toBe(true);
    }
  });

  it('ALL_PERMISSIONS перечисляет весь каталог', () => {
    expect(ALL_PERMISSIONS).toHaveLength(entries.length);
    expect(new Set(ALL_PERMISSIONS).size).toBe(entries.length);
  });
});

describe('isPermission', () => {
  it('отличает известное право от произвольной строки', () => {
    expect(isPermission('users.view')).toBe(true);
    expect(isPermission('users.everything')).toBe(false);
    expect(isPermission('')).toBe(false);
  });
});

describe('expandPermissions', () => {
  it('раскрывает включённые права транзитивно', () => {
    // personas.bulk → personas.update → personas.view
    const expanded = expandPermissions(['personas.bulk']);

    expect(expanded).toContain('personas.bulk');
    expect(expanded).toContain('personas.update');
    expect(expanded).toContain('personas.view');
  });

  it('игнорирует неизвестные права, не падая', () => {
    // В user_permissions может остаться право, выпиленное из каталога
    // при обновлении версии: падать на каждом запросе такого оператора нельзя.
    const expanded = expandPermissions(['users.view', 'legacy.something']);

    expect(expanded).toEqual(new Set(['users.view']));
  });

  it('на пустом входе даёт пустой набор', () => {
    expect(expandPermissions([]).size).toBe(0);
  });
});

describe('findExcessPermissions', () => {
  it('возвращает права, которых нет у выдающего', () => {
    const available = expandPermissions(['users.view']);

    expect(findExcessPermissions(['users.delete'], available)).toEqual(['users.delete']);
  });

  it('учитывает права, подразумеваемые выдаваемыми', () => {
    // Оператор с personas.update без personas.view невозможен, но если
    // выдающий имеет только personas.create, выдать personas.update он не вправе.
    const available = expandPermissions(['personas.create']);
    const excess = findExcessPermissions(['personas.update'], available);

    expect(excess).toContain('personas.update');
    // personas.view у выдающего есть — через personas.create.
    expect(excess).not.toContain('personas.view');
  });

  it('даёт пустой массив, когда выдаваемое — подмножество имеющегося', () => {
    const available = expandPermissions(['personas.bulk']);

    expect(findExcessPermissions(['personas.view', 'personas.update'], available)).toEqual([]);
  });
});

describe('groupPermissionsByCategory', () => {
  it('представляет каждую группу каталога', () => {
    const groups = groupPermissionsByCategory();

    const actual: string[] = groups.map((entry) => entry.group).sort();
    const expected = Object.keys(PERMISSION_GROUPS).sort();
    expect(actual).toEqual(expected);
  });

  it('заголовок группы совпадает с PERMISSION_GROUPS', () => {
    for (const entry of groupPermissionsByCategory()) {
      expect(entry.title).toBe(PERMISSION_GROUPS[entry.group]);
    }
  });

  it('ни одно право не потеряно и не продублировано', () => {
    const flattened = groupPermissionsByCategory().flatMap((entry) => entry.permissions);

    expect(flattened).toHaveLength(ALL_PERMISSIONS.length);
    expect(new Set(flattened).size).toBe(ALL_PERMISSIONS.length);
    expect(new Set(flattened)).toEqual(new Set(ALL_PERMISSIONS));
  });

  it('каждое право лежит в группе, соответствующей его определению', () => {
    for (const entry of groupPermissionsByCategory()) {
      for (const permission of entry.permissions) {
        expect(PERMISSION_CATALOG[permission].group).toBe(entry.group);
      }
    }
  });
});

describe('permissionFeature (ADR-0052)', () => {
  it('права домофонии относятся к функции intercom, остальные — ни к какой', () => {
    expect(permissionFeature('intercom.use')).toBe('intercom');
    expect(permissionFeature('intercom.manage')).toBe('intercom');
    expect(permissionFeature('devices.view')).toBeNull();
    for (const permission of ALL_PERMISSIONS) {
      expect(permissionFeature(permission) === 'intercom', permission).toBe(permission.startsWith('intercom.'));
    }
  });

  it('withoutDisabledFeatures убирает права выключенной функции и сохраняет порядок', () => {
    const permissions: Permission[] = ['devices.view', 'intercom.manage', 'intercom.use', 'users.view'];

    expect(withoutDisabledFeatures(permissions, { intercom: false })).toEqual(['devices.view', 'users.view']);
    expect(withoutDisabledFeatures(permissions, { intercom: true })).toEqual(permissions);
  });
});
