import { Alert, Anchor, Button, Center, Checkbox, Group, Input, Loader, MultiSelect, SegmentedControl, Stack, Text, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import {
  INTERCOM_NUMBER_RECIPIENT_LIMIT,
  UI_MESSAGES,
  intercomNumberInputSchema,
  type IntercomNumberInput,
  type IntercomNumberView,
} from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { ApiError } from '../../api/client';
import { devicesApi } from '../../api/devices';
import { intercomNumbersApi } from '../../api/intercom-numbers';
import { territoriesApi } from '../../api/territories';
import { usersApi } from '../../api/users';
import { usePermission } from '../../hooks/usePermission';
import { applyServerFieldErrors, revealFormErrors, zodFormValidator } from '../../lib/forms';
import { countReceivingTerminals, isFaceTerminal } from '../../lib/intercom/number-scope';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';

const T = UI_MESSAGES.intercom.numbers;

interface FormValues {
  number: string;
  name: string;
  recipientIds: string[];
  canOpenDoor: boolean;
  scope: 'all' | 'selected';
  deviceIds: string[];
  territoryIds: string[];
}

function toDto(values: FormValues): IntercomNumberInput {
  const allTerminals = values.scope === 'all';
  return {
    number: values.number,
    name: values.name,
    canOpenDoor: values.canOpenDoor,
    allTerminals,
    recipientIds: values.recipientIds,
    deviceIds: allTerminals ? [] : values.deviceIds,
    territoryIds: allTerminals ? [] : values.territoryIds.map(Number),
  };
}

export interface IntercomNumberFormProps {
  /** Нет — создание, есть — изменение. */
  number?: IntercomNumberView;
  onOpen: (id: string) => void;
  onSuccess: () => void;
}

/** Окно номера: состав сохраняется целиком, та же схема, что у сервера. */
export function IntercomNumberForm({ number, onOpen, onSuccess }: IntercomNumberFormProps) {
  const queryClient = useQueryClient();
  const isEdit = number !== undefined;
  const canViewTerritories = usePermission('territories.view');
  const [takenId, setTakenId] = useState<string | null>(null);

  const users = useQuery({ queryKey: queryKeys.users.all, queryFn: usersApi.list });
  const devices = useQuery({ queryKey: queryKeys.devices.all, queryFn: devicesApi.list });
  const territories = useQuery({
    queryKey: queryKeys.territories.all,
    queryFn: () => territoriesApi.list(),
    enabled: canViewTerritories,
  });

  const form = useForm<FormValues>({
    initialValues: {
      number: number?.number ?? '',
      name: number?.name ?? '',
      recipientIds: number?.recipients.map((recipient) => recipient.userId) ?? [],
      canOpenDoor: number?.canOpenDoor ?? false,
      scope: number === undefined || number.allTerminals ? 'all' : 'selected',
      deviceIds: number?.devices.map((device) => device.deviceId) ?? [],
      territoryIds: number?.territories.map((zone) => String(zone.territoryId)) ?? [],
    },
    validate: (values) => zodFormValidator(intercomNumberInputSchema)(toDto(values)),
  });

  const submit = useMutation({
    mutationFn: (values: FormValues) => {
      const dto = toDto(values);
      return isEdit ? intercomNumbersApi.update(number.id, dto) : intercomNumbersApi.create(dto);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.intercom.numbers });
      queryClient.invalidateQueries({ queryKey: queryKeys.users.intercomNumbersAll });
      notify.success(isEdit ? T.updated : T.created);
      onSuccess();
    },
    onError: (error) => {
      const id = error instanceof ApiError && error.code === 'intercom.numberTaken' ? error.params?.numberId : undefined;
      setTakenId(typeof id === 'string' ? id : null);
      if (!applyServerFieldErrors(form, error)) notify.error(error);
    },
  });

  const terminals = useMemo(
    () =>
      (devices.data ?? [])
        .filter((device) => isFaceTerminal(device.catalogModel))
        .map((device) => ({
          id: device.id,
          name: device.name,
          territoryId: device.placement?.territory.id ?? null,
          territoryName:
            device.placement && !device.placement.territory.deleted ? device.placement.territory.name : null,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'ru')),
    [devices.data],
  );

  const userOptions = useMemo(
    () =>
      (users.data ?? [])
        .map((user) => ({ value: user.id, label: T.recipientOption(user.displayName, user.isActive) }))
        .sort((a, b) => a.label.localeCompare(b.label, 'ru')),
    [users.data],
  );

  const zoneOptions = useZoneOptions(
    terminals,
    territories.data,
    number?.territories ?? [],
    canViewTerritories && territories.isSuccess,
  );

  const count = countReceivingTerminals(
    terminals.map(({ id, territoryId }) => ({ id, territoryId })),
    {
      allTerminals: form.values.scope === 'all',
      deviceIds: form.values.scope === 'all' ? [] : form.values.deviceIds,
      territoryIds: form.values.scope === 'all' ? [] : form.values.territoryIds.map(Number),
    },
  );

  if (users.isPending || devices.isPending || (canViewTerritories && territories.isPending)) {
    return (
      <Center py="xl">
        <Loader />
      </Center>
    );
  }

  if (users.isError || devices.isError) {
    const failed = users.isError ? users : devices;
    if (!failed.error) return null;
    return (
      <Alert color="red" title={failed.error.message}>
        <Button variant="light" onClick={() => void failed.refetch()}>
          {UI_MESSAGES.common.retry}
        </Button>
      </Alert>
    );
  }

  const numberField = form.getInputProps('number');
  const numberError =
    takenId && typeof numberField.error === 'string' ? (
      <span>
        {numberField.error}{' '}
        <Anchor component="button" type="button" size="xs" onClick={() => onOpen(takenId)}>
          {T.openTaken}
        </Anchor>
      </span>
    ) : (
      numberField.error
    );

  return (
    <form onSubmit={form.onSubmit((values) => submit.mutate(values), revealFormErrors)}>
      <Stack gap="md">
        <TextInput
          label={T.columnNumber}
          description={T.numberHint}
          inputMode="numeric"
          autoComplete="off"
          data-autofocus
          ff="monospace"
          maxLength={4}
          {...numberField}
          error={numberError}
          onChange={(event) => {
            setTakenId(null);
            form.setFieldValue('number', event.currentTarget.value.replace(/\D/g, '').slice(0, 4));
            form.clearFieldError('number');
          }}
        />
        <TextInput label={T.columnName} maxLength={64} {...form.getInputProps('name')} />
        <MultiSelect
          label={T.recipientsLabel}
          description={T.recipientsHint}
          placeholder={form.values.recipientIds.length ? undefined : T.recipientsPlaceholder}
          data={userOptions}
          searchable
          clearable
          maxValues={INTERCOM_NUMBER_RECIPIENT_LIMIT}
          nothingFoundMessage={T.emptySearch}
          value={form.values.recipientIds}
          onChange={(value) => {
            form.setFieldValue('recipientIds', value);
            form.clearFieldError('recipientIds');
          }}
          error={form.errors.recipientIds}
        />
        <Checkbox
          label={T.doorLabel}
          description={T.doorHint}
          {...form.getInputProps('canOpenDoor', { type: 'checkbox' })}
        />
        <Input.Wrapper label={T.scopeLabel}>
          <SegmentedControl
            fullWidth
            data={[
              { value: 'all', label: T.scopeAll },
              { value: 'selected', label: T.scopeSelected },
            ]}
            value={form.values.scope}
            onChange={(value) => {
              form.setFieldValue('scope', value === 'selected' ? 'selected' : 'all');
              form.clearFieldError('deviceIds');
              form.clearFieldError('territoryIds');
            }}
          />
        </Input.Wrapper>
        {form.values.scope === 'selected' && (
          <>
            <MultiSelect
              label={T.zonesLabel}
              placeholder={form.values.territoryIds.length ? undefined : T.zonesPlaceholder}
              data={zoneOptions}
              searchable
              clearable
              nothingFoundMessage={T.emptySearch}
              value={form.values.territoryIds}
              onChange={(value) => {
                form.setFieldValue('territoryIds', value);
                form.clearFieldError('territoryIds');
                form.clearFieldError('deviceIds');
              }}
              error={form.errors.territoryIds}
            />
            <MultiSelect
              label={T.terminalsLabel}
              placeholder={form.values.deviceIds.length ? undefined : T.terminalsPlaceholder}
              data={terminals.map((terminal) => ({ value: terminal.id, label: terminal.name }))}
              searchable
              clearable
              nothingFoundMessage={T.emptySearch}
              value={form.values.deviceIds}
              onChange={(value) => {
                form.setFieldValue('deviceIds', value);
                form.clearFieldError('deviceIds');
                form.clearFieldError('territoryIds');
              }}
              error={form.errors.deviceIds}
            />
          </>
        )}
        <Text size="sm" c="dimmed">
          {T.willReceive(count)}
        </Text>
        <Group justify="flex-end">
          <Button type="submit" loading={submit.isPending}>
            {UI_MESSAGES.common.save}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

/**
 * Зоны для выбора. Полный справочник — при `territories.view` (право номеров
 * его не включает). Иначе — зоны размещённых терминалов. Уже выбранные
 * остаются, даже если зона скрыта.
 */
function useZoneOptions(
  terminals: ReadonlyArray<{ territoryId: number | null; territoryName: string | null }>,
  directory: ReadonlyArray<{ id: number; name: string; deleted: boolean }> | undefined,
  selected: ReadonlyArray<{ territoryId: number; name: string }>,
  fromDirectory: boolean,
): Array<{ value: string; label: string }> {
  return useMemo(() => {
    const map = new Map<string, string>();
    if (fromDirectory) {
      for (const zone of directory ?? []) {
        if (!zone.deleted) map.set(String(zone.id), zone.name);
      }
    } else {
      for (const terminal of terminals) {
        if (terminal.territoryId !== null && terminal.territoryName) {
          map.set(String(terminal.territoryId), terminal.territoryName);
        }
      }
    }
    for (const zone of selected) map.set(String(zone.territoryId), zone.name);
    return [...map.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label, 'ru'));
  }, [terminals, directory, selected, fromDirectory]);
}
