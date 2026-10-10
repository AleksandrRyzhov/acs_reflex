import type { SystemInfo } from '@reflex/shared';
import { api } from './client';

export const systemApi = {
  info: () => api.get<SystemInfo>('/system'),
};
