import { Alert, Button, Group, Loader, PasswordInput, SimpleGrid, Stack, Text, TextInput, Title } from '@mantine/core';
import { useForm } from '@mantine/form';
import { UI_MESSAGES, findCatalogModel, formatErrorMessage, saveDeviceConnectionSchema, type DeviceItem } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, type Dispatch } from 'react';
import { ApiError } from '../../../api/client';
import { devicesApi } from '../../../api/devices';
import { revealFormErrors } from '../../../lib/forms';
import { notify } from '../../../lib/notify';
import { queryKeys } from '../../../lib/query-keys';
import { Capabilities, IdentityTable } from '../DeviceIdentity';
import { catalogModelLabelOf } from '../DeviceModelSelect';
import { DeviceProbePanel } from '../DeviceProbePanel';
import { useDeviceProbe } from '../useDeviceProbe';
import type { ConnectTarget, ConnectedProbe, WizardAction, WizardState } from './wizard-state';
import { WizardFooter } from './WizardFooter';

const D = UI_MESSAGES.devices;
const T = D.add;

/** Название-заготовка занято (черновик прошлого окна по тому же адресу) — следующий номер; дальше — ошибка как есть. */
const DRAFT_NAME_ATTEMPTS = 5;

type ConnectValues = { login: string; password: string };

/**
 * Шаг «Подключить» (шаг 225): пароль → черновик устройства → подключение →
 * проверка связи (подтверждение сертификата — панелью проверки) → карточка
 * терминала. Проверку мастер сам не повторяет: каждый неверный пароль
 * приближает блокировку адреса сервера на терминале (ADR-0044, п. 16).
 */
