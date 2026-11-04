import { Alert, Select, SimpleGrid, Stack, Text } from '@mantine/core';
import type { UseFormReturnType } from '@mantine/form';
import {
  UI_MESSAGES,
  type DevicePlacement,
  type PlacementDirection,
  type PlacementImpact,
  type SaveDevicePlacementDto,
} from '@reflex/shared';
import { OptionCards } from '../common/OptionCards';
import { IconInfoCircle } from '../icons';
import { PlacementImpactNote } from './PlacementImpactNote';

const T = UI_MESSAGES.territories;

/** Вариант направления в форме: `none` — «не учитывать» (`null` в размещении). */
export type DirectionOption = PlacementDirection | 'none';
export const DIRECTION_OPTIONS: readonly DirectionOption[] = ['in', 'out', 'none'];

/** Значение «Второй стороны» для «Снаружи» (`null` в размещении): у Select значения — строки. */
export const OUTSIDE_VALUE = 'outside';

/** Поля размещения без выбора устройства: окно на странице и шаг «Дверь» мастера. */
export interface PlacementFields {
  territoryId: string | null;
  outerTerritoryId: string;
  terminalDirection: DirectionOption;
  buttonDirection: DirectionOption;
}

/** Неразмещённая дверь: вторая сторона — снаружи, терминал — вход, кнопка — выход. */
export function placementFieldsFrom(placement: DevicePlacement | null, initialZoneId?: number): PlacementFields {
  return {
    territoryId: placement !== null ? String(placement.territory.id) : initialZoneId === undefined ? null : String(initialZoneId),
    outerTerritoryId: placement?.outer ? String(placement.outer.id) : OUTSIDE_VALUE,
    terminalDirection: placement ? (placement.terminalDirection ?? 'none') : 'in',
    buttonDirection: placement ? (placement.buttonDirection ?? 'none') : 'out',
  };
}

export function placementToDto(values: PlacementFields): SaveDevicePlacementDto {
  return {
    territoryId: values.territoryId === null ? null : Number(values.territoryId),
    outerTerritoryId: values.outerTerritoryId === OUTSIDE_VALUE ? null : Number(values.outerTerritoryId),
    terminalDirection: values.terminalDirection === 'none' ? null : values.terminalDirection,
    buttonDirection: values.buttonDirection === 'none' ? null : values.buttonDirection,
  };
}

export interface DevicePlacementFieldsProps<T extends PlacementFields> {
  form: UseFormReturnType<T>;
  zones: Array<{ id: number; name: string }>;
  /** Предпросмотр «кого начнёт пускать». `undefined` при показе — ещё считается. */
  impact: PlacementImpact | undefined;
  impactError: Error | null;
  /** Скрыть блок доступа: в мастере зона ещё не выбрана, пояснение — под полем. */
  showImpact?: boolean;
  /** Серое пояснение под зоной (мастер). В окне размещения его нет. */
  zoneDescription?: string;
}

/**
 * Зона, вторая сторона, направления терминала и кнопки, предпросмотр доступа
 * (шаг 226). Окно размещения на странице устройства и шаг «Дверь» мастера.
 */
export function DevicePlacementFields<T extends PlacementFields>({
  form,
  zones,
  impact,
  impactError,
  showImpact = true,
  zoneDescription,
}: DevicePlacementFieldsProps<T>) {
  // FormPathValue у Mantine не принимает обобщённый T — поля здесь ровно срез размещения.
  const fields = form as unknown as UseFormReturnType<PlacementFields>;
  const values = fields.getValues();
  const zoneName = zones.find((zone) => String(zone.id) === values.territoryId)?.name ?? T.zone;
  const outerName =
    values.outerTerritoryId === OUTSIDE_VALUE
      ? null
      : (zones.find((zone) => String(zone.id) === values.outerTerritoryId)?.name ?? null);

  const directionTitle = (option: DirectionOption) =>
    option === 'in' ? T.directionIn : option === 'out' ? T.directionOut : T.directionNone;
  const directionDescription = (option: DirectionOption) =>
    option === 'in'
      ? T.movement(outerName, zoneName)
      : option === 'out'
        ? T.movement(zoneName, outerName)
        : T.directionNoneHint;

  const zoneOptions = zones.map((zone) => ({ value: String(zone.id), label: zone.name }));
  const outerOptions = [
    { value: OUTSIDE_VALUE, label: T.outside },
    ...zoneOptions.filter((zone) => zone.value !== values.territoryId),
  ];

  return (
    <>
      <SimpleGrid cols={{ base: 1, xs: 2 }}>
        <Select
          label={T.zone}
          placeholder={T.zonePlaceholder}
          description={zoneDescription}
          searchable
          nothingFoundMessage={T.nothingFound}
          data={zoneOptions}
          {...fields.getInputProps('territoryId')}
          onChange={(value) => {
            fields.setFieldValue('territoryId', value);
            // Вторая сторона не может совпасть с зоной двери.
            if (value !== null && fields.getValues().outerTerritoryId === value) {
              fields.setFieldValue('outerTerritoryId', OUTSIDE_VALUE);
            }
          }}
        />
        <Select
          label={T.outer}
          searchable
          allowDeselect={false}
          nothingFoundMessage={T.nothingFound}
          data={outerOptions}
          {...fields.getInputProps('outerTerritoryId')}
        />
      </SimpleGrid>

      {showImpact && (
        // Минимальная высота — под одно предупреждение: ответ не сдвигает форму.
        <Stack gap={6} mih={82}>
          <Text size="sm" fw={500}>
            {T.impactTitle}
          </Text>
          <PlacementImpactNote impact={impact} error={impactError} />
        </Stack>
      )}

      <OptionCards
        label={T.terminal}
        value={values.terminalDirection}
        options={DIRECTION_OPTIONS}
        title={directionTitle}
        description={directionDescription}
        onChange={(option) => fields.setFieldValue('terminalDirection', option)}
      />

      <OptionCards
        label={T.button}
        value={values.buttonDirection}
        options={DIRECTION_OPTIONS}
        title={directionTitle}
        description={directionDescription}
        onChange={(option) => fields.setFieldValue('buttonDirection', option)}
      />

      {values.buttonDirection !== 'none' && (
        <Alert variant="light" color="orange" icon={<IconInfoCircle size={16} />}>
          {T.buttonHint}
        </Alert>
      )}
    </>
  );
}
