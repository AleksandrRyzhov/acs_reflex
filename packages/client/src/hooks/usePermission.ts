import type { Permission } from '@reflex/shared';
import { useCurrentUser } from './useCurrentUser';

/**
 * Права текущего пользователя.
 *
 * Источник — /auth/me: сервер уже отдаёт эффективные (раскрытые по
 * implies) права, суперадмину — весь каталог. Раскрывать implies или
 * как-то по-особому обрабатывать isSuperadmin здесь не нужно — это был
 * бы второй источник правды, который может разойтись с серверным.
 *
 * Пока данные не пришли (isPending), возвращаем пустой набор: интерфейс,
 * на миг показывающий кнопку, которая тут же исчезнет, хуже, чем
 * появляющаяся с небольшой задержкой.
 */
export function usePermissions(): ReadonlySet<Permission> {
  const { data, isPending } = useCurrentUser();
  if (isPending || !data) return EMPTY_PERMISSIONS;
  return new Set(data.permissions);
}

const EMPTY_PERMISSIONS: ReadonlySet<Permission> = new Set();

/** Есть ли у текущего пользователя конкретное право. */
export function usePermission(permission: Permission): boolean {
  return usePermissions().has(permission);
}
