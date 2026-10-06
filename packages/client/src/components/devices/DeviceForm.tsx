import { Alert, Button, Group, Loader, PasswordInput, Radio, SimpleGrid, Skeleton, Stack, Text, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import {
  UI_MESSAGES,
  formatErrorMessage,
  saveDeviceConnectionSchema,
  saveDeviceSchema,
  PASSAGE_CONFIRMATION_MODES,
  PASSAGE_KINDS,
  type DeviceItem,
  type DeviceSettingsReading,
  type DeviceStatus,
} from '@reflex/shared';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { devicesApi } from '../../api/devices';
import { applyServerFieldErrors, zodFormValidator } from '../../lib/forms';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { IconAlertTriangle, IconKey, IconNetwork, IconNote } from '../icons';
import type { DeviceFormApi, DeviceFormValues } from './device-form-values';
import { DeviceNetworkChangeButton } from './DeviceNetworkChange';
import {
  DeviceTerminalParameterFields,
  FormSection,
  emptyParameterValues,
  missingParameters,
  parametersChanged,
  settingsDto,
} from './DeviceParameterFields';
import { DeviceProbePanel } from './DeviceProbePanel';
import { useDeviceProbe } from './useDeviceProbe';

const T = UI_MESSAGES.devices;

export interface DeviceFormProps {
  /** Отсутствует — форма создания (в окне списка), задано — изменение (на странице устройства). */
  device?: DeviceItem;
  /** Состояние связи: параметры читаются только на связи, «пароль принят» — пока нет отказа. */
  status?: DeviceStatus | null;
  /** После создания и проверки связи — созданное устройство. */
  onCreated?: (device: DeviceItem) => void;
}

/**
 * Устройство целиком — одна форма на создание и изменение. Создание: название
 * и подключение. Изменение — ещё параметры терминала, кадры и направление,
 * прямо на странице устройства, без окна.
 *
 * Параметры показываются ПРОЧИТАННЫМИ С ТЕРМИНАЛА (четыре запроса к нему —
 * поэтому лоадер), а не из базы: что терминал делает на самом деле.
 * Сохранение пишет их на терминал сразу. На сервере это три ресурса
 * (`PUT /devices/:id`, `…/settings`, `…/connection`) — форма вызывает
 * изменившиеся: параметры раньше подключения, пока терминал ещё по старому адресу.
 *
 * Подключение:
 * - порт — стандартный порт протокола, в форме его нет (на терминале он не меняется);
 * - протокол — всегда HTTPS; устройство, подключённое по HTTP раньше, переводится кнопкой;
 * - адрес устройства на связи меняется на самом терминале («Сменить IP-адрес»),
 *   а не полем: поле поменяло бы только то, куда стучится система. Не на связи —
 *   полем: терминал сменил адрес сам (DHCP), систему надо направить к нему;
 * - принятый терминалом пароль не показывается полем — «Сменить пароль».
 *
 * После сохранения нового адреса или пароля связь проверяется сразу (ADR-0012):
 * так оператор узнаёт о неверном пароле при вводе, а по HTTPS здесь же
 * подтверждает сертификат — без этого пароль терминалу не отправляется.
 */
export function DeviceForm({ device, status = null, onCreated }: DeviceFormProps) {
  const queryClient = useQueryClient();
  const isEdit = device !== undefined;
  // Созданное устройство: если подключение не сохранилось (адрес вне разрешённых
  // сетей), повторное сохранение изменяет его, а не создаёт второе.
  const [saved, setSaved] = useState<DeviceItem | undefined>(device);
  const [probing, setProbing] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const current = device ?? saved;
  const online = status?.state === 'online';

  const reading = useQuery({
    queryKey: [...queryKeys.deviceSettingsReading(device?.id ?? ''), online],
    queryFn: () => devicesApi.readSettings(device!.id),
    enabled: isEdit && online,
    // Каждый заход на страницу — свежее чтение: «точно как на терминале», а не из кэша.
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  });
  const adopted = device?.adoptionState === 'adopted';

  const probe = useDeviceProbe({
    onConnected: () => {
      notify.success(T.probeConnected);
      setProbing(false);
      if (!isEdit && saved) onCreated?.(saved);
    },
  });

  const form = useForm<DeviceFormValues>({
    initialValues: {
      name: device?.name ?? '',
      passageConfirmation: device?.passageConfirmation ?? 'presentation',
      passageKind: device?.passageKind ?? 'door',
      host: device?.host ?? '',
      // Порт и протокол — без полей: стандартный порт, HTTPS (см. выше).
      port: device?.port ?? null,
      scheme: device?.scheme ?? 'https',
      login: device?.login ?? 'admin',
      password: '',
      ...emptyParameterValues(),
    },
    validate: (values) => {
      const errors = zodFormValidator(saveDeviceSchema)(values);
      if (!skipsConnection(values)) {
        Object.assign(errors, zodFormValidator(saveDeviceConnectionSchema)(values));
        // Сервер ответил бы тем же, но уже после создания устройства.
        if (values.password === '' && !current?.hasPassword) {
          errors.password ??= formatErrorMessage('device.passwordRequired');
        }
      }
      if (reading.data && adopted) Object.assign(errors, missingParameters(values, reading.data));
      return errors;
    },
  });

  // Прочитанное с терминала — исходные значения параметров: «Отмена» вернёт к ним.
  useEffect(() => {
    if (!reading.data) return;
    const initial = { ...form.getInitialValues(), ...reading.data.values };
    form.setInitialValues(initial);
    form.setValues(reading.data.values);
    // «Изменено» в Mantine считается от своего снимка, а не от initialValues.
    form.resetDirty(initial);
    // form — новый объект на каждый рендер; перечитывать по нему незачем.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reading.data]);

  // Ненастроенное устройство: параметры и название сохраняются и без подключения —
  // пустой адрес и пароль у него «подключение пока не задаю», а не ошибка.
  const skipsConnection = (values: DeviceFormValues) =>
    isEdit && current?.host == null && values.host.trim() === '' && values.password === '';

  const submit = useMutation({
    mutationFn: async (values: DeviceFormValues) => {
      const { name, passageConfirmation, passageKind } = values;
      let result = current;
      if (result === undefined) {
        result = await devicesApi.create({ name, passageConfirmation, passageKind });
        setSaved(result);
      } else if (
        result.name !== name.trim() ||
        result.passageConfirmation !== passageConfirmation ||
        result.passageKind !== passageKind
      ) {
        result = await devicesApi.update(result.id, { name, passageConfirmation, passageKind });
        setSaved(result);
      }

      // Раньше подключения: терминал ещё отвечает по прежнему адресу.
      const parametersSaved = reading.data !== undefined && adopted && parametersChanged(values, reading.data);
      if (parametersSaved) await devicesApi.saveSettings(result.id, settingsDto(values));

      const connection = {
        host: values.host,
        port: values.port,
        scheme: values.scheme,
        login: values.login,
        password: values.password,
      };
      const connectionChanged =
        !skipsConnection(values) &&
        (connection.password !== '' ||
          result.host !== connection.host.trim() ||
          result.port !== connection.port ||
          result.scheme !== connection.scheme ||
          result.login !== connection.login.trim());
      if (connectionChanged) {
        result = await devicesApi.updateConnection(result.id, connection);
        setSaved(result);
      }
      return { device: result, connectionChanged, parametersSaved };
    },
    onSuccess: ({ device: result, connectionChanged, parametersSaved }, values) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.devices.all });
      notify.success(isEdit ? T.updated : T.created);
      // Сохранённое — новая точка отсчёта для «Отмены»; пароль снова пустой и спрятан.
      const savedValues = { ...values, password: '' };
      form.setInitialValues(savedValues);
      form.setValues({ password: '' });
      form.resetDirty(savedValues);
      setChangingPassword(false);
      // Что записалось на терминал — перечитать: показываем терминал, а не форму.
      if (parametersSaved || connectionChanged) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.deviceSettingsReading(result.id) });
      }
      // Выключенное устройство не проверяем: «не связываться» — его смысл.
      if (connectionChanged && result.enabled) {
        setProbing(true);
        probe.reset();
        probe.mutate({ deviceId: result.id });
        return;
      }
      if (!isEdit) onCreated?.(result);
    },
    onError: (error) => {
      // Устройство могло создаться до ошибки подключения.
      queryClient.invalidateQueries({ queryKey: queryKeys.devices.all });
      // Поля (name, host, password, параметры) подсвечиваются, остальное — нотификацией.
      if (!applyServerFieldErrors(form, error)) notify.error(error);
    },
  });

  const cancel = () => {
    form.reset();
    setChangingPassword(false);
  };

  if (probing && current) {
    return (
      <Stack gap="md">
        <DeviceProbePanel deviceId={current.id} probe={probe} />
        {/* Окна нет — вернуться к форме своей кнопкой; на создании закрывает крестик окна. */}
        {isEdit && (
          <Group>
            <Button variant="default" onClick={() => setProbing(false)}>
              {T.backToSettings}
            </Button>
          </Group>
        )}
      </Stack>
    );
  }

  const dirty = form.isDirty();
  const connection = (
    <ConnectionFields
      form={form}
      device={current}
      status={status}
      isEdit={isEdit}
      changingPassword={changingPassword}
      onChangePassword={setChangingPassword}
    />
  );

  if (!isEdit) {
    return (
      <form onSubmit={form.onSubmit((submitted) => submit.mutate(submitted))}>
        <Stack gap="md">
          <TextInput label={T.name} data-autofocus {...form.getInputProps('name')} />
          {connection}
          <Group justify="flex-end" mt="xs">
            <Button type="submit" loading={submit.isPending}>
              {UI_MESSAGES.common.save}
            </Button>
          </Group>
        </Stack>
      </form>
    );
  }

  return (
    <form onSubmit={form.onSubmit((submitted) => submit.mutate(submitted))}>
      <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="xl" verticalSpacing="lg">
        <Stack gap="lg">
          <FormSection icon={<IconNote size={15} />} title={T.settingsMainSection}>
            <TextInput label={T.name} {...form.getInputProps('name')} />
            <PassageFields form={form} />
          </FormSection>
          <FormSection icon={<IconNetwork size={15} />} title={T.columnConnection}>
            {connection}
          </FormSection>
        </Stack>
        <Stack gap="lg">
          <TerminalParameters form={form} reading={reading} online={online} adopted={adopted} />
        </Stack>
      </SimpleGrid>

      {/* Прилипает к низу экрана: сохранить можно, не прокручивая блок. Без изменений — нечего сохранять. */}
      <Group justify="space-between" gap="sm" className="rx-savebar">
        <Text size="sm" c={dirty ? undefined : 'dimmed'} fw={dirty ? 500 : undefined}>
          {dirty ? T.unsavedChanges : T.noChanges}
        </Text>
        <Group gap="sm">
          <Button variant="default" onClick={cancel} disabled={!dirty || submit.isPending}>
            {UI_MESSAGES.common.cancel}
          </Button>
          <Button type="submit" loading={submit.isPending} disabled={!dirty}>
            {UI_MESSAGES.common.save}
          </Button>
        </Group>
      </Group>
    </form>
  );
}

