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
  // `filter` — уже разобранный сервером объект; в строку запроса он идёт
  // плоскими параметрами через encodePersonaFilter (шаг 64), а не как есть.
  list: (params: Partial<Omit<PersonaListQueryDto, 'filter'>>) =>
    api.get<PersonaListPage>('/personas', { query: params }),
  departmentCounts: () => api.get<PersonaDepartmentCounts>('/personas/department-counts'),
  reference: () => api.get<PersonaReference>('/personas/reference'),
  get: (id: string) => api.get<PersonaDetail>(`/personas/${id}`),
  create: (dto: SavePersonaDto) => api.post<PersonaDetail>('/personas', dto),
  update: (id: string, dto: SavePersonaDto) => api.put<PersonaDetail>(`/personas/${id}`, dto),
  remove: (id: string) => api.delete<void>(`/personas/${id}`),
};
