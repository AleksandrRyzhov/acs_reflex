import type {
  AccessGroupDetail,
  AccessGroupListItem,
  AccessGroupReference,
  SaveAccessGroupDto,
} from '@reflex/shared';
import { api } from './client';

export const accessGroupsApi = {
  list: () => api.get<AccessGroupListItem[]>('/access-groups'),
  reference: () => api.get<AccessGroupReference>('/access-groups/reference'),
  get: (id: string) => api.get<AccessGroupDetail>(`/access-groups/${id}`),
  create: (dto: SaveAccessGroupDto) => api.post<AccessGroupDetail>('/access-groups', dto),
  update: (id: string, dto: SaveAccessGroupDto) => api.put<AccessGroupDetail>(`/access-groups/${id}`, dto),
  remove: (id: string) => api.delete<void>(`/access-groups/${id}`),
};
