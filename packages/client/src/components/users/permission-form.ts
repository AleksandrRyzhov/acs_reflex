import {
  expandPermissions,
  groupPermissionsByCategory,
  permissionFeature,
  type Features,
  type Permission,
  type PermissionGroupEntry,
} from '@reflex/shared';
import { isFeatureOn } from '../../lib/features';

/**
 * Группы прав формы оператора без выключенных функций (ADR-0052): группы
 * «Домофония» при выключенной домофонии нет. Прячется только показ — набор
 * прав оператора этим не меняется (`togglePermission`).
 */
export function visiblePermissionGroups(features: Features): PermissionGroupEntry[] {
  return groupPermissionsByCategory()
    .map((group) => ({
      ...group,
      permissions: group.permissions.filter((permission) => isFeatureOn(permissionFeature(permission), features)),
    }))
    .filter((group) => group.permissions.length > 0);
}

/**
 * Новый набор прав после щелчка по чекбоксу. Отмеченное право тянет за собой
 * включённые им (`expandPermissions`); снятое уходит одно. Права, которых на
 * экране нет (выключенная функция), остаются в наборе как были и уходят на
 * сервер при сохранении: оператор не теряет их молча.
 */
export function togglePermission(value: readonly Permission[], permission: Permission, checked: boolean): Permission[] {
  if (checked) return [...expandPermissions([...value, permission])];
  return value.filter((item) => item !== permission);
}
