import type { EventType, JournalPage } from '@reflex/shared';
import { api } from './client';

export interface JournalListParams {
  from?: string;
  to?: string;
  types?: EventType[];
  actorUserId?: string;
  personaId?: string;
  userId?: string;
  search?: string;
  cursor?: string;
}

export const journalApi = {
  list: (params: JournalListParams = {}) =>
    api.get<JournalPage>('/events', {
      query: {
        from: params.from,
        to: params.to,
        types: params.types?.length ? params.types.join(',') : undefined,
        actorUserId: params.actorUserId,
        personaId: params.personaId,
        userId: params.userId,
        search: params.search,
        cursor: params.cursor,
      },
    }),
};
