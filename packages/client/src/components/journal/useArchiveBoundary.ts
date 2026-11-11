import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import { journalApi } from '../../api/journal';
import { archiveBoundaryInstant } from '../../lib/format';
import { queryKeys } from '../../lib/query-keys';

/** Граница меняется только переносом месяцев — его сигналы `journal.month*` и так перечитывают ключ. */
const BOUNDARY_STALE_MS = 5 * 60_000;

/**
 * Граница архива журнала (ADR-0047, п. 11, 19): `GET /events-archive/state`.
 *
 * `reachesArchive(from)` — задевает ли период, начатый в `from`, архив: всё
 * раньше границы лежит в `events_archive`. Сравниваются моменты, а не даты:
 * восточнее UTC первые часы месяца после границы — ещё архив, и отчёт за этот
 * месяц сервер тоже предупредит. Граница ещё не пришла — `undefined`
 * («неизвестно»): форма не снимает галочку по незагруженной границе.
 */
export function useArchiveBoundary() {
  const query = useQuery({
    queryKey: queryKeys.eventsArchive.state,
    queryFn: journalApi.archiveState,
    staleTime: BOUNDARY_STALE_MS,
  });
  const boundary = query.data?.boundary;

  const reachesArchive = useCallback(
    (from: Date | undefined): boolean | undefined => {
      if (boundary === undefined) return undefined;
      return boundary !== null && from !== undefined && from.getTime() < archiveBoundaryInstant(boundary).getTime();
    },
    [boundary],
  );

  return { boundary, reachesArchive };
}
