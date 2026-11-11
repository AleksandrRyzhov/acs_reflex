import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  DEFAULT_STORAGE_SETTINGS,
  isStorageValueInRange,
  storageSettingsChanges,
  UI_MESSAGES,
  type StorageSettings,
  type StorageSettingsField,
  type StorageSettingsValues,
} from '@reflex/shared';
import type { User } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../common/events/outbox-poker';
import { withDomainEvents } from '../../common/events/with-domain-events';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../database/prisma.service';
import { AuditWriter, type AuditActor } from '../audit/audit.writer';
import { StorageSettingsRepository, type StorageSettingsRow } from './storage-settings.repository';
import { StorageUsageService } from './storage-usage.service';

/** Слушатель смены сроков: зовётся после коммита, с прежними и новыми значениями. */
export type StorageSettingsListener = (prev: StorageSettingsValues, next: StorageSettingsValues) => void;

/** Переменные `.env` прежних версий — только для первого запуска (ADR-0047, п. 2). */
const LEGACY_ENV: ReadonlyArray<{
  field: StorageSettingsField;
  variable: string;
  read: (config: AppConfigService) => number | undefined;
}> = [
  { field: 'passagePhotosRetentionDays', variable: 'PASSAGE_PHOTOS_RETENTION_DAYS', read: (c) => c.passagePhotosRetentionDays },
  {
    field: 'intercomSnapshotsRetentionDays',
    variable: 'INTERCOM_SNAPSHOT_RETENTION_DAYS',
    read: (c) => c.intercomSnapshotRetentionDays,
  },
  { field: 'reportOriginalsRetentionDays', variable: 'REPORT_ORIGINALS_RETENTION_DAYS', read: (c) => c.reportOriginalsRetentionDays },
];

/**
 * Сроки хранения файлов и автоархива (шаг 232, ADR-0047, п. 1–3, 6).
 *
 * Строка `storage_settings` живёт в памяти: `current()` синхронный, и хранилища
 * читают срок при каждой операции, а не в конструкторе — новый срок действует
 * без перезапуска. Память меняется только после коммита, затем зовутся
 * слушатели (`onChange`): хранилище, чьё поле изменилось, запускает уборку.
 */
@Injectable()
export class StorageSettingsService implements OnModuleInit {
  private readonly logger = new Logger(StorageSettingsService.name);
  private row: StorageSettingsRow | null = null;
  private readonly listeners = new Set<StorageSettingsListener>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: StorageSettingsRepository,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
    private readonly config: AppConfigService,
    private readonly usage: StorageUsageService,
  ) {}

  /**
   * Первый запуск — строка из `.env` или значений по умолчанию; дальше переменные
   * не действуют, расхождение — одна строка лога на переменную.
   */
  async onModuleInit(): Promise<void> {
    let row = await this.repository.read(this.prisma);
    if (row === null) {
      await this.repository.upsertInitial(this.prisma, this.initialValues());
      // Вторая копия сервера могла успеть первой — правда в базе, а не в нашем INSERT.
      row = await this.repository.read(this.prisma);
      if (row === null) throw new Error('storage_settings row is missing after insert');
    } else {
      this.warnStaleEnv(row);
    }
    this.row = row;
  }

  /** Текущие сроки — из памяти. До `onModuleInit` — ошибка порядка модулей. */
  current(): StorageSettingsValues {
    if (this.row === null) throw new Error('StorageSettingsService.current() called before onModuleInit');
    return valuesOf(this.row);
  }

  view(): StorageSettings {
    if (this.row === null) throw new Error('StorageSettingsService.view() called before onModuleInit');
    return toView(this.row);
  }

  /** Подписка на смену сроков; возвращает отписку. */
  onChange(listener: StorageSettingsListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Сохраняет сроки. Ничего не изменилось — без записи в базу (ни аудита, ни
   * `updated_at`: лишняя запись на SD), ответ тот же. Аудит — только изменённые поля
   * и итог предпросмотра (шаг 233): сколько файлов ушло под удаление этим решением.
   * Предпросмотр — обход папок дней, поэтому до транзакции: внутри неё только база.
   */
  async update(values: StorageSettingsValues, actor: User): Promise<StorageSettings> {
    if (storageSettingsChanges(this.current(), values).length === 0) return this.view();
    const removed = StorageUsageService.removed(await this.usage.preview(this.current(), values));

    const { prev, next } = await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      await this.repository.lock(tx);
      const before = await this.repository.read(tx);
      if (before === null) throw new Error('storage_settings row is missing');
      const changes = storageSettingsChanges(valuesOf(before), values);
      if (changes.length === 0) return { result: { prev: before, next: before } };

      const updated = await this.repository.update(tx, values, actor.id);
      await this.audit.write(tx, {
        type: 'storage.settingsChanged',
        actor: actor satisfies AuditActor,
        params: {
          changes: UI_MESSAGES.system.storageChangesSummary(changes),
          removed: UI_MESSAGES.system.storageRemovedSummary(removed),
        },
      });
      return { result: { prev: before, next: updated } };
    });

    this.apply(prev, next);
    return this.view();
  }

  /**
   * Перечитывает строку из базы (тесты меняют её через `setStorageSettings`) и
   * зовёт слушателей, если сроки изменились.
   */
  async reload(): Promise<void> {
    const row = await this.repository.read(this.prisma);
    if (row === null) throw new Error('storage_settings row is missing');
    this.apply(this.row ?? row, row);
  }

  private apply(prev: StorageSettingsRow, next: StorageSettingsRow): void {
    // Два PUT подряд: память не откатывается к строке, которую уже сменил следующий коммит.
    if (this.row !== null && this.row.updatedAt > next.updatedAt) return;
    const before = this.row === null ? valuesOf(prev) : valuesOf(this.row);
    this.row = next;
    const after = valuesOf(next);
    if (storageSettingsChanges(before, after).length === 0) return;
    for (const listener of this.listeners) {
      try {
        listener(before, after);
      } catch (error) {
        this.logger.error('Storage settings listener failed', error instanceof Error ? error.stack : String(error));
      }
    }
  }

  private initialValues(): StorageSettingsValues {
    const values: StorageSettingsValues = { ...DEFAULT_STORAGE_SETTINGS };
    for (const { field, variable, read } of LEGACY_ENV) {
      const value = read(this.config);
      if (value === undefined) continue;
      if (isStorageValueInRange(field, value)) {
        values[field] = value;
      } else {
        this.logger.warn(
          `${variable}=${value} is out of range and ignored: the retention is ${values[field]} days, set it in System → Storage`,
        );
      }
    }
    return values;
  }

  private warnStaleEnv(row: StorageSettingsRow): void {
    for (const { field, variable, read } of LEGACY_ENV) {
      const value = read(this.config);
      if (value === undefined || value === row[field]) continue;
      this.logger.warn(`${variable} no longer applies: the retention is set in System → Storage (now ${row[field]} days)`);
    }
  }
}

function valuesOf(row: StorageSettingsRow): StorageSettingsValues {
  return {
    passagePhotosRetentionDays: row.passagePhotosRetentionDays,
    intercomSnapshotsRetentionDays: row.intercomSnapshotsRetentionDays,
    reportOriginalsRetentionDays: row.reportOriginalsRetentionDays,
    eventsArchiveAfterMonths: row.eventsArchiveAfterMonths,
  };
}

function toView(row: StorageSettingsRow): StorageSettings {
  return {
    ...valuesOf(row),
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedBy === null ? null : { id: row.updatedBy.id, name: row.updatedBy.displayName },
  };
}