/** Параметры терминала: лоадер, пока читаются; причина, если не прочитались. */
function TerminalParameters({
  form,
  reading,
  online,
  adopted,
}: {
  form: DeviceFormApi;
  reading: UseQueryResult<DeviceSettingsReading>;
  online: boolean;
  adopted: boolean;
}) {
  if (!online) return <Alert color="gray">{T.settingsOffline}</Alert>;
  if (reading.isPending) return <ReadingLoader />;
  if (reading.isError) {
    return (
      <Alert color="red" title={reading.error.message}>
        <Button variant="light" onClick={() => reading.refetch()}>
          {UI_MESSAGES.common.retry}
        </Button>
      </Alert>
    );
  }
  return (
    <>
      {!adopted && <Alert color="gray">{T.settingsNotAdopted}</Alert>}
      <DeviceTerminalParameterFields form={form} reading={reading.data} readOnly={!adopted} />
    </>
  );
}

/** Чтение — четыре запроса к терминалу, секунда-другая: заготовка полей той же сетки, ничего не прыгает. */
function ReadingLoader() {
  return (
    <Stack gap="lg" aria-busy>
      <Group gap="sm">
        <Loader size="sm" />
        <Text size="sm" c="dimmed">
          {T.settingsReading}
        </Text>
      </Group>
      {[0, 1].map((section) => (
        <Stack key={section} gap="sm">
          <Group gap={8}>
            <Skeleton height={26} width={26} radius="md" />
            <Skeleton height={12} width={90} radius="xl" />
          </Group>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md" verticalSpacing="md">
            {[0, 1, 2, 3].map((row) => (
              <Stack key={row} gap={6}>
                <Skeleton height={10} width="45%" radius="xl" />
                <Skeleton height={36} radius="md" />
              </Stack>
            ))}
          </SimpleGrid>
        </Stack>
      ))}
    </Stack>
  );
}

