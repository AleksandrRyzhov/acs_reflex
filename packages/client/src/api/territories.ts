import type { SaveTerritoryDto, TerritoryItem, TerritoryLayout } from '@reflex/shared';
import { api } from './client';

export const territoriesApi = {
  // Без параметра — нескрытые, deleted — только скрытые.
  list: (deleted?: boolean) => api.get<TerritoryItem[]>(deleted ? '/territories?deleted=true' : '/territories'),
  // Экран «Территории» одним запросом: зоны и двери (шаг 132).
  layout: () => api.get<TerritoryLayout>('/territories/layout'),
  create: (dto: SaveTerritoryDto) => api.post<TerritoryItem>('/territories', dto),
  update: (id: number, dto: SaveTerritoryDto) => api.put<TerritoryItem>(`/territories/${id}`, dto),
  // «Удалить» — скрыть (ADR-0025, п. 3).
  hide: (id: number) => api.delete<void>(`/territories/${id}`),
  restore: (id: number) => api.post<TerritoryItem>(`/territories/${id}/restore`, {}),
};
