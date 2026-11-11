import { ActionIcon, Badge, Box, Card, Group, Menu, SimpleGrid, Stack, Text, Title, Tooltip } from '@mantine/core';
import {
  REPORT_CATALOG,
  UI_MESSAGES,
  type ReportPreset,
} from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { reportPresetsApi } from '../../api/reports';
import { usePermissions } from '../../hooks/usePermission';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { ConfirmModal } from '../common/ConfirmModal';
import { IconDots, IconPencil, IconReport, IconTrash } from '../icons';
import { PresetNameModal } from './PresetNameModal';
import { presetSummary } from './preset-summary';
import { searchFromPreset } from './report-search';

const T = UI_MESSAGES.reports.presets;

/**
 * «Мои отчёты» над каталогом (шаг 147): строки-карточки «имя · отчёт ·
 * период · область»; клик — экран отчёта с параметрами набора. Наборов нет —
 * раздела нет.
 */
export function ReportPresetsSection() {
  const presets = useQuery({ queryKey: queryKeys.reportPresets.list, queryFn: reportPresetsApi.list });
  const [renaming, setRenaming] = useState<ReportPreset | null>(null);
  const [deleting, setDeleting] = useState<ReportPreset | null>(null);
  const queryClient = useQueryClient();

  const remove = useMutation({
    mutationFn: (preset: ReportPreset) => reportPresetsApi.remove(preset.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.reportPresets.all });
      notify.success(T.deleted);
      setDeleting(null);
    },
  });

  if (!presets.data || presets.data.length === 0) return null;

  return (
    <Stack gap="sm">
      <Title order={4}>{T.title}</Title>
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="sm">
        {presets.data.map((preset) => (
          <PresetRow key={preset.id} preset={preset} onRename={setRenaming} onDelete={setDeleting} />
        ))}
      </SimpleGrid>

      <PresetNameModal
        opened={renaming !== null}
        title={T.renameTitle}
        initialName={renaming?.name ?? ''}
        save={(name) => {
          const preset = renaming as ReportPreset;
          return reportPresetsApi.update(preset.id, renameInput(preset, name));
        }}
        successMessage={() => T.renamed}
        onClose={() => setRenaming(null)}
      />
      <ConfirmModal
        opened={deleting !== null}
        title={T.deleteTitle}
        message={deleting ? T.deleteMessage(deleting.name) : ''}
        confirmLabel={T.delete}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting)}
        onClose={() => setDeleting(null)}
      />
    </Stack>
  );
}

interface PresetRowProps {
  preset: ReportPreset;
  onRename: (preset: ReportPreset) => void;
  onDelete: (preset: ReportPreset) => void;
}

function PresetRow({ preset, onRename, onDelete }: PresetRowProps) {
  const permissions = usePermissions();
  const allowed = permissions.has(REPORT_CATALOG[preset.reportType].permission);

  const body = (
    <Group gap="sm" wrap="nowrap" p="sm" style={{ minWidth: 0 }}>
      <span className="rx-section-icon">
        <IconReport size={18} />
      </span>
      <Stack gap={2} style={{ minWidth: 0 }}>
        <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
          <Text fw={600} truncate>
            {preset.name}
          </Text>
          {preset.includeArchive && (
            <Badge variant="light" color="gray" style={{ flexShrink: 0 }}>
              {T.withArchive}
            </Badge>
          )}
        </Group>
        <Text size="sm" c="dimmed" truncate>
          {presetSummary(preset)}
        </Text>
      </Stack>
    </Group>
  );

  return (
    <Card withBorder padding={0} className="rx-preset-row" data-disabled={!allowed || undefined}>
      <Group gap={0} wrap="nowrap" pr="xs">
        {allowed ? (
          <Box
            className="rx-preset-link"
            renderRoot={(props) => (
              <Link
                {...props}
                to="/reports/$reportType"
                params={{ reportType: preset.reportType }}
                search={{ ...searchFromPreset(preset), preset: preset.id }}
              />
            )}
          >
            {body}
          </Box>
        ) : (
          <Tooltip label={T.noAccess}>
            <Box className="rx-preset-link" aria-disabled>
              {body}
            </Box>
          </Tooltip>
        )}
        <Menu position="bottom-end" withinPortal>
          <Menu.Target>
            <ActionIcon aria-label={T.menu(preset.name)}>
              <IconDots size={18} />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item leftSection={<IconPencil size={16} />} onClick={() => onRename(preset)}>
              {T.rename}
            </Menu.Item>
            <Menu.Divider />
            <Menu.Item color="red" leftSection={<IconTrash size={16} />} onClick={() => onDelete(preset)}>
              {T.delete}
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </Group>
    </Card>
  );
}

/** Переименование — тот же `PUT` с прежними параметрами. */
function renameInput(preset: ReportPreset, name: string) {
  return {
    name,
    reportType: preset.reportType,
    period: preset.period,
    from: preset.from,
    to: preset.to,
    includeNested: preset.includeNested,
    departments: preset.departments.map((item) => item.id),
    personas: preset.personas.map((item) => item.id),
    territories: preset.territories.map((item) => item.id),
    devices: preset.devices.map((item) => item.id),
    // Без поля схема поставила бы `0` — набор опозданий терял бы порог.
    threshold: preset.threshold,
    // Без поля схема поставила бы `false` — набор с архивом терял бы галочку (шаг 236, хвост).
    includeArchive: preset.includeArchive,
  };
}