function ConnectionFields({
  form,
  device,
  status,
  isEdit,
  changingPassword,
  onChangePassword,
}: {
  form: DeviceFormApi;
  device: DeviceItem | undefined;
  status: DeviceStatus | null;
  isEdit: boolean;
  changingPassword: boolean;
  onChangePassword: (changing: boolean) => void;
}) {
  const online = status?.state === 'online';
  // Адрес на связи меняется на терминале — кнопкой; поле только показывает его.
  const hostByTerminal =
    isEdit && device !== undefined && device.configured && online && device.adoptionState !== 'replaced';
  // Пароль задан и терминал его не отверг — поля нет, только «Сменить пароль».
  const passwordAccepted = isEdit && device?.hasPassword === true && status?.state !== 'authFailed';
  const showPassword = !passwordAccepted || changingPassword;

  return (
    <>
      {hostByTerminal ? (
        <Stack gap={4}>
          <Group gap="xs" align="flex-end" wrap="nowrap">
            <TextInput label={T.host} readOnly style={{ flex: 1 }} {...form.getInputProps('host')} />
            <DeviceNetworkChangeButton
              device={device}
              online={online}
              running={status?.network != null && status.network.finishedAt === null}
              size="sm"
            />
          </Group>
          <Text size="xs" c="dimmed">
            {T.hostByTerminalHint}
          </Text>
        </Stack>
      ) : (
        <TextInput
          label={T.host}
          placeholder={T.hostPlaceholder}
          description={isEdit && device?.configured ? T.hostManualHint : undefined}
          inputWrapperOrder={['label', 'input', 'description']}
          {...form.getInputProps('host')}
        />
      )}

      {/* Подключённое раньше по HTTP: протокола в форме нет, перевод — одной кнопкой. */}
      {form.values.scheme === 'http' && (
        <Alert color="yellow" variant="light" title={T.httpTitle}>
          <Stack gap="xs" align="flex-start">
            <Text size="sm">{T.schemeHttpHint}</Text>
            <Button size="compact-sm" variant="default" onClick={() => form.setFieldValue('scheme', 'https')}>
              {T.switchToHttps}
            </Button>
          </Stack>
        </Alert>
      )}

      <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="md">
        <TextInput label={T.login} autoComplete="off" {...form.getInputProps('login')} />
        {showPassword ? (
          <Stack gap={4}>
            <PasswordInput
              label={T.password}
              description={status?.state === 'authFailed' ? T.passwordRefusedHint : undefined}
              inputWrapperOrder={['label', 'input', 'description']}
              // Пароль терминала, а не оператора: браузер не должен ни подставлять, ни запоминать его.
              autoComplete="new-password"
              data-autofocus={changingPassword || undefined}
              {...form.getInputProps('password')}
            />
            {passwordAccepted && (
              <Group>
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="gray"
                  onClick={() => {
                    form.setFieldValue('password', '');
                    onChangePassword(false);
                  }}
                >
                  {T.keepPassword}
                </Button>
              </Group>
            )}
          </Stack>
        ) : (
          <Stack gap={4}>
            <Text size="sm" fw={500}>
              {T.password}
            </Text>
            <Button variant="default" leftSection={<IconKey size={16} />} justify="flex-start" onClick={() => onChangePassword(true)}>
              {T.changePassword}
            </Button>
            <Text size="xs" c="dimmed">
              {T.passwordAccepted}
            </Text>
          </Stack>
        )}
      </SimpleGrid>
    </>
  );
}

