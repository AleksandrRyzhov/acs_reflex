import { Injectable, type OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { listJournalPartitions, type JournalPartition, type JournalTable } from './events-partitions.catalog';

/**
 * Граница архива журнала (шаг 234, ADR-0047, п. 11): первый месяц, который **не**
 * в архиве. Всё раньше неё — в `events_archive`, всё с неё — в `events`: архив
 * всегда — самые старые месяцы подряд.
 *
 * Граница вычисляется из каталога (наибольшая верхняя граница партиций
 * `events_archive`) и держится в памяти. Отдельной таблицы состояния нет:
 * каталог и есть правда, двум источникам негде разойтись. Перечитывается при
 * старте, после переноса (шаг 235), при отказе вставки «нет партиции» и при
 * каждом `EventsPartitionService.ensurePartitionsFor` (он читает тот же каталог).
 */
@Injectable()
export class EventsArchiveState implements OnModuleInit {
  /** `undefined` — каталог ещё не читался; `null` — архив пуст. */
  private value: Date | null | undefined;

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit(): Promise<void> {
    await this.refresh();
  }

  /** Граница из памяти; `null` — архив пуст. До первого чтения каталога — ошибка разработчика. */
  boundary(): Date | null {
    if (this.value === undefined) throw new Error('EventsArchiveState.boundary() called before refresh()');
    return this.value;
  }

  /** Перечитать каталог. */
  async refresh(): Promise<Date | null> {
    this.apply(await listJournalPartitions(this.prisma, 'events_archive'));
    return this.value!;
  }

  /** Граница по уже прочитанным партициям архива — без второго запроса к каталогу. */
  apply(archivePartitions: readonly JournalPartition[]): void {
    let upper: Date | null = null;
    for (const partition of archivePartitions) {
      if (upper === null || partition.upperBound > upper) upper = partition.upperBound;
    }
    this.value = upper;
  }

  /** Таблица строки по её времени: раньше границы — архив; ровно граница и позже — `events`. */
  tableFor(occurredAt: Date): JournalTable {
    const boundary = this.boundary();
    return boundary !== null && occurredAt < boundary ? 'events_archive' : 'events';
  }
}
