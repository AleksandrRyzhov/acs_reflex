import { Global, Module } from '@nestjs/common';
import { DomainEventsService } from './domain-events.service';

/**
 * Глобальный модуль: эмиттер — общая инфраструктура (в `common/`, не
 * в `modules/`, см. docs/PATTERNS.md), которой пользуются модули, ничего
 * друг о друге не знающие (Users эмитит, Permissions и Auth подписаны).
 * Без @Global() каждый модуль-подписчик пришлось бы отдельно импортировать
 * этот модуль, что не даёт ничего, кроме лишней строчки в каждом из них.
 */
@Global()
@Module({
  providers: [DomainEventsService],
  exports: [DomainEventsService],
})
export class DomainEventsModule {}
