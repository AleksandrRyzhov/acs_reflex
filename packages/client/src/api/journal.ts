import type {
  AccessJournalEntry,
  DeviceDirection,
  EventSeverity,
  JournalPage,
  JournalSource,
  JournalType,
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
  direction?: DeviceDirection;
  search?: string;
  cursor?: string;
  /** Только строки новее этого ключа — хвост живой ленты. */
  after?: string;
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
        direction: params.direction,
        search: params.search,
        cursor: params.cursor,
        after: params.after,
      },
    }),
  // Свежие тревоги двери для нотификации (шаг 105).
  doorAlarms: () => api.get<AccessJournalEntry[]>('/events/door-alarms'),
};
