import type { CurrentUser, LoginRequestDto, LoginResponse, ServerClock, SessionInfo } from '@reflex/shared';
import { api } from './client';

export const authApi = {
  login: (dto: LoginRequestDto) => api.post<LoginResponse>('/auth/login', dto),
  logout: () => api.post<void>('/auth/logout'),
  me: () => api.get<CurrentUser>('/auth/me'),
  clock: () => api.get<ServerClock>('/auth/clock'),
  sessions: () => api.get<SessionInfo[]>('/auth/sessions'),
  revokeSession: (id: string) => api.delete<void>(`/auth/sessions/${id}`),
};
