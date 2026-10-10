import type { HealthResponse } from '@reflex/shared';
import { api } from './client';

export const healthApi = {
  // `down` сервер отдаёт с 503 и тем же телом: для экрана это ответ — что именно не работает.
  get: () => api.get<HealthResponse>('/health', { answerStatuses: [503] }),
};
