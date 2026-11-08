import type {
  IntercomDeviceCenterInput,
  IntercomNumberInput,
  IntercomNumberOption,
  IntercomNumberView,
  IntercomSettingsInput,
  IntercomSettingsView,
  UserIntercomNumber,
} from '@reflex/shared';
import { api } from './client';

export const intercomNumbersApi = {
  list: () => api.get<IntercomNumberView[]>('/intercom/numbers'),
  options: () => api.get<IntercomNumberOption[]>('/intercom/numbers/options'),
  create: (input: IntercomNumberInput) => api.post<IntercomNumberView>('/intercom/numbers', input),
  update: (id: string, input: IntercomNumberInput) => api.put<IntercomNumberView>(`/intercom/numbers/${id}`, input),
  remove: (id: string) => api.delete<void>(`/intercom/numbers/${id}`),
  settings: () => api.get<IntercomSettingsView>('/intercom/settings'),
  setSettings: (input: IntercomSettingsInput) => api.put<IntercomSettingsView>('/intercom/settings', input),
  setDeviceCenter: (deviceId: string, input: IntercomDeviceCenterInput) =>
    api.put<void>(`/intercom/devices/${deviceId}/center`, input),
  listForUser: (userId: string) => api.get<UserIntercomNumber[]>(`/users/${userId}/intercom-numbers`),
};
