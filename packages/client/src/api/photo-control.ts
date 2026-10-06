import type { PhotoControlDevice, PhotoControlLatest } from '@reflex/shared';
import { api } from './client';

export const photoControlApi = {
  devices: () => api.get<PhotoControlDevice[]>('/photo-control/devices'),
  latest: (deviceId: string) => api.get<PhotoControlLatest>(`/photo-control/devices/${deviceId}/latest`),
};
