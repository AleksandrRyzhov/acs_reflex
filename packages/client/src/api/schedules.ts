import type { SaveScheduleDto, ScheduleDetail, ScheduleListItem } from '@reflex/shared';
import { api } from './client';

export const schedulesApi = {
  list: () => api.get<ScheduleListItem[]>('/schedules'),
  get: (id: string) => api.get<ScheduleDetail>(`/schedules/${id}`),
  create: (dto: SaveScheduleDto) => api.post<ScheduleDetail>('/schedules', dto),
  update: (id: string, dto: SaveScheduleDto) => api.put<ScheduleDetail>(`/schedules/${id}`, dto),
  remove: (id: string) => api.delete<void>(`/schedules/${id}`),
};
