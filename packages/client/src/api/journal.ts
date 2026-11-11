import type {
  AccessJournalEntry,
  EventSeverity,
  EventsArchiveStateResponse,
  JournalPage,
  JournalSource,
  JournalType,
  PassageOutcomeMark,
} from '@reflex/shared';
import { api } from './client';

/** Параметры `GET /events` (ADR-0023, п. 13); списки уходят через запятую. */
export interface JournalListParams {
  from?: string;
  to?: string;
  types?: JournalType[];
  severities?: EventSeverity[];
  sources?: JournalSource[];
  personas?: string[];
  devices?: string[];
  departments?: string[];
  actors?: string[];
  /** Номера зон (шаг 135): только события терминала, где зона — откуда или куда. */
  territories?: string[];
  search?: string;
  cursor?: string;
  /** Только строки новее этого ключа — хвост живой ленты. */
  after?: string;
  /** «+ архивные события» (ADR-0047, п. 18): лента продолжается в архив. */
  archive?: boolean;
}

const list = (values: readonly string[] | undefined) => (values?.length ? values.join(',') : undefined);

export const journalApi = {
  list: (params: JournalListParams = {}) =>
    api.get<JournalPage>('/events', {
      query: {
        from: params.from,
        to: params.to,
        types: list(params.types),
        severities: list(params.severities),
        sources: list(params.sources),
        personas: list(params.personas),
        devices: list(params.devices),
        departments: list(params.departments),
        actors: list(params.actors),
        territories: list(params.territories),
        search: params.search,
        cursor: params.cursor,
        after: params.after,
        archive: params.archive ? '1' : undefined,
      },
    }),
  // Итоги доступа по датчику двери за последние минуты (ADR-0024).
  passageOutcomes: () => api.get<PassageOutcomeMark[]>('/events/passage-outcomes'),
  // Свежие тревоги двери для нотификации (шаг 105).
  doorAlarms: () => api.get<AccessJournalEntry[]>('/events/door-alarms'),
  // Граница архива (ADR-0047, п. 19): первый месяц не в архиве; `null` — архив пуст.
  archiveState: () => api.get<EventsArchiveStateResponse>('/events-archive/state'),
};
