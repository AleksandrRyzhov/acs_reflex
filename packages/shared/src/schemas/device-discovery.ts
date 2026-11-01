/**
 * Поиск устройств в своей подсети (шаг 222, ADR-0044, п. 1–3 и «Пересмотр
 * 2026-11-01»). Ответ поиска — подсказка для формы добавления, а не
 * удостоверение: кто отвечает по адресу, решает проверка связи.
 */
import type { DeviceDriver } from '../devices/catalog';
import type { DeviceRetirement } from './device';

export interface DiscoveredDevice {
  /** Чей источник нашёл (драйвер справочника, ADR-0046, п. 8). */
  driver: DeviceDriver;
  /** `AA:BB:CC:DD:EE:FF`. */
  macAddress: string;
  serialNumber: string | null;
  /** Что сообщило устройство о своей модели. */
  model: string | null;
  /** Ключ справочника; `null` — модели нет в справочнике или её больше нельзя добавлять. */
  catalogModel: string | null;
  firmwareVersion: string | null;
  /** IPv4 из ответа устройства. */
  host: string;
  mask: string | null;
  gateway: string | null;
  /** HTTP-порт из ответа; HTTPS-порта устройство в поиске не сообщает. */
  httpPort: number | null;
  /** Неактивированный выбрать нельзя: пароль задаётся на экране терминала. */
  activated: boolean;
  /** Адрес в `DEVICE_ALLOWED_NETWORKS`: иначе сервер к нему не подключится. */
  addressAllowed: boolean;
  /** Адрес в сети одного из интерфейсов сервера. */
  sameSubnet: boolean;
  /** Уже в системе: по серийному номеру, иначе по MAC. */
  inSystem: { deviceId: string; name: string } | null;
  /** Был в системе и удалён (шаг 221, ADR-0044, п. 3): последнее удаление по серийному номеру; только вне системы. */
  retired: DeviceRetirement | null;
}

export interface DeviceDiscoveryResult {
  searchedAt: string;
  devices: DiscoveredDevice[];
}
