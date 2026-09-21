import type { ReactNode } from 'react';
import type { Permission } from '@reflex/shared';
import { usePermissions } from '../hooks/usePermission';

export interface PermissionGateProps {
  /** Одно право или несколько — как в @RequirePermissions, нужны все. */
  permission: Permission | Permission[];
  children: ReactNode;
  /** Что показать вместо children, если прав не хватает. По умолчанию — ничего. */
  fallback?: ReactNode;
}

/**
 * Скрывает содержимое, если у оператора нет нужных прав.
 *
 * Клиентская проверка — это UX, а не безопасность: она лишь избавляет
 * оператора от кнопок, которые всё равно получили бы 403 от сервера.
 * Сервер проверяет права на каждый запрос независимо от этого компонента.
 */
export function PermissionGate({ permission, children, fallback = null }: PermissionGateProps) {
  const permissions = usePermissions();
  const required = Array.isArray(permission) ? permission : [permission];
  const allowed = required.every((item) => permissions.has(item));

  return allowed ? <>{children}</> : <>{fallback}</>;
}
