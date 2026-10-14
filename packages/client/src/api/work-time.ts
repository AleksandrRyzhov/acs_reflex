import type {
  AbsenceItem,
  AddFixedHolidaysResult,
  HolidayItem,
  SaveAbsenceDto,
  SaveDepartmentWorkScheduleDto,
  SaveHolidayDto,
  SavePersonaWorkScheduleDto,
  SaveWorkScheduleDto,
  WorkScheduleAssignments,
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

/** Чей график назначается: подразделения или сотрудника (шаг 150, экраны — шаг 152). */
export type AssignmentOwner = { kind: 'department'; id: string } | { kind: 'persona'; id: string };

const assignmentsPath = (owner: AssignmentOwner) =>
  `/${owner.kind === 'department' ? 'departments' : 'personas'}/${owner.id}/work-schedules`;

/** Назначения графиков с даты: каждый ответ — история и что действует сегодня. */
export const workScheduleAssignmentsApi = {
  get: (owner: AssignmentOwner) => api.get<WorkScheduleAssignments>(assignmentsPath(owner)),
  save: (owner: AssignmentOwner, dto: SaveDepartmentWorkScheduleDto | SavePersonaWorkScheduleDto) =>
    api.put<WorkScheduleAssignments>(assignmentsPath(owner), dto),
  remove: (owner: AssignmentOwner, validFrom: string) =>
    api.delete<WorkScheduleAssignments>(`${assignmentsPath(owner)}/${validFrom}`),
};

export interface AbsenceListParams {
  from: string;
  to: string;
  personas?: readonly string[];
  departments?: readonly string[];
}

/** Отсутствия (шаг 149, экраны — шаг 152). Подразделения — вместе с вложенными (умолчание сервера). */
export const absencesApi = {
  list: ({ from, to, personas, departments }: AbsenceListParams) => {
    const query = new URLSearchParams({ from, to });
    if (personas?.length) query.set('personas', personas.join(','));
    if (departments?.length) query.set('departments', departments.join(','));
    return api.get<AbsenceItem[]>(`/absences?${query}`);
  },
  create: (dto: SaveAbsenceDto) => api.post<AbsenceItem>('/absences', dto),
  update: (id: string, dto: SaveAbsenceDto) => api.put<AbsenceItem>(`/absences/${id}`, dto),
  remove: (id: string) => api.delete<void>(`/absences/${id}`),
};
