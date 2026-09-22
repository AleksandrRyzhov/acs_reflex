/**
 * Карта «имя доменного события → payload».
 *
 * Отдельная от каталога аудита (`shared/src/events/catalog.ts`, шаг 34):
 * тот описывает неизменяемую историю в таблице `events`, а этот —
 * реакции внутри приложения в памяти процесса (см. common/events/README
 * в шаге 37 и docs/plan/README.md#события-два-разных-механизма).
 * Совпадение части имён (`user.permissionsChanged`) не случайно — событие
 * одно и то же по смыслу, но идёт по двум разным каналам с разной судьбой:
 * аудит переживает перезапуск, доменное — нет.
 *
 * Добавлять сюда только события, у которых уже есть подписчик
 * (см. запрет «событий на будущее» в шаге 37).
 */
export interface DomainEventMap {
  'user.permissionsChanged': { userId: string };
  'user.deactivated': { userId: string; sessionTokenHashes: readonly string[] };
  'user.deleted': { userId: string; sessionTokenHashes: readonly string[] };
}

export type DomainEventName = keyof DomainEventMap;
