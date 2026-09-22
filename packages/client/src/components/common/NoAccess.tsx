import { Alert } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';

/**
 * Заглушка для `fallback` пейдж-гейта.
 *
 * Пустой экран без объяснений хуже, чем сообщение о нехватке прав —
 * оператор иначе не отличит «раздела нет» от «прав не хватает» (шаг 45).
 */
export function NoAccess() {
  return <Alert color="gray">{UI_MESSAGES.common.noAccess}</Alert>;
}
