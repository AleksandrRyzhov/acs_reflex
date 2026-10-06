import { Button, Collapse, Group, NumberInput, SegmentedControl, Select, SimpleGrid, Stack, Text, ThemeIcon } from '@mantine/core';
import {
  RECOGNITION_FLAGS,
  RECOGNITION_PATHS,
  RECOGNITION_RANGES,
  UI_MESSAGES,
  emptyRecognitionSettings,
  formatErrorMessage,
  recognitionValue,
  type DeviceAntiSpoofingLevel,
  type DeviceFaceDistance,
  type DeviceNoMaskStrategy,
  type RecognitionFlag,
  type RecognitionOption,
  type RecognitionPath,
  type RecognitionRange,
  type DeviceLanguage,
  type DeviceSettingsReading,
  type DeviceSettingsSupport,
  type DeviceVerifyMode,
  type DoorContactType,
  type SaveDeviceSettingsDto,
  type SettingRange,
} from '@reflex/shared';
import { useState, type ReactNode } from 'react';
import { IconChevronDown, IconChevronUp, IconDeviceTablet, IconDoor, IconFaceId } from '../icons';
import type { DeviceFormApi, DeviceFormValues, DeviceParameterValues } from './device-form-values';

const T = UI_MESSAGES.devices;

/**
 * Параметры устройства в форме устройства: дверь и терминал (шаг 121), кадры
 * проходов (шаг 102).
 *
 * Значения — прочитанные с терминала, а не из базы: форма показывает, что
 * терминал делает на самом деле. «Как на устройстве» нет — каждый параметр,
 * который терминал поддерживает, задаёт система. Поле, которого у терминала
 * нет (не объявлено в capabilities, не пришло при чтении), — неактивно.
 * Варианты и пределы — из capabilities последнего подключения.
 *
 * Распознавание лиц (разведка В19): переключатели и варианты — на виду, числа
 * (пороги, углы, качество) — под свёрнутым «Дополнительно»: неверный порог —
 * и терминал перестаёт узнавать своих или пускает похожих.
 */

type ParameterPath =
  | 'door.openDuration'
  | 'door.alarmTimeout'
  | 'door.doorSensor'
  | 'door.exitButton'
  | 'door.lock'
  | 'verifyMode'
  | 'faceDistance'
  | 'language'
  | 'showName'
  | 'passagePhotos'
  | RecognitionPath;

export function emptyParameterValues(): DeviceParameterValues {
  return {
    showName: null,
    verifyMode: null,
    language: null,
    faceDistance: null,
    door: { openDuration: null, alarmTimeout: null, doorSensor: null, exitButton: null, lock: null },
    ...emptyRecognitionSettings(),
    passagePhotos: null,
  };
}

/** Есть ли параметр у терминала: объявлен в capabilities или (кадры — ADR-0017) пришёл при чтении. */
function availability(reading: DeviceSettingsReading): Record<ParameterPath, boolean> {
  const support = reading.support;
  const recognition = {} as Record<RecognitionPath, boolean>;
  for (const path of RECOGNITION_PATHS) recognition[path] = recognitionAvailable(support, path);
  return {
    ...recognition,
    'door.openDuration': support?.door.openDuration != null,
    'door.alarmTimeout': support?.door.alarmTimeout != null,
    'door.doorSensor': (support?.door.doorSensor.length ?? 0) > 0,
    'door.exitButton': (support?.door.exitButton.length ?? 0) > 0,
    'door.lock': (support?.door.lock.length ?? 0) > 0,
    faceDistance: (support?.faceDistances.length ?? 0) > 0,
    verifyMode: (support?.verifyModes.length ?? 0) > 0,
    language: (support?.languages.length ?? 0) > 0,
    showName: support?.showName === true,
    passagePhotos: reading.values.passagePhotos !== null,
  };
}

function recognitionAvailable(support: DeviceSettingsSupport | null, path: RecognitionPath): boolean {
  if (support === null) return false;
  if (isFlag(path)) return support.recognition.flags[path];
  if (isRange(path)) return support.recognition.ranges[path] !== null;
  return support.recognition.options[path].length > 0;
}

