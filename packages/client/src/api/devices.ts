import type {
  AdoptDeviceDto,
  DeviceAdoptionInspection,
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
  // notCleared — оператор подтвердил удаление, хотя на терминале остаются люди (шаг 116).
  remove: (id: string, options: { notCleared?: boolean } = {}) =>
    api.delete<void>(`/devices/${id}${options.notCleared ? '?notCleared=true' : ''}`),
  updateConnection: (id: string, dto: SaveDeviceConnectionDto) =>
    api.put<DeviceItem>(`/devices/${id}/connection`, dto),
  probe: (id: string, dto: ProbeDeviceDto = {}) => api.post<DeviceProbeResult>(`/devices/${id}/probe`, dto),
  statuses: () => api.get<DeviceStatus[]>('/devices/statuses'),
  status: (id: string) => api.get<DeviceStatus>(`/devices/${id}/status`),
  setEnabled: (id: string, dto: SetDeviceEnabledDto) => api.put<DeviceItem>(`/devices/${id}/enabled`, dto),
  confirmReplacement: (id: string) => api.post<DeviceItem>(`/devices/${id}/confirm-replacement`, {}),
  // Принятие (шаг 116): что на терминале сейчас, затем принятие с очисткой.
  inspectForAdoption: (id: string) => api.post<DeviceAdoptionInspection>(`/devices/${id}/adoption/inspect`, {}),
  adopt: (id: string, dto: AdoptDeviceDto) => api.post<DeviceItem>(`/devices/${id}/adoption`, dto),
  // Часы сервера (шаг 97): доверие и подтверждение оператором «время верное».
  clock: () => api.get<ServerClockStatus>('/devices/clock'),
  confirmClock: () => api.post<ServerClockStatus>('/devices/clock/confirm', {}),
};
