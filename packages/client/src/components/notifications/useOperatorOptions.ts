import { useQuery } from '@tanstack/react-query';
import { usersApi } from '../../api/users';
import { usePermission } from '../../hooks/usePermission';
import { queryKeys } from '../../lib/query-keys';

/**
 * Операторы для выбора «Это оператор системы» (шаг 161). Список пользователей
 * закрыт правом `users.view`: без него выбора нет (`null`), отметку можно
 * поставить позже тому, у кого право есть.
 */
export function useOperatorOptions(): { value: string; label: string }[] | null {
  const canView = usePermission('users.view');
  const users = useQuery({ queryKey: queryKeys.users.all, queryFn: usersApi.list, enabled: canView });
  if (!canView) return null;
  return (users.data ?? []).map((user) => ({ value: user.id, label: user.displayName }));
}
