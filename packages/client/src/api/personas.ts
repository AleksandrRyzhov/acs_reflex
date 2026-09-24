import {
  encodePersonaFilter,
  type PersonaDepartmentCounts,
  type PersonaDetail,
  type PersonaListPage,
  type PersonaListQueryDto,
  type PersonaReference,
  type SavePersonaDto,
} from '@reflex/shared';
import { api } from './client';

export const personasApi = {
  // `filter` в строку запроса идёт плоскими параметрами через
  // encodePersonaFilter (шаг 64) — тем же разбором, что и на сервере.
  list: ({ filter, ...params }: Partial<PersonaListQueryDto>) =>
    api.get<PersonaListPage>('/personas', { query: { ...params, ...(filter ? encodePersonaFilter(filter) : {}) } }),
  departmentCounts: () => api.get<PersonaDepartmentCounts>('/personas/department-counts'),
  reference: () => api.get<PersonaReference>('/personas/reference'),
  get: (id: string) => api.get<PersonaDetail>(`/personas/${id}`),
  create: (dto: SavePersonaDto) => api.post<PersonaDetail>('/personas', dto),
  update: (id: string, dto: SavePersonaDto) => api.put<PersonaDetail>(`/personas/${id}`, dto),
  remove: (id: string) => api.delete<void>(`/personas/${id}`),
};