const isFlag = (path: RecognitionPath): path is RecognitionFlag => (RECOGNITION_FLAGS as readonly string[]).includes(path);
const isRange = (path: RecognitionPath): path is RecognitionRange => (RECOGNITION_RANGES as readonly string[]).includes(path);

/** Поддерживаемый параметр без значения (терминал отдал не наше) — выбрать, а не оставить пустым. */
export function missingParameters(values: DeviceFormValues, reading: DeviceSettingsReading): Record<string, string> {
  const errors: Record<string, string> = {};
  const available = availability(reading);
  for (const path of Object.keys(available) as ParameterPath[]) {
    if (available[path] && valueAt(values, path) === null) errors[path] = formatErrorMessage('device.settingRequired');
  }
  return errors;
}

/** Тело сохранения; \`passagePhotos\` у терминала без кадров — «не снимать»: записывать некуда. */
export function settingsDto(values: DeviceFormValues): SaveDeviceSettingsDto {
  return {
    showName: values.showName,
    verifyMode: values.verifyMode,
    language: values.language,
    faceDistance: values.faceDistance,
    door: { ...values.door },
    face: { ...values.face },
    eco: { ...values.eco },
    mask: { ...values.mask },
    passagePhotos: values.passagePhotos ?? false,
  };
}

/** Изменились ли параметры против прочитанного с терминала. */
export function parametersChanged(values: DeviceFormValues, reading: DeviceSettingsReading): boolean {
  const read = reading.values;
  return (
    values.showName !== read.showName ||
    values.verifyMode !== read.verifyMode ||
    values.language !== read.language ||
    values.faceDistance !== read.faceDistance ||
    values.passagePhotos !== read.passagePhotos ||
    values.door.openDuration !== read.door.openDuration ||
    values.door.alarmTimeout !== read.door.alarmTimeout ||
    values.door.doorSensor !== read.door.doorSensor ||
    values.door.exitButton !== read.door.exitButton ||
    values.door.lock !== read.door.lock ||
    RECOGNITION_PATHS.some((path) => recognitionValue(values, path) !== recognitionValue(read, path))
  );
}

