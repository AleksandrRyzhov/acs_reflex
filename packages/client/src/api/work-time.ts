import type {
  AddFixedHolidaysResult,
  HolidayItem,
  SaveHolidayDto,
  SaveWorkScheduleDto,
  WorkScheduleItem,
  WorkScheduleListItem,
} from '@reflex/shared';
import { api } from './client';

/** Графики работы (шаг 148; счётчики в списке — шаг 151). */
export const workSchedulesApi = {
  list: () => api.get<WorkScheduleListItem[]>('/work-schedules'),
  get: (id: string) => api.get<WorkScheduleItem>(`/work-schedules/${id}`),
  create: (dto: SaveWorkScheduleDto) => api.post<WorkScheduleItem>('/work-schedules', dto),
  update: (id: string, dto: SaveWorkScheduleDto) => api.put<WorkScheduleItem>(`/work-schedules/${id}`, dto),
  remove: (id: string) => api.delete<void>(`/work-schedules/${id}`),
};

/** Производственный календарь (шаг 149). */
export const holidaysApi = {
  list: (year: number) => api.get<HolidayItem[]>(`/holidays?year=${year}`),
  save: (date: string, dto: SaveHolidayDto) => api.put<HolidayItem>(`/holidays/${date}`, dto),
  remove: (date: string) => api.delete<void>(`/holidays/${date}`),
  addFixed: (year: number) => api.post<AddFixedHolidaysResult>('/holidays/fixed', { year }),
};
