import type { AccessEventCategory, AccessEventEntry, AccessEventsPage, DeviceDirection } from '@reflex/shared';
import { api } from './client';

/** Параметры `GET /access-events` (шаг 103); списки уходят через запятую. */
export interface AccessEventsListParams {
  from?: string;
  to?: string;
  devices?: string[];
  personas?: string[];
  departments?: string[];
  categories?: AccessEventCategory[];
  direction?: DeviceDirection;
  cursor?: string;
  /** Только строки новее этого ключа — хвост живой ленты. */
  after?: string;
}

const list = (values: readonly string[] | undefined) => (values?.length ? values.join(',') : undefined);

export const accessEventsApi = {
  list: (params: AccessEventsListParams = {}) =>
    api.get<AccessEventsPage>('/access-events', {
      query: {
        from: params.from,
        to: params.to,
        devices: list(params.devices),
        personas: list(params.personas),
        departments: list(params.departments),
        categories: list(params.categories),
        direction: params.direction,
        cursor: params.cursor,
        after: params.after,
      },
    }),
  // Свежие тревоги двери для нотификации (шаг 105).
  doorAlarms: () => api.get<AccessEventEntry[]>('/access-events/door-alarms'),
};