/**
 * Фиксация прохода и тип прохода (ADR-0024). Настройки сервера, а не терминала:
 * доступны и без связи. Варианты — карточками с описанием: разница между ними
 * не читается из двух слов. «По датчику» без подключённого датчика превратит
 * каждый доступ в «не прошёл» — предупреждение рядом с выбором, а не после.
 * Тип прохода важен только при фиксации по датчику — без неё он скрыт.
 */
function PassageFields({ form }: { form: DeviceFormApi }) {
  const { passageConfirmation, passageKind } = form.getValues();
  return (
    <>
      <OptionCards
        label={T.passageConfirmation}
        value={passageConfirmation}
        options={PASSAGE_CONFIRMATION_MODES}
        title={(mode) => T.passageConfirmationValues[mode]}
        description={(mode) => T.passageConfirmationHints[mode]}
        onChange={(mode) => form.setFieldValue('passageConfirmation', mode)}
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
            onChange={(kind) => form.setFieldValue('passageKind', kind)}
          />
        </>
      )}
    </>
  );
}

/** Выбор из нескольких вариантов, у каждого — название и описание (`rx-option-card`). */
function OptionCards<V extends string>({
  label,
  value,
  options,
  title,
  description,
  onChange,
}: {
  label: string;
  value: V;
  options: readonly V[];
  title: (option: V) => string;
  description: (option: V) => string;
  onChange: (option: V) => void;
}) {
  return (
    <Radio.Group label={label} value={value} onChange={(next) => onChange(next as V)}>
      <SimpleGrid cols={{ base: 1, sm: options.length }} spacing="sm" mt={6}>
        {options.map((option) => (
          <Radio.Card key={option} value={option} className="rx-option-card">
            <Group wrap="nowrap" align="flex-start" gap="sm">
              <Radio.Indicator mt={2} />
              <Stack gap={2}>
                <Text size="sm" fw={600}>
                  {title(option)}
                </Text>
                <Text size="xs" c="dimmed">
                  {description(option)}
                </Text>
              </Stack>
            </Group>
          </Radio.Card>
        ))}
      </SimpleGrid>
    </Radio.Group>
  );
}