export function ConnectStep({
  state,
  dispatch,
  onBack,
  backPending,
  onNext,
}: {
  state: WizardState;
  dispatch: Dispatch<WizardAction>;
  onBack: () => void;
  backPending: boolean;
  onNext: () => void;
}) {
  const queryClient = useQueryClient();
  const formId = useId();
  const target = state.target!;
  const pushDevice = findCatalogModel(target.catalogModel)?.driver === 'zkteco';

  const form = useForm<ConnectValues>({
    initialValues: { login: 'admin', password: '' },
    validate: {
      login: (value) =>
        pushDevice ? null : (saveDeviceConnectionSchema.shape.login.safeParse(value).error?.issues[0]?.message ?? null),
      password: (value) =>
        pushDevice
          ? null
          : value === ''
            ? formatErrorMessage('device.passwordRequired')
            : (saveDeviceConnectionSchema.shape.password.safeParse(value).error?.issues[0]?.message ?? null),
    },
  });

  const probe = useDeviceProbe({
    onConnected: (result) => {
      if (result.outcome !== 'connected') return;
      notify.success(D.probeConnected);
      dispatch({ type: 'connected', result });
    },
  });

  const connectPush = useMutation({
    mutationFn: async () => {
      const device = state.device ?? (await createDraft(target));
      dispatch({ type: 'created', device });
      return device;
    },
    onSuccess: (device) => {
      notify.success(D.probeConnected);
      dispatch({
        type: 'connected',
        result: {
          outcome: 'connected',
          identity: {
            serialNumber: target.serialNumber ?? device.serialNumber,
            macAddress: device.macAddress,
            model: findCatalogModel(target.catalogModel)?.name ?? device.model,
            firmwareVersion: device.firmwareVersion,
          },
          capabilities: {
            maxPersons: null,
            maxCards: null,
            maxFaces: null,
            cards: true,
            faces: true,
            events: true,
            captureFace: false,
            captureCard: false,
            doorControl: true,
          },
          certificate: null,
        },
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.devices.all });
    },
    onError: () => void queryClient.invalidateQueries({ queryKey: queryKeys.devices.all }),
  });

  const connect = useMutation({
    mutationFn: async ({ login, password }: ConnectValues & { trusted: string | null }) => {
      let device = state.device ?? (await createDraft(target));
      dispatch({ type: 'created', device });
      device = await devicesApi.updateConnection(device.id, { host: target.host, port: null, scheme: 'https', login, password });
      dispatch({ type: 'created', device });
      return device;
    },
    // В переменных — пароль терминала: запись кэша мутаций удаляется, как только окно закрыто.
    gcTime: 0,
    onSuccess: (device, { trusted }) => probe.mutate({ deviceId: device.id, trustedFingerprint: trusted ?? undefined }),
    // Ошибка показывается в окне, а не уведомлением; черновик мог создаться до неё.
    onError: () => void queryClient.invalidateQueries({ queryKey: queryKeys.devices.all }),
  });

  const submit = form.onSubmit((values) => {
    // Отпечаток, уже подтверждённый в этом окне, отправляется сразу: пароль
    // уходит только на него. Сертификат сменился — спросить заново.
    const changed = probe.error instanceof ApiError && probe.error.code === 'device.certificateChanged';
    const trusted = changed ? null : (probe.variables?.trustedFingerprint ?? state.trustedFingerprint);
    dispatch({ type: 'trusted', fingerprint: trusted });
    probe.reset();
    connect.mutate({ ...values, trusted });
  }, revealFormErrors);

  const pending = connect.isPending || probe.isPending || connectPush.isPending;
  const certificate = !probe.isPending && probe.data?.outcome === 'certificateUntrusted';

  if (state.connected && state.device) {
    return (
      <>
        <TerminalCard result={state.connected} target={target} device={state.device} />
        <WizardFooter onBack={onBack} backDisabled>
          <Button onClick={onNext}>{T.next}</Button>
        </WizardFooter>
      </>
    );
  }

  if (pushDevice) {
    const pushError = connectPush.error instanceof ApiError ? connectPush.error.message : connectPush.error?.message;
    return (
      <>
        <Stack gap="md">
          <TargetLine target={target} />
          <Text size="sm" c="dimmed">
            {D.pushHint}
          </Text>
          {pushError && <Alert color="red">{pushError}</Alert>}
        </Stack>
        <WizardFooter onBack={onBack} backDisabled={pending} backLoading={backPending}>
          <Button loading={pending} onClick={() => connectPush.mutate()}>
            {T.connect}
          </Button>
        </WizardFooter>
      </>
    );
  }

  if (state.device && (probe.isPending || certificate)) {
    return (
      <>
        <Stack gap="md">
          <TargetLine target={target} />
          <DeviceProbePanel deviceId={state.device.id} probe={probe} />
        </Stack>
        {/* Подтверждение сертификата — кнопка панели: вторая `filled` в футере не нужна. */}
        <WizardFooter onBack={onBack} backDisabled={pending} backLoading={backPending}>
          {probe.isPending && <Button loading>{T.connect}</Button>}
        </WizardFooter>
      </>
    );
  }

  const error = connect.error ?? probe.error;
  const apiError = error instanceof ApiError ? error : null;
  const authFailed = apiError?.code === 'device.authFailed';
  const passwordError = authFailed ? apiError.message : apiError?.fieldErrors?.password;
  const loginError = apiError?.fieldErrors?.login;
  const alert = error && passwordError === undefined && loginError === undefined ? error.message : null;
  // Другая модель по адресу: повтор с тем же черновиком бесполезен, модель черновика не меняется (ADR-0046, п. 5).
  const modelRefused = apiError?.code === 'device.modelMismatch' || apiError?.code === 'device.modelNotSupported';

  return (
    <>
      <form id={formId} onSubmit={submit}>
        <Stack gap="md">
          <TargetLine target={target} />
          {alert && <Alert color="red">{alert}</Alert>}
          <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="md">
            <TextInput label={D.login} autoComplete="off" {...form.getInputProps('login')} error={loginError ?? form.errors.login} />
            <PasswordInput
              label={D.password}
              // Текст отказа сам предупреждает о блокировке — второй раз не повторяем.
              description={authFailed ? undefined : T.passwordLockHint}
              inputWrapperOrder={['label', 'input', 'error', 'description']}
              // Пароль терминала, а не оператора: браузер не должен ни подставлять, ни запоминать его.
              autoComplete="new-password"
              data-autofocus
              {...form.getInputProps('password')}
              error={passwordError ?? form.errors.password}
            />
          </SimpleGrid>
        </Stack>
      </form>
      <WizardFooter onBack={onBack} backDisabled={pending} backLoading={backPending}>
        <Button type="submit" form={formId} loading={pending} disabled={modelRefused}>
          {T.connect}
        </Button>
      </WizardFooter>
    </>
  );
}

