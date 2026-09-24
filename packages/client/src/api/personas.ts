import type { PersonaDepartmentCounts, PersonaListPage, PersonaListQueryDto } from '@reflex/shared';
import { api } from './client';

export const personasApi = {
  list: (params: Partial<PersonaListQueryDto>) =>
    api.get<PersonaListPage>('/personas', { query: params }),
  departmentCounts: () => api.get<PersonaDepartmentCounts>('/personas/department-counts'),
};
