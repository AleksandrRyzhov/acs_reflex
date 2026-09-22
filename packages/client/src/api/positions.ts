import type { PositionItem, SavePositionDto } from '@reflex/shared';
import { api } from './client';

export const positionsApi = {
  list: () => api.get<PositionItem[]>('/positions'),
  get: (id: string) => api.get<PositionItem>(`/positions/${id}`),
  create: (dto: SavePositionDto) => api.post<PositionItem>('/positions', dto),
  update: (id: string, dto: SavePositionDto) => api.put<PositionItem>(`/positions/${id}`, dto),
  remove: (id: string) => api.delete<void>(`/positions/${id}`),
};
