import type {
  PersonaDepartmentCounts,
  PersonaDetail,
  PersonaListPage,
  PersonaListQueryDto,
  PersonaReference,
  SavePersonaDto,
} from '@reflex/shared';
import { api } from './client';

export const personasApi = {
  list: (params: Partial<PersonaListQueryDto>) =>
    api.get<PersonaListPage>('/personas', { query: params }),
  departmentCounts: () => api.get<PersonaDepartmentCounts>('/personas/department-counts'),
  reference: () => api.get<PersonaReference>('/personas/reference'),
  get: (id: string) => api.get<PersonaDetail>(`/personas/${id}`),
  create: (dto: SavePersonaDto) => api.post<PersonaDetail>('/personas', dto),
  update: (id: string, dto: SavePersonaDto) => api.put<PersonaDetail>(`/personas/${id}`, dto),
  remove: (id: string) => api.delete<void>(`/personas/${id}`),
};
