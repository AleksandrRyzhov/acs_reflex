import type {
  ChangePasswordDto,
  CreateUserDto,
  UpdateUserDto,
  UserDetail,
  UserListItem,
} from '@reflex/shared';
import { api } from './client';

export const USERS_KEY = ['users'] as const;

export const usersApi = {
  list: () => api.get<UserListItem[]>('/users'),
  get: (id: string) => api.get<UserDetail>(`/users/${id}`),
  create: (dto: CreateUserDto) => api.post<UserDetail>('/users', dto),
  update: (id: string, dto: UpdateUserDto) => api.patch<UserDetail>(`/users/${id}`, dto),
  changePassword: (id: string, dto: ChangePasswordDto) =>
    api.post<void>(`/users/${id}/password`, dto),
  remove: (id: string) => api.delete<void>(`/users/${id}`),
};
