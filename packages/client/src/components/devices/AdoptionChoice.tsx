import { Alert, Text } from '@mantine/core';
import { UI_MESSAGES, type DeviceAdoptionInspection, type DeviceAdoptionMode } from '@reflex/shared';
import { OptionCards } from '../common/OptionCards';
import { IconInfoCircle } from '../icons';
import { formatDate } from '../../lib/format';
import { DeviceFields } from './DeviceFields';

const A = UI_MESSAGES.devices.adoption;

/** «Оставить» есть только при своих; иначе на экране остаётся «Очистить». */
export function shownAdoptionMode(chosen: DeviceAdoptionMode, own: number): DeviceAdoptionMode {
  return chosen === 'keepOwn' && own > 0 ? 'keepOwn' : 'clear';
}

/**
 * Сводка людей на терминале и выбор при принятии (шаг 226, ADR-0044, п. 11 и 15).
 * Один блок у мастера и у панели на странице устройства.
 */
export function AdoptionChoice({
  inspection,
  mode,
  onMode,
}: {
  inspection: DeviceAdoptionInspection;
  mode: DeviceAdoptionMode;
  onMode: (mode: DeviceAdoptionMode) => void;
}) {
  const shown = shownAdoptionMode(mode, inspection.own);
  const options: readonly DeviceAdoptionMode[] = inspection.own > 0 ? ['keepOwn', 'clear'] : ['clear'];

  return (
    <>
      {inspection.persons === 0 ? (
        <Text size="sm">{A.empty}</Text>
      ) : (
        <DeviceFields
          rows={[
            [A.own, String(inspection.own)],
            [A.ownElsewhere, String(inspection.ownElsewhere)],
            [A.strangers, String(inspection.strangers)],
          ]}
        />
      )}

      <OptionCards
        ariaLabel={A.choiceLabel}
        value={shown}
        options={options}
        title={(option) => (option === 'keepOwn' ? A.keepOwn : A.clear)}
        description={(option) => (option === 'keepOwn' ? A.keepOwnHint(inspection.own) : A.clearHint(inspection.persons))}
        onChange={onMode}
      />

      {inspection.retired !== null && shown === 'keepOwn' && (
        <Alert variant="light" color="brand" icon={<IconInfoCircle size={16} />}>
          {A.retiredKeep(inspection.retired.name, formatDate(inspection.retired.deletedAt))}
        </Alert>
      )}
      {inspection.retired !== null && shown === 'clear' && (
        <Text size="sm" c="dimmed">
          {A.retiredClear}
        </Text>
      )}
    </>
  );
}
