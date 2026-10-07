/**
 * Карта «имя доменного события → payload».
 *
 * Отдельная от каталога аудита (`shared/src/events/catalog.ts`, шаг 34):
 * тот описывает неизменяемую историю в таблице `events`, а этот —
 * реакции внутри приложения в памяти процесса (см. common/events/README
 * в шаге 37 и docs/modules/journal-sse.md, «Три механизма событий»).
 * Совпадение части имён (`user.permissionsChanged`) не случайно — событие
 * одно и то же по смыслу, но идёт по двум разным каналам с разной судьбой:
 * аудит переживает перезапуск, доменное — нет.
 *
 * Добавлять сюда только события, у которых уже есть подписчик
 * (см. запрет «событий на будущее» в шаге 37).
 */
import type { AuditCommittedEntry } from './audit-committed';

export interface DomainEventMap {
  'user.permissionsChanged': { userId: string };
  'user.deactivated': { userId: string; sessionTokenHashes: readonly string[] };
  'user.deleted': { userId: string; sessionTokenHashes: readonly string[] };
  /**
   * Everything AuditWriter wrote in one committed transaction (step 109,
   * ADR-0020). Emitted only by withDomainEvents, never by a service.
   * Subscriber: the device sync trigger (SyncTrigger).
   */
  'audit.committed': { entries: readonly AuditCommittedEntry[] };
}

export type DomainEventName = keyof DomainEventMap;
