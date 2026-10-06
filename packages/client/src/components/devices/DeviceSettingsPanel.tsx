import { Alert } from '@mantine/core';
import { UI_MESSAGES, type DeviceItem, type DeviceStatus } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { devicesApi } from '../../api/devices';
import { queryKeys } from '../../lib/query-keys';
import { SectionCard } from '../common/SectionCard';
import { IconSettings } from '../icons';
import { DeviceForm } from './DeviceForm';

/**
 * Настройки устройства — всё, что задаёт оператор, в одном блоке и одной
 * формой прямо на странице: название и подключение (шаг 92) со сменой IP
 * терминала (шаг 123), параметры терминала (шаг 121), кадры проходов
 * (шаг 102), направление.
 */
export function DeviceSettingsPanel({ device, status }: { device: DeviceItem; status: DeviceStatus | null }) {
  // Без терминала: как идёт приведение терминала к настройкам (в памяти сервера).
  const settings = useQuery({
    queryKey: queryKeys.devices.settings(device.id),
    queryFn: () => devicesApi.settings(device.id),
  });
  const terminalError = settings.data?.terminal.error ?? null;

  return (
    <SectionCard title={UI_MESSAGES.devices.settingsTitle} icon={<IconSettings size={16} />}>
      {/* Почему терминал не приведён к настройкам — готовым текстом с сервера. */}
      {terminalError && <Alert color="orange">{terminalError.message}</Alert>}
      <DeviceForm device={device} status={status} />
    </SectionCard>
  );
}
