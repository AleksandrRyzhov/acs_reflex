import {
  Alert,
  Button,
  Center,
  Group,
  Loader,
  Modal,
  NumberInput,
  Paper,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  Title,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import {
  UI_MESSAGES,
  type DeviceDirection,
  type DeviceItem,
  type DeviceLanguage,
  type DeviceSettingsView,
  type DeviceVerifyMode,
  type DoorContactType,
  type SaveDeviceSettingsDto,
  type SettingRange,
} from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { devicesApi } from '../../api/devices';
import { applyServerFieldErrors } from '../../lib/forms';
import { formatDateTime } from '../../lib/format';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { GatedButton } from '../common/GatedButton';
import { DeviceFields } from './DeviceFields';

const T = UI_MESSAGES.devices;

/**
 * Параметры устройства (шаг 122): дверь и терминал (шаг 121), кадры проходов
 * (шаг 102) и направление (шаг 92).
 *
 * У каждого параметра терминала — переключатель «задавать из системы / как на
 * устройстве» (`null` в API): выключенный не трогает терминал. Варианты и
 * пределы — из `support` (capabilities последнего подключения); не
 * подключавшемуся устройству задать ничего нельзя — сервер такое отвергнет.
 *
 * Направление — не параметр терминала, а отметка проходов в журнале: хранится
 * в строке устройства и сохраняется запросом подключения (шаг 92) с прежними
 * адресом и логином — без проверки связи, которой форма подключения
 * сопровождает каждое сохранение: смена направления не повод входить в терминал.
 */
export function DeviceSettingsPanel({ device }: { device: DeviceItem }) {
  const [editing, setEditing] = useState(false);
  const settings = useQuery({
    queryKey: queryKeys.devices.settings(device.id),
    queryFn: () => devicesApi.settings(device.id),
  });

  return (
    <Paper withBorder p="md">
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start">
          <Title order={4}>{T.settingsTitle}</Title>
          <GatedButton
            permission="devices.manage"
            variant="default"
            disabled={!settings.isSuccess}
            onClick={() => setEditing(true)}
          >
            {T.settingsEdit}
          </GatedButton>
        </Group>

        {settings.isPending && (
          <Center py="md">
            <Loader size="sm" />
          </Center>
        )}

        {settings.isError && (
          <Alert color="red" title={settings.error.message}>
            <Button variant="light" onClick={() => settings.refetch()}>
              {UI_MESSAGES.common.retry}
            </Button>
          </Alert>
        )}

        {settings.isSuccess && <SettingsSummary device={device} view={settings.data} />}
      </Stack>

      <Modal opened={editing} onClose={() => setEditing(false)} title={T.settingsFormTitle(device.name)} size="lg">
        {editing && settings.isSuccess && (
          <DeviceSettingsForm device={device} view={settings.data} onSaved={() => setEditing(false)} />
        )}
      </Modal>
    </Paper>
  );
}

function SettingsSummary({ device, view }: { device: DeviceItem; view: DeviceSettingsView }) {
  const { settings, terminal } = view;
  const anyManaged =
    settings.showName !== null ||
    settings.verifyMode !== null ||
    settings.language !== null ||
    Object.values(settings.door).some((value) => value !== null) ||
    device.passagePhotos !== null;

  return (
    <>
      <SimpleGrid cols={{ base: 1, md: 3 }}>
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {T.settingsDoorSection}
          </Text>
          <DeviceFields
            rows={[
              [T.settingsOpenDuration, managed(settings.door.openDuration, T.settingsSeconds)],
              [T.settingsAlarmTimeout, managed(settings.door.alarmTimeout, T.settingsSeconds)],
              [T.settingsDoorSensor, managed(settings.door.doorSensor, (type) => T.contactTypes[type])],
              [T.settingsExitButton, managed(settings.door.exitButton, (type) => T.contactTypes[type])],
            ]}
          />
        </Stack>

        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {T.settingsTerminalSection}
          </Text>
          <DeviceFields
            rows={[
              [T.settingsVerifyMode, managed(settings.verifyMode, (mode) => T.verifyModes[mode])],
              [T.settingsLanguage, managed(settings.language, (language) => T.languages[language])],
              [T.settingsShowName, managed(settings.showName, (on) => T.settingsShowNameValues[on ? 'on' : 'off'])],
              [
                T.settingsPassagePhotos,
                managed(device.passagePhotos, (on) => T.settingsPassagePhotosValues[on ? 'on' : 'off']),
              ],
            ]}
          />
        </Stack>

        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {T.settingsSystemSection}
          </Text>
          <DeviceFields rows={[[T.direction, directionLabel(device.direction)]]} />
          <Text size="sm" fw={500}>
            {T.settingsTerminalStatus}
          </Text>
          <DeviceFields
            rows={[
              [T.settingsCheckedAt, terminal.checkedAt === null ? T.notTracked : formatDateTime(terminal.checkedAt)],
              [T.settingsWrittenAt, terminal.writtenAt === null ? T.notTracked : formatDateTime(terminal.writtenAt)],
            ]}
          />
        </Stack>
      </SimpleGrid>

      {/* Почему терминал не приведён — готовым текстом с сервера. */}
      {terminal.error && <Alert color="orange">{terminal.error.message}</Alert>}

      {/* Непринятый терминал ещё не наш: настройки на него не пишутся (ADR-0022, п. 6). */}
      {anyManaged && device.adoptionState !== 'adopted' && (
        <Text size="sm" c="dimmed">
          {T.settingsNotAdopted}
        </Text>
      )}
    </>
  );
}

/** `null` — не управляем: на терминале остаётся своё. */
function managed<V>(value: V | null, label: (value: V) => string): string {
  return value === null ? T.settingsAsOnDevice : label(value);
}

function directionLabel(direction: DeviceDirection | null): string {
  return direction === 'in' ? T.directionIn : direction === 'out' ? T.directionOut : T.directionNone;
}

/** Параметры с переключателем «задавать из системы» — пути полей формы и `fieldErrors` сервера. */
type ManagedKey =
  | 'door.openDuration'
  | 'door.alarmTimeout'
  | 'door.doorSensor'
  | 'door.exitButton'
  | 'verifyMode'
  | 'language'
  | 'showName'
  | 'passagePhotos';

interface FormValues extends SaveDeviceSettingsDto {
  passagePhotos: boolean | null;
  direction: DeviceDirection | null;
}

// Select Mantine не держит null значением — «не задано» кодируется отдельной строкой.
const NO_DIRECTION = 'none';

function DeviceSettingsForm({
  device,
  view,
  onSaved,
}: {
  device: DeviceItem;
  view: DeviceSettingsView;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const { settings, support } = view;

  const initial: FormValues = { ...settings, passagePhotos: device.passagePhotos, direction: device.direction };
  const form = useForm<FormValues>({ initialValues: initial });

  // Включённый переключатель с ещё не выбранным значением — не «не управляем»,
  // а незаполненное поле: отдельно от значения, иначе включение сразу
  // подставляло бы что-то за оператора (время замка — не то, что угадывают).
  const [managedKeys, setManagedKeys] = useState<Record<ManagedKey, boolean>>(() => ({
    'door.openDuration': settings.door.openDuration !== null,
    'door.alarmTimeout': settings.door.alarmTimeout !== null,
    'door.doorSensor': settings.door.doorSensor !== null,
    'door.exitButton': settings.door.exitButton !== null,
    verifyMode: settings.verifyMode !== null,
    language: settings.language !== null,
    showName: settings.showName !== null,
    passagePhotos: device.passagePhotos !== null,
  }));

  const setManaged = (key: ManagedKey, on: boolean) => {
    setManagedKeys((current) => ({ ...current, [key]: on }));
    form.clearFieldError(key);
    if (!on) form.setFieldValue(key, null);
    // Да / нет — выбор из двух, и прежнее «как на устройстве» ничего не подсказывает: «да» по умолчанию не ставим.
  };

  const submit = useMutation({
    mutationFn: async (values: FormValues) => {
      const { passagePhotos, direction, ...dto } = values;
      // Три владельца — три запроса, каждый только если его часть изменилась:
      // повтор без изменений сервер и так не пишет, но лишний запрос не нужен.
      if (JSON.stringify(dto) !== JSON.stringify(settings)) await devicesApi.saveSettings(device.id, dto);
      if (passagePhotos !== device.passagePhotos) {
        await devicesApi.setPassagePhotos(device.id, { enabled: passagePhotos });
      }
      if (direction !== device.direction && device.host !== null && device.login !== null) {
        await devicesApi.updateConnection(device.id, {
          host: device.host,
          port: device.port,
          scheme: device.scheme,
          login: device.login,
          // Пустой — «оставить прежний» (шаг 92).
          password: '',
          direction,
        });
      }
    },
    onSuccess: () => {
      notify.success(T.settingsSaved);
      onSaved();
    },
    onError: (error) => {
      // Пределы и варианты терминала — у полей, остальное — нотификацией.
      if (!applyServerFieldErrors(form, error)) notify.error(error);
    },
    // Часть запросов могла пройти и до ошибки — перечитать в любом случае.
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.devices.all }),
  });

  const onSubmit = (values: FormValues) => {
    // Включён, но не выбран — ошибка поля, а не молчаливое «не управляем».
    const missing: Record<string, string> = {};
    for (const key of Object.keys(managedKeys) as ManagedKey[]) {
      if (managedKeys[key] && valueAt(values, key) === null) {
        missing[key] = key === 'door.openDuration' || key === 'door.alarmTimeout' ? T.settingsEnterValue : T.settingsChooseValue;
      }
    }
    if (Object.keys(missing).length > 0) {
      form.setErrors(missing);
      return;
    }
    submit.mutate(values);
  };

  /**
   * `available` — терминал объявил настройку; `stale` — сохранённого значения
   * среди объявленных больше нет (новая прошивка); `hint` — пределы, под
   * включённым полем; `note` — пояснение, всегда.
   */
  const field = (
    key: ManagedKey,
    label: string,
    input: ReactNode,
    { available, stale = false, hint, note }: { available: boolean; stale?: boolean; hint?: string; note?: string },
  ) => {
    const on = managedKeys[key];
    // Не подключавшееся устройство: что умеет терминал, неизвестно — это сказано над формой, а не у каждого поля.
    const warning =
      support === null
        ? undefined
        : !available
          ? on
            ? T.settingsNoLongerSupported
            : T.settingsNotSupported
          : stale
            ? T.settingsNoLongerSupported
            : undefined;
    return (
      <ManagedField
        label={label}
        managed={on}
        // Выключить можно всегда; включить — только то, что терминал объявил.
        canManage={available || on}
        onManagedChange={(next) => setManaged(key, next)}
        description={warning ?? (on ? hint : undefined) ?? note}
      >
        {input}
      </ManagedField>
    );
  };

  const values = form.getValues();
  const door = support?.door;

  return (
    <form onSubmit={form.onSubmit(onSubmit)}>
      <Stack gap="lg">
        {support === null && <Alert color="yellow">{T.settingsNeverConnected}</Alert>}
        <Text size="sm" c="dimmed">
          {T.settingsManagedHint}
        </Text>

        <Section title={T.settingsDoorSection}>
          {field(
            'door.openDuration',
            T.settingsOpenDuration,
            <SecondsInput form={form} path="door.openDuration" range={door?.openDuration ?? null} />,
            { available: door?.openDuration != null, hint: rangeHint(door?.openDuration) },
          )}
          {field(
            'door.alarmTimeout',
            T.settingsAlarmTimeout,
            <SecondsInput form={form} path="door.alarmTimeout" range={door?.alarmTimeout ?? null} />,
            { available: door?.alarmTimeout != null, hint: rangeHint(door?.alarmTimeout) },
          )}
          {field(
            'door.doorSensor',
            T.settingsDoorSensor,
            <OptionSelect
              form={form}
              path="door.doorSensor"
              options={withCurrent(door?.doorSensor ?? [], values.door.doorSensor)}
              label={(type: DoorContactType) => T.contactTypes[type]}
            />,
            { available: (door?.doorSensor.length ?? 0) > 0, stale: isStale(door?.doorSensor, values.door.doorSensor) },
          )}
          {field(
            'door.exitButton',
            T.settingsExitButton,
            <OptionSelect
              form={form}
              path="door.exitButton"
              options={withCurrent(door?.exitButton ?? [], values.door.exitButton)}
              label={(type: DoorContactType) => T.contactTypes[type]}
            />,
            { available: (door?.exitButton.length ?? 0) > 0, stale: isStale(door?.exitButton, values.door.exitButton) },
          )}
        </Section>

        <Section title={T.settingsTerminalSection}>
          {field(
            'verifyMode',
            T.settingsVerifyMode,
            <OptionSelect
              form={form}
              path="verifyMode"
              options={withCurrent(support?.verifyModes ?? [], values.verifyMode)}
              label={(mode: DeviceVerifyMode) => T.verifyModes[mode]}
            />,
            { available: (support?.verifyModes.length ?? 0) > 0, stale: isStale(support?.verifyModes, values.verifyMode) },
          )}
          {field(
            'language',
            T.settingsLanguage,
            <OptionSelect
              form={form}
              path="language"
              options={withCurrent(support?.languages ?? [], values.language)}
              label={(language: DeviceLanguage) => T.languages[language]}
            />,
            { available: (support?.languages.length ?? 0) > 0, stale: isStale(support?.languages, values.language) },
          )}
          {field(
            'showName',
            T.settingsShowName,
            <YesNo form={form} path="showName" labels={T.settingsShowNameValues} />,
            { available: support?.showName === true },
          )}
          {/* Кадры не сверяются с capabilities ни здесь, ни на сервере (ADR-0017): поля нет — статус «не поддерживается». */}
          {field(
            'passagePhotos',
            T.settingsPassagePhotos,
            <YesNo form={form} path="passagePhotos" labels={T.settingsPassagePhotosValues} />,
            { available: true, note: T.settingsPassagePhotosHint },
          )}
        </Section>

        <Section title={T.settingsSystemSection}>
          <Select
            label={T.direction}
            description={device.configured ? T.settingsDirectionHint : T.settingsDirectionNeedsConnection}
            inputWrapperOrder={['label', 'input', 'description']}
            // Сохраняется запросом подключения — без адреса и пароля его не отправить.
            disabled={!device.configured}
            data={[
              { value: NO_DIRECTION, label: T.directionNone },
              { value: 'in', label: T.directionIn },
              { value: 'out', label: T.directionOut },
            ]}
            allowDeselect={false}
            value={values.direction ?? NO_DIRECTION}
            onChange={(value) =>
              form.setFieldValue('direction', value === NO_DIRECTION || value === null ? null : (value as DeviceDirection))
            }
          />
        </Section>

        <Group justify="flex-end">
          <Button type="submit" loading={submit.isPending}>
            {UI_MESSAGES.common.save}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

type SettingsForm = ReturnType<typeof useForm<FormValues>>;

function valueAt(values: FormValues, key: ManagedKey): unknown {
  return key.startsWith('door.') ? values.door[key.slice('door.'.length) as keyof FormValues['door']] : values[key as Exclude<ManagedKey, `door.${string}`>];
}

function rangeHint(range: SettingRange | null | undefined): string | undefined {
  return range ? T.settingsRange(range.min, range.max) : undefined;
}

function isStale<V extends string>(offered: readonly V[] | undefined, current: V | null): boolean {
  return current !== null && offered !== undefined && offered.length > 0 && !offered.includes(current);
}

/** Сохранённое значение, которого терминал больше не объявляет, остаётся в списке — иначе Select показал бы пустоту. */
function withCurrent<V extends string>(offered: readonly V[], current: V | null): V[] {
  return current === null || offered.includes(current) ? [...offered] : [...offered, current];
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Stack gap="sm">
      <Text fw={600} size="sm">
        {title}
      </Text>
      {children}
    </Stack>
  );
}

/**
 * Переключатель «задавать из системы» и поле под ним. Выключен — вместо поля
 * «как на устройстве»: значение не задано, и терминал оставляют в покое.
 */
function ManagedField({
  label,
  managed,
  canManage,
  onManagedChange,
  description,
  children,
}: {
  label: string;
  managed: boolean;
  canManage: boolean;
  onManagedChange: (on: boolean) => void;
  description?: string;
  children: ReactNode;
}) {
  return (
    <Stack gap={6}>
      <Group justify="space-between" wrap="nowrap" gap="sm">
        <Text size="sm" fw={500}>
          {label}
        </Text>
        <Switch
          label={T.settingsManage}
          labelPosition="left"
          size="sm"
          checked={managed}
          disabled={!canManage}
          onChange={(event) => onManagedChange(event.currentTarget.checked)}
        />
      </Group>
      {managed ? (
        children
      ) : (
        <Text size="sm" c="dimmed">
          {T.settingsAsOnDevice}
        </Text>
      )}
      {description && (
        <Text size="xs" c="dimmed">
          {description}
        </Text>
      )}
    </Stack>
  );
}

function SecondsInput({
  form,
  path,
  range,
}: {
  form: SettingsForm;
  path: 'door.openDuration' | 'door.alarmTimeout';
  range: SettingRange | null;
}) {
  const props = form.getInputProps(path);
  return (
    <NumberInput
      min={range?.min}
      max={range?.max}
      allowDecimal={false}
      allowNegative={false}
      suffix={T.settingsSecondsSuffix}
      value={props.value ?? ''}
      onChange={(value) => form.setFieldValue(path, typeof value === 'number' ? value : null)}
      error={props.error}
    />
  );
}

function OptionSelect<V extends string>({
  form,
  path,
  options,
  label,
}: {
  form: SettingsForm;
  path: 'door.doorSensor' | 'door.exitButton' | 'verifyMode' | 'language';
  options: V[];
  label: (value: V) => string;
}) {
  const props = form.getInputProps(path);
  return (
    <Select
      placeholder={T.settingsChooseValue}
      data={options.map((value) => ({ value, label: label(value) }))}
      allowDeselect={false}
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
}: {
  form: SettingsForm;
  path: 'showName' | 'passagePhotos';
  labels: { on: string; off: string };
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
        // Ещё не выбрано — ни один сегмент не подсвечен.
        value={value === null ? '' : value ? 'on' : 'off'}
        onChange={(next) => form.setFieldValue(path, next === 'on')}
      />
      {props.error && (
        <Text size="xs" c="red">
          {props.error}
        </Text>
      )}
    </Stack>
  );
}

