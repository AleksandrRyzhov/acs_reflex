import type { PresenceSnapshot, PresenceSummary } from '@reflex/shared';
import { api } from './client';

/** Параметры табло — списки через запятую, как у отчётов (`presenceQuerySchema`). */
export interface PresenceParams {
  departments?: string;
  territories?: string;
}

/** Табло «Кто на объекте» (шаг 145): снимок «сейчас», без периода. */
export const presenceApi = {
  snapshot: (query: PresenceParams) => api.get<PresenceSnapshot>('/presence', { query: { ...query } }),
  summary: () => api.get<PresenceSummary>('/presence/summary'),
};
