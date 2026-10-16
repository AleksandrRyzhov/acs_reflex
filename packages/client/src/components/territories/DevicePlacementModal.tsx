import { Alert, Button, Group, Modal, Select, SimpleGrid, Stack, Text } from '@mantine/core';
import { useForm } from '@mantine/form';
import {
  UI_MESSAGES,
  saveDevicePlacementSchema,
  type DevicePlacement,
  type PlacementDirection,
  type PlacementImpact,
  type SaveDevicePlacementDto,
  type TerritoryLayout,
} from '@reflex/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { devicesApi } from '../../api/devices';
import { applyServerFieldErrors, revealFormErrors, zodFormValidator } from '../../lib/forms';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { ConfirmModal } from '../common/ConfirmModal';
import { OptionCards } from '../common/OptionCards';
import { IconInfoCircle } from '../icons';
import { lostPersonaCount, PlacementImpactNote, placementPreviewQuery } from './PlacementImpactNote';

const T = UI_MESSAGES.territories;

/** Вариант направления в форме: `none` — «не учитывать» (`null` в размещении). */
type DirectionOption = PlacementDirection | 'none';
const DIRECTION_OPTIONS: readonly DirectionOption[] = ['in', 'out', 'none'];

/** Значение «Второй стороны» для «Снаружи» (`null` в размещении): у Select значения — строки. */
const OUTSIDE_VALUE = 'outside';

interface PlacementFormValues {
  deviceId: string | null;
  territoryId: string | null;
  outerTerritoryId: string;
  terminalDirection: DirectionOption;
  buttonDirection: DirectionOption;
}

export interface DevicePlacementModalProps {
  /** Нескрытые зоны. */
  zones: Array<{ id: number; name: string }>;
  /** Задан — режим «Добавить дверь»: первым полем выбирается устройство. */
  doors?: TerritoryLayout['doors'];
  /** Задан — режим «Изменить» для этого устройства. */
  device?: { id: string; name: string; placement: DevicePlacement | null };
  /** Зона двери по умолчанию — выбранная на экране «Территории». */
  initialZoneId?: number;
  onClose: () => void;
}

/**
 * Окно размещения двери (шаг 132, ADR-0025, п. 4). Данные не грузит само:
 * экран «Территории» передаёт их из `layout`, карточка устройства (шаг 133) —
 * из своего справочного маршрута. Так окно работает при любом наборе прав.
 * Монтируется только открытым: значения формы берутся из пропсов при открытии.
 */
