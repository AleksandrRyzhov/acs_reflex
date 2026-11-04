import type {
  AdoptDeviceDto,
  ChangeDeviceNetworkDto,
  CopyDeviceDto,
  CreateDeviceDto,
  DeviceDiscoveryResult,
  DeviceNetworkChangeStatus,
  DeviceNetworkView,
  DeviceAdoptionInspection,
  DeviceDiagnostics,
  DeviceItem,
  DevicePlacementReference,
  DeviceProbeResult,
  PlacementImpact,
  DeviceSettingsReading,
  DeviceSettingsView,
  ProbeDeviceDto,
  SaveDeviceSettingsDto,
  SaveDevicePlacementDto,
  SetPassagePhotosDto,
  SaveDeviceConnectionDto,
  SaveDeviceDto,
  DeviceStatus,
  DeviceCaptureSource,
  CapturedCard,
  UnknownCard,
  DeviceSyncOverview,
  DoorCommand,
  DoorsCommandResult,
  ServerClockStatus,
  SetDeviceEnabledDto,
} from '@reflex/shared';
import { api } from './client';

export const devicesApi = {
  list: () => api.get<DeviceItem[]>('/devices'),
  get: (id: string) => api.get<DeviceItem>(`/devices/${id}`),
  create: (dto: CreateDeviceDto) => api.post<DeviceItem>('/devices', dto),
  // Поиск в подсети сервера (шаг 222): рассылка SADP, ~3 с; ответ — подсказка для мастера добавления.
  discover: () => api.post<DeviceDiscoveryResult>('/devices/discovery/search', {}),
  update: (id: string, dto: SaveDeviceDto) => api.put<DeviceItem>(`/devices/${id}`, dto),
  // Копия: своё название, адрес и пароль, остальное — образца.
  copy: (id: string, dto: CopyDeviceDto) => api.post<DeviceItem>(`/devices/${id}/copy`, dto),
  // notCleared — оператор подтвердил удаление, хотя на терминале остаются люди (шаг 116);
  // detachAccessGroups — подтвердил, что устройство уберётся из своих групп доступа.
  remove: (id: string, options: { notCleared?: boolean; detachAccessGroups?: boolean } = {}) => {
    const query = new URLSearchParams();
    if (options.notCleared) query.set('notCleared', 'true');
    if (options.detachAccessGroups) query.set('detachAccessGroups', 'true');
    const search = query.size > 0 ? `?${query}` : '';
    return api.delete<void>(`/devices/${id}${search}`);
  },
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
  // Синхронизация (шаг 118): статус, «синхронизировать», глубокая сверка (шаг 117), «перезалить всё».
  sync: (id: string) => api.get<DeviceSyncOverview>(`/devices/${id}/sync`),
  syncNow: (id: string) => api.post<void>(`/devices/${id}/sync`, {}),
  deepReconcile: (id: string) => api.post<void>(`/devices/${id}/deep-reconcile`, {}),
  fullResync: (id: string) => api.post<void>(`/devices/${id}/full-resync`, {}),
  // Часы сервера (шаг 97): доверие и подтверждение оператором «время верное».
  clock: () => api.get<ServerClockStatus>('/devices/clock'),
  confirmClock: () => api.post<ServerClockStatus>('/devices/clock/confirm', {}),
  // Управление (шаг 120): дверь — право devices.control, перезагрузка — devices.manage.
  controlDoor: (id: string, command: DoorCommand) => api.post<void>(`/devices/${id}/door`, { command }),
  // Все двери разом (аудит 2026-10): итог по каждому устройству.
  controlAllDoors: (command: DoorCommand) => api.post<DoorsCommandResult>('/devices/doors', { command }),
  reboot: (id: string) => api.post<void>(`/devices/${id}/reboot`, {}),
  // Параметры (шаги 121–122): дверь и терминал; кадры проходов — своим запросом (шаг 102).
  settings: (id: string) => api.get<DeviceSettingsView>(`/devices/${id}/settings`),
  diagnostics: (id: string) => api.get<DeviceDiagnostics>(`/devices/${id}/diagnostics`),
  saveSettings: (id: string, dto: SaveDeviceSettingsDto) => api.put<DeviceSettingsView>(`/devices/${id}/settings`, dto),
  // Параметры, как их сейчас отдаёт терминал: страница показывает их, а не базу.
  readSettings: (id: string) => api.post<DeviceSettingsReading>(`/devices/${id}/settings/read`, {}),
  setPassagePhotos: (id: string, dto: SetPassagePhotosDto) => api.put<DeviceItem>(`/devices/${id}/passage-photos`, dto),
  // Размещение двери (шаг 131): зона, вторая сторона, направления терминала и кнопки.
  setPlacement: (id: string, dto: SaveDevicePlacementDto) => api.put<DeviceItem>(`/devices/${id}/placement`, dto),
  // Зоны для окна размещения в карточке (шаг 133): под devices.manage, без territories.view.
  placementReference: () => api.get<DevicePlacementReference>('/devices/placement-reference'),
  // Кого дверь начнёт и перестанет пускать (шаг 138): только чтение, тело — то же размещение.
  placementPreview: (id: string, dto: SaveDevicePlacementDto) =>
    api.post<PlacementImpact>(`/devices/${id}/placement/preview`, dto),
  // Смена IP (шаг 123): сеть терминала — запрос к нему, поэтому POST; сама смена — 202, ход — в статусе.
  inspectNetwork: (id: string) => api.post<DeviceNetworkView>(`/devices/${id}/network/inspect`, {}),
  changeNetwork: (id: string, dto: ChangeDeviceNetworkDto) => api.post<DeviceNetworkChangeStatus>(`/devices/${id}/network`, dto),
  // Снятие терминалом (шаг 124): право personas.update; лицо — JPEG для предпросмотра, сохраняется загрузкой фото.
  captureSources: () => api.get<DeviceCaptureSource[]>('/devices/capture/sources'),
  // signal — «Отмена» и закрытие окна: сервер по обрыву перестаёт ждать терминал (шаг 219).
  captureFace: (id: string, signal?: AbortSignal) =>
    api.post<Blob>(`/devices/${id}/capture/face`, {}, { responseType: 'blob', signal }),
  captureCard: (id: string, signal?: AbortSignal) => api.post<CapturedCard>(`/devices/${id}/capture/card`, {}, { signal }),
  unknownCards: () => api.get<UnknownCard[]>('/devices/capture/unknown-cards'),
};
