import { ActionIcon, Alert, Anchor, Button, Group, Select, Stack, Table, Text, Textarea, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import {
  UI_MESSAGES,
  saveAccessGroupSchema,
  type AccessGroupDetail,
  type AccessGroupReference,
  type SaveAccessGroupDto,
} from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { accessGroupsApi } from '../../api/access-groups';
import { applyServerFieldErrors, zodFormValidator } from '../../lib/forms';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { usePermission } from '../../hooks/usePermission';

export interface AccessGroupFormProps {
  /** Отсутствует — форма создания, задано — форма изменения (загружена через GET /access-groups/:id). */
  group?: AccessGroupDetail;
  reference: AccessGroupReference;
  onSuccess: () => void;
}

interface AccessGroupFormValues {
  name: string;
  description: string;
  items: Array<{ deviceId: string; scheduleId: string }>;
}

/** Форма группы доступа — одна на создание и изменение (по образцу шага 45). */
export function AccessGroupForm({ group, reference, onSuccess }: AccessGroupFormProps) {
  const queryClient = useQueryClient();
  const isEdit = group !== undefined;
  const canViewDevices = usePermission('devices.view');
  const canViewSchedules = usePermission('schedules.view');

  const form = useForm<AccessGroupFormValues>({
    initialValues: {
      name: group?.name ?? '',
      description: group?.description ?? '',
      items: group?.items.map((item) => ({ deviceId: item.deviceId, scheduleId: item.scheduleId })) ?? [],
    },
    validate: (values) =>
      zodFormValidator(saveAccessGroupSchema)({ ...values, description: values.description || null }),
  });

  const submit = useMutation({
    mutationFn: (values: AccessGroupFormValues) => {
      const dto: SaveAccessGroupDto = { ...values, description: values.description || null };
      return isEdit ? accessGroupsApi.update(group.id, dto) : accessGroupsApi.create(dto);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.accessGroups.all });
      notify.success(isEdit ? UI_MESSAGES.accessGroups.updated : UI_MESSAGES.accessGroups.created);
      onSuccess();
    },
    onError: (error) => {
      applyServerFieldErrors(form, error);
    },
  });

  const deviceOptions = reference.devices.map((device) => ({ value: device.id, label: device.name }));
  const scheduleOptions = reference.schedules.map((schedule) => ({ value: schedule.id, label: schedule.name }));

  const selectedDeviceIds = new Set(form.values.items.map((item) => item.deviceId));

  return (
    <form onSubmit={form.onSubmit((values) => submit.mutate(values))}>
      <Stack gap="md">
        <TextInput
          label={UI_MESSAGES.accessGroups.name}
          data-autofocus
          {...form.getInputProps('name')}
        />
        <Textarea
          label={UI_MESSAGES.accessGroups.description}
          autosize
          minRows={2}
          {...form.getInputProps('description')}
        />

        <Text fw={500} size="sm">
          {UI_MESSAGES.accessGroups.itemsTitle}
        </Text>

        {reference.devices.length === 0 && (
          <Alert color="yellow">
            {UI_MESSAGES.accessGroups.noDevicesHint}
            {canViewDevices && (
              <>
                {' — '}
                <Anchor component={Link} to="/devices">
                  {UI_MESSAGES.accessGroups.noDevicesHintLink}
                </Anchor>
              </>
            )}
          </Alert>
        )}

        {reference.schedules.length === 0 && (
          <Alert color="yellow">
            {UI_MESSAGES.accessGroups.noSchedulesHint}
            {canViewSchedules && (
              <>
                {' — '}
                <Anchor component={Link} to="/schedules">
                  {UI_MESSAGES.accessGroups.noSchedulesHintLink}
                </Anchor>
              </>
            )}
          </Alert>
        )}

        {form.values.items.length > 0 && (
          <Table verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{UI_MESSAGES.accessGroups.columnDevice}</Table.Th>
                <Table.Th>{UI_MESSAGES.accessGroups.columnSchedule}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {form.values.items.map((item, index) => {
                const availableDevices = deviceOptions.filter(
                  (option) => option.value === item.deviceId || !selectedDeviceIds.has(option.value),
                );

                return (
                  <Table.Tr key={index}>
                    <Table.Td>
                      <Select
                        size="xs"
                        placeholder={UI_MESSAGES.accessGroups.columnDevice}
                        data={availableDevices}
                        {...form.getInputProps(`items.${index}.deviceId`)}
                      />
                    </Table.Td>
                    <Table.Td>
                      <Select
                        size="xs"
                        placeholder={UI_MESSAGES.accessGroups.columnSchedule}
                        data={scheduleOptions}
                        {...form.getInputProps(`items.${index}.scheduleId`)}
                      />
                    </Table.Td>
                    <Table.Td>
                      <ActionIcon
                        variant="subtle"
                        color="red"
                        aria-label={UI_MESSAGES.accessGroups.removeItem}
                        onClick={() => form.removeListItem('items', index)}
                      >
                        ✕
                      </ActionIcon>
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        )}

        <Group>
          <Button
            variant="light"
            size="xs"
            disabled={reference.devices.length === 0 || reference.schedules.length === 0}
            onClick={() => form.insertListItem('items', { deviceId: '', scheduleId: '' })}
          >
            {UI_MESSAGES.accessGroups.addItem}
          </Button>
        </Group>

        <Group justify="flex-end" mt="xs">
          <Button type="submit" loading={submit.isPending}>
            {UI_MESSAGES.common.save}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
