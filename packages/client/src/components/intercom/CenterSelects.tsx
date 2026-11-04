import { Alert, Button, Loader, Select } from '@mantine/core';
import { UI_MESSAGES, type IntercomNumberView, type IntercomSettingsView } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { intercomNumbersApi } from '../../api/intercom-numbers';
import { compareIntercomNumbers } from '../../lib/intercom/number-scope';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';

const T = UI_MESSAGES.intercom.numbers;

/** Значение «никуда» в Select: пустая строка у Mantine снимает выбор. */
const NOWHERE = 'none';
const INHERIT = 'inherit';

function useCenterData() {
  const numbers = useQuery({ queryKey: queryKeys.intercom.numbers, queryFn: intercomNumbersApi.list });
  const settings = useQuery({ queryKey: queryKeys.intercom.settings, queryFn: intercomNumbersApi.settings });
  return { numbers, settings };
}

function numberOptions(numbers: readonly IntercomNumberView[]): Array<{ value: string; label: string }> {
  return [...numbers]
    .sort((a, b) => compareIntercomNumbers(a.number, b.number))
    .map((item) => ({ value: item.id, label: T.numberTitle(item.number, item.name) }));
}

function LoadOrError({
  pending,
  error,
  onRetry,
}: {
  pending: boolean;
  error: Error | null;
  onRetry: () => void;
}) {
  if (pending) return <Loader size="sm" />;
  if (error) {
    return (
      <Alert color="red" title={error.message}>
        <Button variant="light" size="compact-sm" onClick={onRetry}>
          {UI_MESSAGES.common.retry}
        </Button>
      </Alert>
    );
  }
  return null;
}

/** Общая кнопка «Центр» над списком номеров. */
export function CenterSettingsSelect() {
  const queryClient = useQueryClient();
  const { numbers, settings } = useCenterData();
  const save = useMutation({
    mutationFn: (centerNumberId: string | null) => intercomNumbersApi.setSettings({ centerNumberId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.intercom.settings });
      notify.success(T.centerSaved);
    },
  });

  // Ошибку списка показывает страница. Здесь — только настройки, когда список уже есть.
  if (numbers.isPending || numbers.isError || !numbers.data) return null;
  if (settings.isPending || settings.isError) {
    return (
      <LoadOrError
        pending={settings.isPending}
        error={settings.isError ? settings.error : null}
        onRetry={() => void settings.refetch()}
      />
    );
  }
  if (!settings.data) return null;

  const saved = settings.data.centerNumberId ?? NOWHERE;
  const value = save.isPending ? (save.variables ?? NOWHERE) : saved;

  return (
    <Select
      label={T.centerLabel}
      data={[{ value: NOWHERE, label: T.centerNowhere }, ...numberOptions(numbers.data)]}
      value={value}
      onChange={(next) => {
        if (!next || next === value) return;
        save.mutate(next === NOWHERE ? null : next);
      }}
      allowDeselect={false}
      searchable
      nothingFoundMessage={T.emptySearch}
      disabled={save.isPending}
      maw={560}
    />
  );
}

/**
 * Кнопка «Центр» одного терминала: как у всех, никуда или свой номер.
 * Строки нет — общая настройка; строка с пустым номером — явно никуда.
 */
export function DeviceCenterSelect({ deviceId }: { deviceId: string }) {
  const queryClient = useQueryClient();
  const { numbers, settings } = useCenterData();
  const save = useMutation({
    mutationFn: (choice: string) => {
      if (choice === INHERIT) return intercomNumbersApi.setDeviceCenter(deviceId, { centerNumberId: null, inherit: true });
      if (choice === NOWHERE) return intercomNumbersApi.setDeviceCenter(deviceId, { centerNumberId: null, inherit: false });
      return intercomNumbersApi.setDeviceCenter(deviceId, { centerNumberId: choice, inherit: false });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.intercom.settings });
      notify.success(T.centerSaved);
    },
  });

  if (numbers.isPending || settings.isPending || numbers.isError || settings.isError) {
    return (
      <LoadOrError
        pending={numbers.isPending || settings.isPending}
        error={numbers.isError ? numbers.error : settings.isError ? settings.error : null}
        onRetry={() => {
          if (numbers.isError) void numbers.refetch();
          if (settings.isError) void settings.refetch();
        }}
      />
    );
  }
  if (!numbers.data || !settings.data) return null;

  return (
    <DeviceCenterField
      deviceId={deviceId}
      numbers={numbers.data}
      settings={settings.data}
      pendingChoice={save.isPending ? (save.variables ?? null) : null}
      disabled={save.isPending}
      onChange={(choice) => save.mutate(choice)}
    />
  );
}

function DeviceCenterField({
  deviceId,
  numbers,
  settings,
  pendingChoice,
  disabled,
  onChange,
}: {
  deviceId: string;
  numbers: readonly IntercomNumberView[];
  settings: IntercomSettingsView;
  pendingChoice: string | null;
  disabled: boolean;
  onChange: (choice: string) => void;
}) {
  const override = settings.deviceOverrides.find((row) => row.deviceId === deviceId);
  const saved = override === undefined ? INHERIT : (override.centerNumberId ?? NOWHERE);
  const value = pendingChoice ?? saved;
  const global = numbers.find((item) => item.id === settings.centerNumberId);
  const inheritLabel = T.deviceCenterInherit(global ? T.numberTitle(global.number, global.name) : null);

  return (
    <Select
      label={T.deviceCenterLabel}
      data={[
        { value: INHERIT, label: inheritLabel },
        { value: NOWHERE, label: T.centerNowhere },
        ...numberOptions(numbers),
      ]}
      value={value}
      onChange={(next) => {
        if (!next || next === value) return;
        onChange(next);
      }}
      allowDeselect={false}
      searchable
      nothingFoundMessage={T.emptySearch}
      disabled={disabled}
    />
  );
}
