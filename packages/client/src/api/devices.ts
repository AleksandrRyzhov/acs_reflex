import type {
  DeviceItem,
  DeviceProbeResult,
  ProbeDeviceDto,
  SaveDeviceConnectionDto,
  SaveDeviceDto,
  DeviceStatus,
  ServerClockStatus,
  SetDeviceEnabledDto,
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
  statuses: () => api.get<DeviceStatus[]>('/devices/statuses'),
  status: (id: string) => api.get<DeviceStatus>(`/devices/${id}/status`),
  setEnabled: (id: string, dto: SetDeviceEnabledDto) => api.put<DeviceItem>(`/devices/${id}/enabled`, dto),
  confirmReplacement: (id: string) => api.post<DeviceItem>(`/devices/${id}/confirm-replacement`, {}),
  // Часы сервера (шаг 97): доверие и подтверждение оператором «время верное».
  clock: () => api.get<ServerClockStatus>('/devices/clock'),
  confirmClock: () => api.post<ServerClockStatus>('/devices/clock/confirm', {}),
};
