import { Group, NumberInput, Stack, Switch, Table, Text } from '@mantine/core';
import {
  STORAGE_FILE_STORE_FIELDS,
  STORAGE_FILE_STORES,
  STORAGE_LIMITS,
  UI_MESSAGES,
  type StorageFileStore,
  type StorageOverview,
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
export function FilesCard({ overview, form, canManage }: { overview: StorageOverview; form: StorageForm; canManage: boolean }) {
  return (
    <SectionCard title={T.filesTitle} icon={<IconCamera size={16} />}>
      <Table.ScrollContainer minWidth={720} type="native">
        <Table verticalSpacing="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{T.columnStore}</Table.Th>
              <Table.Th w={230}>{T.columnRetention}</Table.Th>
              <Table.Th w={100} ta="right">
                {T.columnUsed}
              </Table.Th>
              <Table.Th w={90} ta="right">
                {T.columnFiles}
              </Table.Th>
              <Table.Th w={130}>{T.columnOldest}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {STORAGE_FILE_STORES.map((store) => (
              <FilesRow key={store} store={store} overview={overview} form={form} canManage={canManage} />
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
  canManage,
}: {
  store: StorageFileStore;
  overview: StorageOverview;
  form: StorageForm;
  canManage: boolean;
}) {
  const usage = overview.files[store];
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
