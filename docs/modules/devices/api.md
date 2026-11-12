# Модуль devices — API

Часть документа модуля, оглавление — [devices.md](../devices.md).

## API

Все маршруты `/api/devices`, сессия + права; изменяющие — с CSRF.

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /devices` · `GET /:id` | `devices.view` | — | `DeviceItem[]` / `DeviceItem` |
| `GET /devices/statuses` · `GET /:id/status` | `devices.view` | — | `DeviceStatus[]` / `DeviceStatus` (из памяти) |
| `GET /:id/diagnostics` | `devices.view` | — | `DeviceDiagnostics` |
| `GET /devices/clock` · `POST /clock/confirm` | `view` / `manage` | — | `ServerClockStatus` |
| `POST /devices` | `devices.manage` | `createDeviceSchema` (`saveDeviceSchema` + `catalogModel`) | `DeviceItem` |
| `PUT /:id` | `devices.manage` | `saveDeviceSchema` (модель не меняется) | `DeviceItem` |
| `POST /:id/copy` | `devices.manage` | `copyDeviceSchema` | `DeviceItem` |
| `PUT /:id/connection` | `devices.manage` | `saveDeviceConnectionSchema` (host, port, scheme, login, password) | `DeviceItem` |
| `POST /:id/probe` | `devices.manage` | `probeDeviceSchema` | `DeviceProbeResult` |
| `PUT /:id/enabled` | `devices.manage` | `setDeviceEnabledSchema` | `DeviceItem` |
| `PUT /:id/passage-photos` | `devices.manage` | `setPassagePhotosSchema` | `DeviceItem` |
| `PUT /:id/placement` | `devices.manage` | `saveDevicePlacementSchema` | `DeviceItem` ([размещение](placement.md#размещение-двери)) |
| `POST /:id/placement/preview` | `devices.manage` | `saveDevicePlacementSchema` | `PlacementImpact` (кого дверь начнёт и перестанет пускать, только чтение, [предпросмотр](placement.md#размещение-двери)) |
| `GET /devices/placement-reference` | `devices.manage` | — | `DevicePlacementReference` (нескрытые зоны для окна размещения) |
| `POST /devices/discovery/search` | `devices.manage` | — | `DeviceDiscoveryResult` ([поиск в сети](discovery.md#поиск-в-сети); 503 `device.discoveryUnavailable`) |
| `GET /:id/settings` | `devices.view` | — | `DeviceSettingsView` |
| `POST /:id/settings/read` | `devices.view` | — | `DeviceSettingsReading` (чтение с терминала) |
| `PUT /:id/settings` | `devices.manage` | `saveDeviceSettingsSchema` | `DeviceSettingsView` (сначала терминал, потом БД) |
| `POST /:id/adoption/inspect` · `POST /:id/adoption` | `devices.manage` | — / `adoptDeviceSchema` | `DeviceAdoptionInspection` / `DeviceItem` |
| `POST /:id/confirm-replacement` | `devices.manage` | — | `DeviceItem` |
| `GET /:id/sync` | `devices.view` | — | `DeviceSyncOverview` |
| `POST /:id/sync` · `/full-resync` · `/deep-reconcile` | `devices.manage` | — | 204 (ставит работу в очередь) |
| `POST /doors` | `devices.control` | `doorCommandSchema` | `DoorsCommandResult` — команда всем включённым устройствам (пожар, блокировка, отбой), итог по каждому; принятые пишутся в журнал как одиночные |
| `POST /:id/door` | `devices.control` | `doorCommandSchema`: `open` \| `holdOpen` \| `holdClosed` \| `normal` | 204 |
| `POST /:id/reboot` | `devices.manage` | — | 204 |
| `POST /:id/network/inspect` · `POST /:id/network` | `devices.manage` | — / `changeDeviceNetworkSchema` | `DeviceNetworkView` / `DeviceNetworkChangeStatus` |
| `GET /devices/capture/sources` | `personas.view` | — | `DeviceCaptureSource[]` |
| `GET /devices/capture/unknown-cards` | `personas.update` | — | `UnknownCard[]` |
| `POST /:id/capture/face` | `personas.update` | — | JPEG (сохраняется обычным `PUT /personas/:id/photo`) |
| `POST /:id/capture/card` | `personas.view` | — | `CapturedCard` |
| `DELETE /:id` | `devices.manage` | `?notCleared=true&detachAccessGroups=true` | 204 |