export function DevicePlacementModal({ zones, doors, device, initialZoneId, onClose }: DevicePlacementModalProps) {
  const queryClient = useQueryClient();
  const placement = device?.placement ?? null;
  // Сохранение, ждущее подтверждения: дверь перестанет пускать сотрудников (шаг 138).
  const [confirming, setConfirming] = useState<{ deviceId: string; dto: SaveDevicePlacementDto; count: number } | null>(
    null,
  );

  const form = useForm<PlacementFormValues>({
    initialValues: {
      deviceId: device?.id ?? null,
      territoryId: toZoneValue(placement?.territory.id ?? initialZoneId ?? null),
      // Неразмещённая дверь: вторая сторона — снаружи, терминал — вход, кнопка — выход.
      outerTerritoryId: placement?.outer ? String(placement.outer.id) : OUTSIDE_VALUE,
      terminalDirection: placement ? toOption(placement.terminalDirection) : 'in',
      buttonDirection: placement ? toOption(placement.buttonDirection) : 'out',
    },
    validate: (values) => {
      const errors = zodFormValidator(saveDevicePlacementSchema)(toDto(values));
      // Снять с зоны — отдельное действие «Убрать из зоны», здесь зона обязательна.
      if (values.territoryId === null) errors.territoryId ??= T.zonePlaceholder;
      if (values.deviceId === null) errors.deviceId = T.devicePlaceholder;
      return errors;
    },
  });

  const save = useMutation({
    mutationFn: ({ deviceId, dto }: { deviceId: string; dto: SaveDevicePlacementDto }) =>
      devicesApi.setPlacement(deviceId, dto),
    onSuccess: () => {
      notify.success(T.placementSaved);
      queryClient.invalidateQueries({ queryKey: queryKeys.territories.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.devices.all });
      onClose();
    },
    onError: (error) => {
      setConfirming(null);
      // Свой onError отключает общую нотификацию mutationCache, поэтому остальное — вручную.
      if (!applyServerFieldErrors(form, error)) notify.error(error);
    },
  });

  const values = form.getValues();
  const zoneName = zones.find((zone) => String(zone.id) === values.territoryId)?.name ?? T.zone;
  const outerName =
    values.outerTerritoryId === OUTSIDE_VALUE
      ? null
      : (zones.find((zone) => String(zone.id) === values.outerTerritoryId)?.name ?? null);

  // Описания вариантов живые: меняются вместе с выбранными зонами.
  const directionTitle = (option: DirectionOption) =>
    option === 'in' ? T.directionIn : option === 'out' ? T.directionOut : T.directionNone;
  const directionDescription = (option: DirectionOption) =>
    option === 'in'
      ? T.movement(outerName, zoneName)
      : option === 'out'
        ? T.movement(zoneName, outerName)
        : T.directionNoneHint;

  const doorsById = new Map((doors ?? []).map((door) => [door.deviceId, door]));
  const selectedName = device?.name ?? (values.deviceId ? doorsById.get(values.deviceId)?.deviceName : undefined);
  // Двери, уже стоящие в этой зоне, добавлять незачем.
  const doorOptions = (doors ?? [])
    .filter((door) => initialZoneId === undefined || door.placement?.territory.id !== initialZoneId)
    .map((door) => ({ value: door.deviceId, label: door.deviceName }));

  // Зона, где дверь стоит сейчас: у «Добавить дверь» — у выбранного устройства.
  const currentZoneOf = (deviceId: string): number | null =>
    (device?.id === deviceId ? placement : doorsById.get(deviceId)?.placement)?.territory.id ?? null;

  // Последствия — только когда меняется зона: вторая сторона и направления на доступ не влияют.
  const previewZone = values.territoryId === null ? null : Number(values.territoryId);
  const zoneChanged =
    values.deviceId !== null && previewZone !== null && previewZone !== currentZoneOf(values.deviceId);
  const preview = useQuery({
    ...placementPreviewQuery(values.deviceId ?? '', previewZone),
    enabled: zoneChanged,
    placeholderData: keepPreviousData,
  });

  const submit = async (submitted: PlacementFormValues) => {
    if (submitted.deviceId === null) return;
    const deviceId = submitted.deviceId;
    const dto = toDto(submitted);
    if (dto.territoryId !== currentZoneOf(deviceId)) {
      // Тот же запрос, что у блока «Доступ»: из кэша, если он свежий.
      let impact;
      try {
        impact = await queryClient.fetchQuery(placementPreviewQuery(deviceId, dto.territoryId));
      } catch (error) {
        notify.error(error);
        return;
      }
      // Потеря доступа — только с подтверждением; не блокируется.
      if (impact.losses.length > 0) {
        setConfirming({ deviceId, dto, count: lostPersonaCount(impact) });
        return;
      }
    }
    save.mutate({ deviceId, dto });
  };

  const zoneOptions = zones.map((zone) => ({ value: String(zone.id), label: zone.name }));
  const outerOptions = [
    { value: OUTSIDE_VALUE, label: T.outside },
    ...zoneOptions.filter((zone) => zone.value !== values.territoryId),
  ];

  return (
    <>
      <Modal opened onClose={onClose} size="lg" title={selectedName ? T.placementTitleOf(selectedName) : T.placementTitle}>
        <form onSubmit={form.onSubmit((submitted) => void submit(submitted), revealFormErrors)}>
          <Stack gap="md">
            {doors !== undefined && (
              <Select
                label={T.device}
                placeholder={T.devicePlaceholder}
                searchable
                nothingFoundMessage={T.noDevices}
                data={doorOptions}
                renderOption={({ option }) => {
                  const current = doorsById.get(option.value)?.placement?.territory.name;
                  return (
                    <Stack gap={0}>
                      <Text size="sm">{option.label}</Text>
                      {current !== undefined && (
                        <Text size="xs" c="dimmed">
                          {T.deviceCurrently(current)}
                        </Text>
                      )}
                    </Stack>
                  );
                }}
                {...form.getInputProps('deviceId')}
              />
            )}

            <SimpleGrid cols={{ base: 1, xs: 2 }}>
              <Select
                label={T.zone}
                placeholder={T.zonePlaceholder}
                searchable
                nothingFoundMessage={T.nothingFound}
                data={zoneOptions}
                {...form.getInputProps('territoryId')}
                onChange={(value) => {
                  form.setFieldValue('territoryId', value);
                  // Вторая сторона не может совпасть с зоной двери.
                  if (value !== null && form.getValues().outerTerritoryId === value) {
                    form.setFieldValue('outerTerritoryId', OUTSIDE_VALUE);
                  }
                }}
              />
              <Select
                label={T.outer}
                searchable
                allowDeselect={false}
                nothingFoundMessage={T.nothingFound}
                data={outerOptions}
                {...form.getInputProps('outerTerritoryId')}
              />
            </SimpleGrid>

            {/* Минимальная высота — под одно предупреждение: ответ не сдвигает форму. */}
            <Stack gap={6} mih={82}>
              <Text size="sm" fw={500}>
                {T.impactTitle}
              </Text>
              <PlacementImpactNote
                impact={zoneChanged ? preview.data : NO_IMPACT}
                error={zoneChanged ? preview.error : null}
              />
            </Stack>

            <OptionCards
              label={T.terminal}
              value={values.terminalDirection}
              options={DIRECTION_OPTIONS}
              title={directionTitle}
              description={directionDescription}
              onChange={(option) => form.setFieldValue('terminalDirection', option)}
            />

            <OptionCards
              label={T.button}
              value={values.buttonDirection}
              options={DIRECTION_OPTIONS}
              title={directionTitle}
              description={directionDescription}
              onChange={(option) => form.setFieldValue('buttonDirection', option)}
            />

            {values.buttonDirection !== 'none' && (
              <Alert variant="light" color="orange" icon={<IconInfoCircle size={16} />}>
                {T.buttonHint}
              </Alert>
            )}

            <Group justify="flex-end" mt="xs">
              <Button variant="default" onClick={onClose}>
                {UI_MESSAGES.common.cancel}
              </Button>
              <Button type="submit" loading={save.isPending}>
                {UI_MESSAGES.common.save}
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>

      <ConfirmModal
        opened={confirming !== null}
        title={T.confirmLossTitle}
        message={confirming ? T.confirmLossMessage(confirming.count, selectedName ?? '') : ''}
        confirmLabel={T.confirmLossSave}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={save.isPending}
        onConfirm={() => confirming && save.mutate({ deviceId: confirming.deviceId, dto: confirming.dto })}
        onClose={() => setConfirming(null)}
      />
    </>
  );
}

/** Зона не меняется — доступ тоже. */
const NO_IMPACT: PlacementImpact = { gains: [], losses: [] };

function toZoneValue(id: number | null): string | null {
  return id === null ? null : String(id);
}

function toOption(direction: PlacementDirection | null): DirectionOption {
  return direction ?? 'none';
}

function toDto(values: PlacementFormValues): SaveDevicePlacementDto {
  return {
    territoryId: values.territoryId === null ? null : Number(values.territoryId),
    outerTerritoryId: values.outerTerritoryId === OUTSIDE_VALUE ? null : Number(values.outerTerritoryId),
    terminalDirection: values.terminalDirection === 'none' ? null : values.terminalDirection,
    buttonDirection: values.buttonDirection === 'none' ? null : values.buttonDirection,
  };
}
