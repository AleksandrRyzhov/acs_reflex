import type { DeviceItem, SaveDeviceDto } from '@reflex/shared';
import { api } from './client';

export const devicesApi = {
  list: () => api.get<DeviceItem[]>('/devices'),
  get: (id: string) => api.get<DeviceItem>(`/devices/${id}`),
  create: (dto: SaveDeviceDto) => api.post<DeviceItem>('/devices', dto),
  update: (id: string, dto: SaveDeviceDto) => api.put<DeviceItem>(`/devices/${id}`, dto),
  remove: (id: string) => api.delete<void>(`/devices/${id}`),
};