/** Дверь и терминал — правая колонка формы. */
export function DeviceTerminalParameterFields({
  form,
  reading,
  readOnly,
}: {
  form: DeviceFormApi;
  reading: DeviceSettingsReading;
  /** Непринятое устройство: терминал ещё не наш, параметры не меняются (ADR-0022, п. 6). */
  readOnly: boolean;
}) {
  const support: DeviceSettingsSupport | null = reading.support;
  const available = availability(reading);
  const values = form.getValues();
  const door = support?.door;

  const field = (path: ParameterPath, label: string, input: (disabled: boolean) => ReactNode, hint?: string) => {
    const disabled = readOnly || !available[path];
    return (
      <Stack gap={4}>
        <Text size="sm" fw={500}>
          {label}
        </Text>
        {input(disabled)}
        {(!available[path] || hint) && (
          <Text size="xs" c="dimmed">
            {available[path] ? hint : T.settingsNotSupported}
          </Text>
        )}
      </Stack>
    );
  };

  return (
    <>
      <FormSection icon={<IconDoor size={15} />} title={T.settingsDoorSection}>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md" verticalSpacing="md">
          {field(
            'door.openDuration',
            T.settingsOpenDuration,
            (disabled) => <SecondsInput form={form} path="door.openDuration" range={door?.openDuration ?? null} disabled={disabled} />,
            rangeHint(door?.openDuration),
          )}
          {field(
            'door.alarmTimeout',
            T.settingsAlarmTimeout,
            (disabled) => <SecondsInput form={form} path="door.alarmTimeout" range={door?.alarmTimeout ?? null} disabled={disabled} />,
            rangeHint(door?.alarmTimeout),
          )}
          {field('door.doorSensor', T.settingsDoorSensor, (disabled) => (
            <OptionSelect
              form={form}
              path="door.doorSensor"
              options={withCurrent(door?.doorSensor ?? [], values.door.doorSensor)}
              label={(type: DoorContactType) => T.contactTypes[type]}
              disabled={disabled}
            />
          ))}
          {field('door.exitButton', T.settingsExitButton, (disabled) => (
            <OptionSelect
              form={form}
              path="door.exitButton"
              options={withCurrent(door?.exitButton ?? [], values.door.exitButton)}
              label={(type: DoorContactType) => T.contactTypes[type]}
              disabled={disabled}
            />
          ))}
          {field('door.lock', T.settingsLock, (disabled) => (
            <OptionSelect
              form={form}
              path="door.lock"
              options={withCurrent(door?.lock ?? [], values.door.lock)}
              label={(type: DoorContactType) => T.contactTypes[type]}
              disabled={disabled}
            />
          ))}
        </SimpleGrid>
      </FormSection>

      <FormSection icon={<IconDeviceTablet size={15} />} title={T.settingsTerminalSection}>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md" verticalSpacing="md">
          {field('verifyMode', T.settingsVerifyMode, (disabled) => (
            <OptionSelect
              form={form}
              path="verifyMode"
              options={withCurrent(support?.verifyModes ?? [], values.verifyMode)}
              label={(mode: DeviceVerifyMode) => T.verifyModes[mode]}
              disabled={disabled}
            />
          ))}
          {field('language', T.settingsLanguage, (disabled) => (
            <OptionSelect
              form={form}
              path="language"
              options={withCurrent(support?.languages ?? [], values.language)}
              label={(language: DeviceLanguage) => T.languages[language]}
              disabled={disabled}
            />
          ))}
          {field('showName', T.settingsShowName, (disabled) => (
            <YesNo form={form} path="showName" labels={T.settingsShowNameValues} disabled={disabled} />
          ))}
          {field(
            'passagePhotos',
            T.settingsPassagePhotos,
            (disabled) => <YesNo form={form} path="passagePhotos" labels={T.settingsPassagePhotosValues} disabled={disabled} />,
            T.settingsPassagePhotosHint,
          )}
        </SimpleGrid>
      </FormSection>

      <FormSection icon={<IconFaceId size={15} />} title={T.settingsRecognitionSection}>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md" verticalSpacing="md">
          {field(
            'faceDistance',
            T.settingsFaceDistance,
            (disabled) => (
              <OptionSelect
                form={form}
                path="faceDistance"
                options={withCurrent(support?.faceDistances ?? [], values.faceDistance)}
                label={(distance: DeviceFaceDistance) => T.faceDistances[distance]}
                disabled={disabled}
              />
            ),
            T.settingsFaceDistanceHint,
          )}
          {field(
            'face.antiSpoofing',
            T.settingsAntiSpoofing,
            (disabled) => <YesNo form={form} path="face.antiSpoofing" labels={T.settingsSwitchValues} disabled={disabled} />,
            T.settingsAntiSpoofingHint,
          )}
          {field('face.antiSpoofingLevel', T.settingsAntiSpoofingLevel, (disabled) => (
            <OptionSelect
              form={form}
              path="face.antiSpoofingLevel"
              options={withCurrent(support?.recognition.options['face.antiSpoofingLevel'] ?? [], values.face.antiSpoofingLevel)}
              label={(level: DeviceAntiSpoofingLevel) => T.antiSpoofingLevels[level]}
              // Уровень без защиты ничего не значит.
              disabled={disabled || values.face.antiSpoofing === false}
            />
          ))}
          {field('mask.enabled', T.settingsMask, (disabled) => (
            <YesNo form={form} path="mask.enabled" labels={T.settingsSwitchValues} disabled={disabled} />
          ))}
          {field('mask.noMaskStrategy', T.settingsNoMaskStrategy, (disabled) => (
            <OptionSelect
              form={form}
              path="mask.noMaskStrategy"
              options={withCurrent(support?.recognition.options['mask.noMaskStrategy'] ?? [], values.mask.noMaskStrategy)}
              label={(strategy: DeviceNoMaskStrategy) => T.noMaskStrategies[strategy]}
              disabled={disabled || values.mask.enabled === false}
            />
          ))}
          {field(
            'eco.enabled',
            T.settingsEco,
            (disabled) => <YesNo form={form} path="eco.enabled" labels={T.settingsSwitchValues} disabled={disabled} />,
            T.settingsEcoHint,
          )}
        </SimpleGrid>
        <AdvancedRecognition form={form} support={support} field={field} />
      </FormSection>
    </>
  );
}

