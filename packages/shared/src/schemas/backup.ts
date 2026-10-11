/**
 * Состояние резервного копирования (шаг 83). Файл пишет
 * `deploy/backup/reflex-backup.sh` после каждой попытки; сервер его только
 * читает — для health и раздела «Система».
 */
export interface BackupStatus {
  /** Последняя попытка, ISO; `null` — попыток не было. */
  lastAttemptAt: string | null;
  /** Последняя удачная копия, ISO; `null` — ни одной. */
  lastSuccessAt: string | null;
  /** Последняя попытка удалась. */
  ok: boolean;
  /** Имя последней удачной копии на носителе. */
  file: string | null;
  /** Её размер, байт. */
  sizeBytes: number | null;
  /** Почему не удалась последняя попытка — текстом скрипта. */
  error: string | null;
}

/** Копия старше — health предупреждает (`backup.stale`): ночная копия пропущена больше одного раза. */
export const BACKUP_STALE_HOURS = 48;
