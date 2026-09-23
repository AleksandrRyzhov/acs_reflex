import type { CreateDepartmentDto, DepartmentItem, MoveDepartmentDto, RenameDepartmentDto } from '@reflex/shared';
import { api } from './client';

export const departmentsApi = {
  list: () => api.get<DepartmentItem[]>('/departments'),
  create: (dto: CreateDepartmentDto) => api.post<DepartmentItem>('/departments', dto),
  rename: (id: string, dto: RenameDepartmentDto) => api.put<DepartmentItem>(`/departments/${id}`, dto),
  move: (id: string, dto: MoveDepartmentDto) => api.post<DepartmentItem>(`/departments/${id}/move`, dto),
  remove: (id: string) => api.delete<void>(`/departments/${id}`),
};