type FieldRenderer = (path: ParameterPath, label: string, input: (disabled: boolean) => ReactNode, hint?: string) => ReactNode;

/** Число распознавания: путь, подпись, единица. */
type AdvancedField = { path: RecognitionRange; label: string; suffix?: string; hint?: string };

const ADVANCED_GROUPS: ReadonlyArray<{ title: string; fields: AdvancedField[] }> = [
  {
    title: T.settingsAdvancedFace,
    fields: [
      { path: 'face.matchThreshold1', label: T.settingsMatchThreshold1, hint: T.settingsMatchHint },
      { path: 'face.matchThresholdN', label: T.settingsMatchThresholdN },
      { path: 'face.pitch', label: T.settingsPitch, suffix: T.settingsDegreesSuffix },
      { path: 'face.yaw', label: T.settingsYaw, suffix: T.settingsDegreesSuffix },
      { path: 'face.qualityScore', label: T.settingsQualityScore },
      { path: 'face.qualityThreshold1', label: T.settingsQualityThreshold1 },
      { path: 'face.recognitionTimeout', label: T.settingsRecognitionTimeout, suffix: T.settingsSecondsSuffix },
    ],
  },
  {
    title: T.settingsAdvancedEco,
    fields: [
      { path: 'eco.changeThreshold', label: T.settingsEcoChangeThreshold },
      { path: 'eco.matchThreshold1', label: T.settingsMatchThreshold1 },
      { path: 'eco.matchThresholdN', label: T.settingsMatchThresholdN },
      { path: 'eco.maskMatchThreshold1', label: T.settingsMaskMatchThreshold1 },
      { path: 'eco.maskMatchThresholdN', label: T.settingsMaskMatchThresholdN },
    ],
  },
  {
    title: T.settingsAdvancedMask,
    fields: [
      { path: 'mask.matchThreshold1', label: T.settingsMaskMatchThreshold1 },
      { path: 'mask.matchThresholdN', label: T.settingsMaskMatchThresholdN },
    ],
  },
];

/**
 * Пороги и углы — свёрнуты. Раскрываются сами, если сервер вернул ошибку
 * в одном из них: иначе подсвеченное поле осталось бы невидимым.
 */
