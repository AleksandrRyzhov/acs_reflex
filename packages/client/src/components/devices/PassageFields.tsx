import { Alert } from '@mantine/core';
import type { UseFormReturnType } from '@mantine/form';
import { PASSAGE_CONFIRMATION_MODES, PASSAGE_KINDS, UI_MESSAGES, type PassageConfirmationMode, type PassageKind } from '@reflex/shared';
import { OptionCards } from '../common/OptionCards';
import { IconAlertTriangle } from '../icons';

const T = UI_MESSAGES.devices;

/** Поля фиксации и типа прохода — их достаточно форме страницы и шагу «Дверь». */
interface PassageSlice {
  passageConfirmation: PassageConfirmationMode;
  passageKind: PassageKind;
}

/**
 * Фиксация прохода и тип прохода (ADR-0024). Настройки сервера, а не терминала:
 * доступны и без связи. Варианты — карточками с описанием: разница между ними
 * не читается из двух слов. «По датчику» без подключённого датчика превратит
 * каждый доступ в «не прошёл» — предупреждение рядом с выбором, а не после.
 * Тип прохода важен только при фиксации по датчику — без неё он скрыт.
 */
export function PassageFields<T extends PassageSlice>({ form }: { form: UseFormReturnType<T> }) {
  // FormPathValue у Mantine не принимает обобщённый T — поля здесь ровно срез фиксации.
  const fields = form as unknown as UseFormReturnType<PassageSlice>;
  const { passageConfirmation, passageKind } = fields.getValues();
  return (
    <>
      <OptionCards
        label={T.passageConfirmation}
        value={passageConfirmation}
        options={PASSAGE_CONFIRMATION_MODES}
        title={(mode) => T.passageConfirmationValues[mode]}
        description={(mode) => T.passageConfirmationHints[mode]}
        onChange={(mode) => fields.setFieldValue('passageConfirmation', mode)}
      />
      {passageConfirmation === 'doorSensor' && (
        <>
          <Alert color="yellow" variant="light" icon={<IconAlertTriangle size={16} />}>
            {T.passageConfirmationSensorWarning}
          </Alert>
          <OptionCards
            label={T.passageKind}
            value={passageKind}
            options={PASSAGE_KINDS}
            title={(kind) => T.passageKindValues[kind]}
            description={(kind) => T.passageKindHints[kind]}
            onChange={(kind) => fields.setFieldValue('passageKind', kind)}
          />
        </>
      )}
    </>
  );
}