/** Черновик с моделью из справочника и названием-заготовкой; занятое название — следующий номер. */
async function createDraft(target: ConnectTarget): Promise<DeviceItem> {
  const catalogName = findCatalogModel(target.catalogModel)?.name ?? target.catalogModel;
  const label = target.serialNumber?.trim() || target.host;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await devicesApi.create({
        name: T.draftName(catalogName, label, attempt),
        catalogModel: target.catalogModel,
        passageConfirmation: 'presentation',
        passageKind: 'door',
        ...(target.serialNumber ? { serialNumber: target.serialNumber } : {}),
      });
    } catch (error) {
      if (attempt < DRAFT_NAME_ATTEMPTS && error instanceof ApiError && error.code === 'device.nameTaken') continue;
      throw error;
    }
  }
}

function TargetLine({ target }: { target: ConnectTarget }) {
  return <Text fw={500}>{T.target(catalogModelLabelOf(target.catalogModel) ?? target.catalogModel, target.host)}</Text>;
}

/** Карточка терминала после проверки связи: что за устройство, что умеет и сколько людей на нём сейчас. */
function TerminalCard({ result, target, device }: { result: ConnectedProbe; target: ConnectTarget; device: DeviceItem }) {
  return (
    <Stack gap="lg">
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xl" verticalSpacing="lg">
        <Stack gap="xs">
          <Title order={5}>{D.identityTitle}</Title>
          <IdentityTable identity={result.identity} catalogModel={target.catalogModel} host={target.host} />
        </Stack>
        <Stack gap="xs">
          <Title order={5}>{D.capabilitiesTitle}</Title>
          <Capabilities capabilities={result.capabilities} />
        </Stack>
      </SimpleGrid>
      <PersonsNow deviceId={device.id} />
    </Stack>
  );
}

/**
 * «На терминале сейчас: N человек» — проверка перед принятием (шаг 221).
 * Сервер считает людей, когда держит связь с терминалом, поэтому запрос — по
 * статусу «на связи», сам, один раз (это постраничное чтение с терминала).
 */
function PersonsNow({ deviceId }: { deviceId: string }) {
  const status = useQuery({
    queryKey: queryKeys.devices.status(deviceId),
    queryFn: () => devicesApi.status(deviceId),
  });
  const state = status.data?.state;
  const inspection = useQuery({
    queryKey: queryKeys.deviceAdoptionInspection(deviceId),
    queryFn: () => devicesApi.inspectForAdoption(deviceId),
    enabled: state === 'online',
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });

  if (inspection.isSuccess) return <Text fw={500}>{T.personsNow(inspection.data.persons)}</Text>;
  const failure = inspection.error ?? status.error;
  if (failure) {
    return (
      <Text size="sm" c="dimmed">
        {failure.message}
      </Text>
    );
  }
  // Связь не установилась (пароль, модель, сеть) — причина вместо вечного «считаем».
  // «Не настроено» сразу после удачной проверки — память сервера ещё до следующего такта.
  if (status.data && state !== 'online' && state !== 'connecting' && state !== 'unconfigured') {
    return (
      <Text size="sm" c="dimmed">
        {status.data.error?.message ?? D.states[status.data.state]}
      </Text>
    );
  }
  return (
    <Group gap="sm">
      <Loader size="xs" />
      <Text size="sm" c="dimmed">
        {T.personsCounting}
      </Text>
    </Group>
  );
}
