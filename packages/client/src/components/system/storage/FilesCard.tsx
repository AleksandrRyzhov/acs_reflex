import { Group, NumberInput, Stack, Switch, Table, Text } from '@mantine/core';
import {
  STORAGE_FILE_STORE_FIELDS,
  STORAGE_FILE_STORES,
  STORAGE_LIMITS,
  UI_MESSAGES,
  storageCeiling,
  type StorageFileStore,
  type StorageOverview,
  type StorageSettingsValues,
} from '@reflex/shared';
import { SectionCard } from '../../common/SectionCard';
import { IconCamera } from '../../icons';
import type { StorageForm } from './storage-form';

const T = UI_MESSAGES.system.storage;

/**
 * Снимки и документы (шаг 238, ADR-0047, п. 1, 20): по хранилищу — срок (поле
 * общей формы сроков), занято, файлов, самый старый день. Таблица в
 * `Table.ScrollContainer`: на узком экране прокручивается она, а не страница.
 */
export function FilesCard({
  overview,
  form,
  settings,
  canManage,
}: {
  overview: StorageOverview;
  form: StorageForm;
  /** Сроки для подписи «до ≈ … ГБ» под полем — введённые (шаг 243). */
  settings: StorageSettingsValues;
  canManage: boolean;
}) {
  return (
    <SectionCard title={T.filesTitle} icon={<IconCamera size={16} />}>
      <Table.ScrollContainer minWidth={820} type="native">
        <Table verticalSpacing="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{T.columnStore}</Table.Th>
              <Table.Th w={230}>{T.columnRetention}</Table.Th>
              <Table.Th w={100} ta="right">
                {T.columnUsed}
              </Table.Th>
              <Table.Th w={130} ta="right">
                {T.columnPerDay}
              </Table.Th>
              <Table.Th w={90} ta="right">
                {T.columnFiles}
              </Table.Th>
              <Table.Th w={130}>{T.columnOldest}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {STORAGE_FILE_STORES.map((store) => (
              <FilesRow key={store} store={store} overview={overview} form={form} settings={settings} canManage={canManage} />
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </SectionCard>
  );
}

function FilesRow({
  store,
  overview,
  form,
  settings,
  canManage,
}: {
  store: StorageFileStore;
  overview: StorageOverview;
  form: StorageForm;
  settings: StorageSettingsValues;
  canManage: boolean;
}) {
  const usage = overview.files[store];
  const growth = overview.growth.files[store];
  const retention = settings[STORAGE_FILE_STORE_FIELDS[store]] ?? 0;
  // Под полем — сколько займёт хранилище при введённом сроке; роста нет — без подписи.
  const ceiling = growth.bytesPerDay > 0 && retention > 0 ? T.ceilingHint(storageCeiling(growth, retention)) : undefined;
  const field = STORAGE_FILE_STORE_FIELDS[store];
  const limits = STORAGE_LIMITS[field];
  const hint = T.filesHints[store];

  return (
    <Table.Tr>
      <Table.Td>
        <Stack gap={2}>
          <Text size="sm" fw={500}>
            {T.parts[store]}
          </Text>
          {hint && (
            <Text size="xs" c="dimmed">
              {hint}
            </Text>
          )}
        </Stack>
      </Table.Td>
      <Table.Td>
        {store === 'reportOriginals' ? (
          <Group gap="sm" wrap="nowrap" align="flex-start">
            <Switch
              mt={8}
              label={T.keepOriginals}
              disabled={!canManage}
              {...form.getInputProps('reportOriginalsKeep', { type: 'checkbox' })}
            />
            <NumberInput
              aria-label={T.parts[store]}
              w={110}
              min={limits.min}
              max={limits.max}
              allowDecimal={false}
              allowNegative={false}
              disabled={!canManage || !form.values.reportOriginalsKeep}
              description={ceiling}
              inputWrapperOrder={['input', 'description', 'error']}
              {...form.getInputProps(field)}
            />
          </Group>
        ) : (
          <NumberInput
            aria-label={T.parts[store]}
            w={110}
            min={limits.min}
            max={limits.max}
            allowDecimal={false}
            allowNegative={false}
            disabled={!canManage}
            description={ceiling}
            inputWrapperOrder={['input', 'description', 'error']}
            {...form.getInputProps(field)}
          />
        )}
      </Table.Td>
      <Table.Td ta="right">
        <Text size="sm" style={{ whiteSpace: 'nowrap' }}>
          {T.bytes(usage.bytes)}
        </Text>
      </Table.Td>
      <Table.Td ta="right">
        <Text size="sm" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
          {growth.filesPerDay > 0 ? T.perDayCell(growth.filesPerDay, growth.bytesPerDay) : UI_MESSAGES.common.emptyValue}
        </Text>
      </Table.Td>
      <Table.Td ta="right">
        <Text size="sm">{T.fileCount(usage.files)}</Text>
      </Table.Td>
      <Table.Td>
        <Text size="sm" c={usage.oldestDay === null ? 'dimmed' : undefined}>
          {usage.oldestDay === null ? UI_MESSAGES.common.emptyValue : T.oldestSince(usage.oldestDay)}
        </Text>
      </Table.Td>
    </Table.Tr>
  );
}
