import { describe, expect, test } from 'bun:test';
import { groupPermissionsByCategory, type Permission } from '@reflex/shared';
import { togglePermission, visiblePermissionGroups } from './permission-form';

describe('visiblePermissionGroups / togglePermission', () => {
  test('выключена — группа «Домофония» скрыта, права роли при сохранении целы', () => {
    const groups = visiblePermissionGroups({ intercom: false });
    expect(groups.map((group) => group.group)).not.toContain('intercom');
    expect(groups.flatMap((group) => group.permissions).some((permission) => permission.startsWith('intercom.'))).toBe(false);

    // Оператор с правами домофонии: щёлкает видимые чекбоксы — скрытые права остаются в наборе.
    const role: Permission[] = ['devices.view', 'intercom.manage', 'intercom.use', 'users.view'];
    const checked = togglePermission(role, 'personas.view', true);
    expect(checked).toEqual(expect.arrayContaining(role));
    expect(checked).toContain('personas.view');
    const unchecked = togglePermission(checked, 'personas.view', false);
    expect([...unchecked].sort()).toEqual([...role].sort());
  });

  test('включена — группа «Домофония» на месте, группы те же, что в каталоге', () => {
    const groups = visiblePermissionGroups({ intercom: true });
    expect(groups).toEqual(groupPermissionsByCategory());
  });

  test('отмеченное право тянет включённые им; снятое уходит одно', () => {
    expect(togglePermission([], 'personas.update', true)).toEqual(expect.arrayContaining(['personas.update', 'personas.view']));
    expect(togglePermission(['personas.update', 'personas.view'], 'personas.update', false)).toEqual(['personas.view']);
  });
});
