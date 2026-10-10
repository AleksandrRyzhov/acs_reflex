import type {
  ChangeOwnPasswordDto,
  ChangePasswordDto,
  CreateUserDto,
  UpdateUserDto,
  UserDetail,
  UserListItem,
} from '@reflex/shared';
import { queryKeys } from '../lib/query-keys';
import { api } from './client';

export const USERS_KEY = queryKeys.users.all;

export const usersApi = {
  list: () => api.get<UserListItem[]>('/users'),
  get: (id: string) => api.get<UserDetail>(`/users/${id}`),
  create: (dto: CreateUserDto) => api.post<UserDetail>('/users', dto),
  update: (id: string, dto: UpdateUserDto) => api.patch<UserDetail>(`/users/${id}`, dto),
  changePassword: (id: string, dto: ChangePasswordDto) =>
    api.post<void>(`/users/${id}/password`, dto),
  /** Свой пароль — с текущим (любой вошедший оператор). */
  changeOwnPassword: (dto: ChangeOwnPasswordDto) => api.post<void>('/users/me/password', dto),
  remove: (id: string) => api.delete<void>(`/users/${id}`),
};
