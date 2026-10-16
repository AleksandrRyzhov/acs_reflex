import {
  ActionIcon,
  Alert,
  Anchor,
  Button,
  Chip,
  Group,
  Paper,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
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
import { applyServerFieldErrors, revealFormErrors, zodFormValidator } from '../../lib/forms';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { usePermission } from '../../hooks/usePermission';
import { IconPlus, IconTrash } from '../icons';

const T = UI_MESSAGES.accessGroups;

export interface AccessGroupFormProps {
  /** Отсутствует — форма создания, задано — форма изменения (загружена через GET /access-groups/:id). */
  group?: AccessGroupDetail;
  reference: AccessGroupReference;
  onSuccess: () => void;
}

/** Строка формы: `Select` работает со строками, номер зоны — число только в DTO. */
interface ZoneRowValues {
  territoryId: string | null;
  scheduleId: string | null;
  allDoors: boolean;
  deviceIds: string[];
}

interface AccessGroupFormValues {
  name: string;
  description: string;
  zones: ZoneRowValues[];
}

type ReferenceZone = AccessGroupReference['territories'][number];

function toDto(values: AccessGroupFormValues): SaveAccessGroupDto {
  return {
    name: values.name,
    description: values.description || null,
    zones: values.zones.map((zone) => ({
      // 0 — «не выбрана»: схема ответит «Выберите зону» на поле строки.
      territoryId: zone.territoryId ? Number(zone.territoryId) : 0,
      scheduleId: zone.scheduleId ?? '',
      allDoors: zone.allDoors,
      deviceIds: zone.allDoors ? [] : zone.deviceIds,
    })),
  };
}

/** Форма со значениями группы; отдельный хук — ради типа `AccessGroupFormApi` для строки. */
function useAccessGroupForm(group: AccessGroupDetail | undefined) {
  return useForm<AccessGroupFormValues>({
    initialValues: {
      name: group?.name ?? '',
      description: group?.description ?? '',
      zones:
        group?.zones.map((zone) => ({
          territoryId: String(zone.territoryId),
          scheduleId: zone.scheduleId,
          allDoors: zone.allDoors,
          deviceIds: zone.allDoors ? [] : zone.doors.map((door) => door.deviceId),
        })) ?? [],
    },
    validate: (values) => zodFormValidator(saveAccessGroupSchema)(toDto(values)),
  });
}

type AccessGroupFormApi = ReturnType<typeof useAccessGroupForm>;

/**
 * Форма группы доступа — одна на создание и изменение. Строка — «зона + расписание»
 * (ADR-0026): все двери зоны (и те, что появятся в ней позже) или выбранные.
 */
export function AccessGroupForm({ group, reference, onSuccess }: AccessGroupFormProps) {
  const queryClient = useQueryClient();
  const isEdit = group !== undefined;
  const canViewTerritories = usePermission('territories.view');
  const canViewSchedules = usePermission('schedules.view');

  const form = useAccessGroupForm(group);

  const submit = useMutation({
    mutationFn: (values: AccessGroupFormValues) => {
      const dto = toDto(values);
      return isEdit ? accessGroupsApi.update(group.id, dto) : accessGroupsApi.create(dto);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.accessGroups.all });
      notify.success(isEdit ? T.updated : T.created);
      onSuccess();
    },
    onError: (error) => {
      // Свой onError отключает общую нотификацию mutationCache: без полей — показываем сами.
      if (!applyServerFieldErrors(form, error)) notify.error(error);
    },
  });

  const zonesById = new Map(reference.territories.map((zone) => [String(zone.id), zone]));
  const scheduleOptions = reference.schedules.map((schedule) => ({ value: schedule.id, label: schedule.name }));
  const takenZoneIds = new Set(form.values.zones.map((zone) => zone.territoryId));

  // Уникальные двери всех строк: дверь стоит в одной зоне, но счёт по множеству надёжнее.
  const doorIds = new Set(
    form.values.zones.flatMap((row) => {
      const zone = row.territoryId ? zonesById.get(row.territoryId) : undefined;
      if (!zone) return [];
      return row.allDoors ? zone.doors.map((door) => door.id) : row.deviceIds;
    }),
  );

  return (
    <form onSubmit={form.onSubmit((values) => submit.mutate(values), revealFormErrors)}>
      <Stack gap="md">
        <TextInput label={T.name} data-autofocus {...form.getInputProps('name')} />
        <Textarea label={T.description} autosize minRows={2} {...form.getInputProps('description')} />

        <Text fw={500} size="sm">
          {T.zonesTitle}
        </Text>

        {reference.territories.length === 0 && (
          <Alert color="yellow">
            {T.noZonesHint}
            {canViewTerritories && (
              <>
                {' — '}
                <Anchor component={Link} to="/territories">
                  {T.noZonesHintLink}
                </Anchor>
              </>
            )}
          </Alert>
        )}

        {reference.schedules.length === 0 && (
          <Alert color="yellow">
            {T.noSchedulesHint}
            {canViewSchedules && (
              <>
                {' — '}
                <Anchor component={Link} to="/schedules">
                  {T.noSchedulesHintLink}
                </Anchor>
              </>
            )}
          </Alert>
        )}

        {form.values.zones.map((row, index) => (
          <ZoneRow
            key={index}
            row={row}
            zone={row.territoryId ? zonesById.get(row.territoryId) : undefined}
            zoneOptions={reference.territories
              .filter((zone) => String(zone.id) === row.territoryId || !takenZoneIds.has(String(zone.id)))
              .map((zone) => ({ value: String(zone.id), label: zone.name }))}
            scheduleOptions={scheduleOptions}
            form={form}
            index={index}
          />
        ))}

        <Group justify="space-between" gap="sm">
          <Button
            variant="default"
            size="xs"
            leftSection={<IconPlus size={14} />}
            disabled={takenZoneIds.size >= reference.territories.length || reference.schedules.length === 0}
            onClick={() => form.insertListItem('zones', { territoryId: null, scheduleId: null, allDoors: true, deviceIds: [] })}
          >
            {T.addZone}
          </Button>
          {form.values.zones.length > 0 && (
            <Text size="sm" c="dimmed">
              {T.doorsTotal(doorIds.size)}
            </Text>
          )}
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

interface ZoneRowProps {
  row: ZoneRowValues;
  zone: ReferenceZone | undefined;
  zoneOptions: Array<{ value: string; label: string }>;
  scheduleOptions: Array<{ value: string; label: string }>;
  form: AccessGroupFormApi;
  index: number;
}

/** Строка «зона + расписание»: все двери (перечислены текстом) или выбранные (чипы). */
function ZoneRow({ row, zone, zoneOptions, scheduleOptions, form, index }: ZoneRowProps) {
  const path = `zones.${index}`;
  const doors = zone?.doors ?? [];
  const doorsError = form.errors[`${path}.deviceIds`];

  return (
    <Paper withBorder p="sm">
      <Stack gap="xs">
        <Group align="flex-start" gap="xs" wrap="nowrap">
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" style={{ flex: 1 }}>
            <Select
              label={T.columnZone}
              searchable
              data={zoneOptions}
              {...form.getInputProps(`${path}.territoryId`)}
              // Другая зона — другие двери: выбранные двери прежней зоны сбрасываются.
              onChange={(value) => form.setFieldValue(path, { ...row, territoryId: value, deviceIds: [] })}
            />
            <Select label={T.columnSchedule} searchable data={scheduleOptions} {...form.getInputProps(`${path}.scheduleId`)} />
          </SimpleGrid>
          <ActionIcon
            variant="subtle"
            color="red"
            mt={26}
            aria-label={T.removeZone}
            onClick={() => form.removeListItem('zones', index)}
          >
            <IconTrash size={16} />
          </ActionIcon>
        </Group>

        {zone && (
          <>
            <SegmentedControl
              size="xs"
              style={{ alignSelf: 'flex-start' }}
              value={row.allDoors ? 'all' : 'selected'}
              onChange={(value) => form.setFieldValue(`${path}.allDoors`, value === 'all')}
              data={[
                { value: 'all', label: T.allDoors(doors.length) },
                { value: 'selected', label: T.selectedDoors },
              ]}
            />
            {doors.length === 0 && (
              <Text size="sm" c="orange">
                {T.zoneWithoutDoors}
              </Text>
            )}
            {doors.length > 0 && row.allDoors && (
              <Text size="sm" c="dimmed">
                {doors.map((door) => door.name).join(' · ')}
              </Text>
            )}
            {doors.length > 0 && !row.allDoors && (
              <Chip.Group multiple value={row.deviceIds} onChange={(value) => form.setFieldValue(`${path}.deviceIds`, value)}>
                <Group gap={6}>
                  {doors.map((door) => (
                    <Chip key={door.id} value={door.id} size="xs">
                      {door.name}
                    </Chip>
                  ))}
                </Group>
              </Chip.Group>
            )}
            {doorsError && (
              <Text size="xs" c="red">
                {doorsError}
              </Text>
            )}
          </>
        )}
      </Stack>
    </Paper>
  );
}