function AdvancedRecognition({
  form,
  support,
  field,
}: {
  form: DeviceFormApi;
  support: DeviceSettingsSupport | null;
  field: FieldRenderer;
}) {
  const [opened, setOpened] = useState(false);
  const hasError = ADVANCED_GROUPS.some((group) => group.fields.some(({ path }) => form.errors[path] !== undefined));
  const shown = opened || hasError;
  return (
    <Stack gap="sm">
      <Group>
        <Button
          variant="subtle"
          size="compact-sm"
          rightSection={shown ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
          onClick={() => setOpened(!shown)}
        >
          {T.settingsAdvanced}
        </Button>
      </Group>
      <Collapse expanded={shown}>
        <Stack gap="md">
          <Text size="xs" c="dimmed">
            {T.settingsAdvancedWarning}
          </Text>
          {ADVANCED_GROUPS.map((group) => (
            <Stack key={group.title} gap="xs">
              <Text size="xs" fw={600} c="dimmed" tt="uppercase">
                {group.title}
              </Text>
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md" verticalSpacing="md">
                {group.fields.map(({ path, label, suffix, hint }) => {
                  const range = support?.recognition.ranges[path] ?? null;
                  return (
                    <Stack key={path} gap={0}>
                      {field(
                        path,
                        label,
                        (disabled) => <NumberField form={form} path={path} range={range} suffix={suffix} disabled={disabled} />,
                        [range ? T.settingsRangeOf(range.min, range.max) : undefined, hint].filter(Boolean).join('. ') || undefined,
                      )}
                    </Stack>
                  );
                })}
              </SimpleGrid>
            </Stack>
          ))}
        </Stack>
      </Collapse>
    </Stack>
  );
}

function valueAt(values: DeviceFormValues, path: ParameterPath): unknown {
  if ((RECOGNITION_PATHS as readonly string[]).includes(path)) return recognitionValue(values, path as RecognitionPath);
  return path.startsWith('door.')
    ? values.door[path.slice('door.'.length) as keyof DeviceFormValues['door']]
    : values[path as Exclude<ParameterPath, `door.${string}` | RecognitionPath>];
}

function rangeHint(range: SettingRange | null | undefined): string | undefined {
  return range ? T.settingsRange(range.min, range.max) : undefined;
}

/** Значение терминала, которого нет в объявленных вариантах, остаётся в списке — иначе Select показал бы пустоту. */
function withCurrent<V extends string>(offered: readonly V[], current: V | null): V[] {
  return current === null || offered.includes(current) ? [...offered] : [...offered, current];
}

/** Раздел формы: иконка и заголовок; соседние разделы разделены линией (rx-form-section, как у сотрудника). */
export function FormSection({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <Stack gap="sm" className="rx-form-section">
      <Group gap={8} wrap="nowrap">
        <ThemeIcon variant="light" color="brand" size={26} radius="md">
          {icon}
        </ThemeIcon>
        <Text fw={600} size="sm">
          {title}
        </Text>
      </Group>
      {children}
    </Stack>
  );
}

function SecondsInput({
  form,
  path,
  range,
  disabled,
}: {
  form: DeviceFormApi;
  path: 'door.openDuration' | 'door.alarmTimeout';
  range: SettingRange | null;
  disabled: boolean;
}) {
  const props = form.getInputProps(path);
  return (
    <NumberInput
      min={range?.min}
      max={range?.max}
      allowDecimal={false}
      allowNegative={false}
      suffix={T.settingsSecondsSuffix}
      disabled={disabled}
      value={props.value ?? ''}
      onChange={(value) => form.setFieldValue(path, typeof value === 'number' ? value : null)}
      error={props.error}
    />
  );
}

/** Число распознавания в пределах терминала (порог, угол, секунды). */
function NumberField({
  form,
  path,
  range,
  suffix,
  disabled,
}: {
  form: DeviceFormApi;
  path: RecognitionRange;
  range: SettingRange | null;
  suffix: string | undefined;
  disabled: boolean;
}) {
  const props = form.getInputProps(path);
  return (
    <NumberInput
      min={range?.min}
      max={range?.max}
      allowDecimal={false}
      allowNegative={false}
      suffix={suffix}
      disabled={disabled}
      value={props.value ?? ''}
      onChange={(value) => form.setFieldValue(path, (typeof value === 'number' ? value : null) as never)}
      error={props.error}
    />
  );
}

function OptionSelect<V extends string>({
  form,
  path,
  options,
  label,
  disabled,
}: {
  form: DeviceFormApi;
  path: 'door.doorSensor' | 'door.exitButton' | 'door.lock' | 'verifyMode' | 'language' | 'faceDistance' | RecognitionOption;
  options: V[];
  label: (value: V) => string;
  disabled: boolean;
}) {
  const props = form.getInputProps(path);
  return (
    <Select
      placeholder={T.settingsChooseValue}
      data={options.map((value) => ({ value, label: label(value) }))}
      allowDeselect={false}
      disabled={disabled}
      value={(props.value as string | null) ?? null}
      onChange={(value) => form.setFieldValue(path, value as never)}
      error={props.error}
    />
  );
}

function YesNo({
  form,
  path,
  labels,
  disabled,
}: {
  form: DeviceFormApi;
  path: 'showName' | 'passagePhotos' | RecognitionFlag;
  labels: { on: string; off: string };
  disabled: boolean;
}) {
  const props = form.getInputProps(path);
  const value = props.value as boolean | null;
  return (
    <Stack gap={4}>
      <SegmentedControl
        data={[
          { value: 'on', label: labels.on },
          { value: 'off', label: labels.off },
        ]}
        disabled={disabled}
        // Значения нет (терминал не отдал) — ни один сегмент не подсвечен.
        value={value === null ? '' : value ? 'on' : 'off'}
        onChange={(next) => form.setFieldValue(path, (next === 'on') as never)}
      />
      {props.error && (
        <Text size="xs" c="red">
          {props.error}
        </Text>
      )}
    </Stack>
  );
}
