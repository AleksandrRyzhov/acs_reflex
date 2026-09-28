import type {
  DeviceItem,
  DeviceProbeResult,
  ProbeDeviceDto,
  SaveDeviceConnectionDto,
  SaveDeviceDto,
} from '@reflex/shared';
import { api } from './client';

export const devicesApi = {
  list: () => api.get<DeviceItem[]>('/devices'),
  get: (id: string) => api.get<DeviceItem>(`/devices/${id}`),
  create: (dto: SaveDeviceDto) => api.post<DeviceItem>('/devices', dto),
  update: (id: string, dto: SaveDeviceDto) => api.put<DeviceItem>(`/devices/${id}`, dto),
  remove: (id: string) => api.delete<void>(`/devices/${id}`),
  updateConnection: (id: string, dto: SaveDeviceConnectionDto) =>
    api.put<DeviceItem>(`/devices/${id}/connection`, dto),
  probe: (id: string, dto: ProbeDeviceDto = {}) => api.post<DeviceProbeResult>(`/devices/${id}/probe`, dto),
};
