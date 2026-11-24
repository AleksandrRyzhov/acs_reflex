import { Alert, Button, Group, NumberInput, Skeleton, Stack, Switch, Table, Text } from '@mantine/core';
import {
  STORAGE_FILE_STORE_FIELDS,
  STORAGE_LIMITS,
  UI_MESSAGES,
  storageCeiling,
  type StorageFileStore,
  type StorageFilesOverview,
  type StorageSettingsValues,
} from '@reflex/shared';
import type { ReactNode } from 'react';
import { SectionCard } from '../../common/SectionCard';
import { IconAlertTriangle, IconCamera } from '../../icons';
import { useFeatures } from '../../../hooks/useFeature';
import { visibleFileStores, type StorageForm } from './storage-form';

const T = UI_MESSAGES.system.storage;

/** Подпись под полем срока держит место всегда: строка не прыгает, когда приходят файлы (шаг 244). */
const EMPTY_HINT = ' ';

/**
 * Снимки и документы (шаг 238, ADR-0047, п. 1, 20): по хранилищу — срок (поле
 * общей формы сроков), занято, рост в день, файлов, самый старый день. Таблица в
 * `Table.ScrollContainer`: на узком экране прокручивается она, а не страница.
 * Сроки доступны сразу; цифры файлов — отдельным запросом (шаг 244), пока его
 * нет — скелетоны, сбой — плашка с «Повторить».
 */
export function FilesCard({
  files,
  filesFailed,
  onRetryFiles,
  form,
  settings,
  canManage,
}: {
  /** Файлы и рост — `GET /storage/files`; `undefined` — ещё считаются или не удалось. */
  files: StorageFilesOverview | undefined;
  filesFailed: boolean;
  onRetryFiles: () => void;
  form: StorageForm;
  /** Сроки для подписи «до ≈ … ГБ» под полем — введённые (шаг 243). */
  settings: StorageSettingsValues;
  canManage: boolean;
}) {
  const features = useFeatures();
  return (
    <SectionCard title={T.filesTitle} icon={<IconCamera size={16} />}>
      {filesFailed && (
        <Alert color="red" variant="light" icon={<IconAlertTriangle size={18} />}>
          <Group justify="space-between" gap="sm">
            <Text size="sm">{T.filesFailed}</Text>
            <Button variant="default" size="xs" onClick={onRetryFiles}>
              {UI_MESSAGES.common.retry}
            </Button>
          </Group>
        </Alert>
      )}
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
            {visibleFileStores(features).map((store) => (
              <FilesRow
                key={store}
                store={store}
                files={files}
                failed={filesFailed}
                form={form}
                settings={settings}
                canManage={canManage}
              />
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </SectionCard>
  );
}

function FilesRow({
  store,
  files,
  failed,
  form,
  settings,
  canManage,
}: {
  store: StorageFileStore;
  files: StorageFilesOverview | undefined;
  failed: boolean;
  form: StorageForm;
  settings: StorageSettingsValues;
  canManage: boolean;
}) {
  const usage = files?.files[store];
  const growth = files?.growth.files[store];
  const field = STORAGE_FILE_STORE_FIELDS[store];
  const limits = STORAGE_LIMITS[field];
  const hint = T.filesHints[store];
  const retention = settings[field] ?? 0;

  // Под полем — сколько займёт хранилище при введённом сроке; пока считается — скелет; роста нет — пусто.
  const ceiling: ReactNode =
    growth === undefined ? (
      failed ? (
        EMPTY_HINT
      ) : (
        <Skeleton height={10} width={70} radius="sm" mt={4} component="span" display="block" />
      )
    ) : growth.bytesPerDay > 0 && retention > 0 ? (
      T.ceilingHint(storageCeiling(growth, retention))
    ) : (
      EMPTY_HINT
    );

  /** Цифра из `GET /storage/files`: пока считается — скелет, сбой — «—». */
  const cell = (value: (() => string) | null, width: number) =>
    value !== null ? value() : failed ? UI_MESSAGES.common.emptyValue : <Skeleton height={12} width={width} radius="sm" ml="auto" />;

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
        <Text size="sm" component="div" style={{ whiteSpace: 'nowrap' }}>
          {cell(usage ? () => T.bytes(usage.bytes) : null, 56)}
        </Text>
      </Table.Td>
      <Table.Td ta="right">
        <Text size="sm" c="dimmed" component="div" style={{ whiteSpace: 'nowrap' }}>
          {cell(
            growth
              ? () => (growth.filesPerDay > 0 ? T.perDayCell(growth.filesPerDay, growth.bytesPerDay) : UI_MESSAGES.common.emptyValue)
              : null,
            90,
          )}
        </Text>
      </Table.Td>
      <Table.Td ta="right">
        <Text size="sm" component="div">
          {cell(usage ? () => T.fileCount(usage.files) : null, 40)}
        </Text>
      </Table.Td>
      <Table.Td>
        <Text size="sm" component="div" c={usage?.oldestDay === null ? 'dimmed' : undefined}>
          {usage === undefined ? (
            failed ? (
              UI_MESSAGES.common.emptyValue
            ) : (
              <Skeleton height={12} width={90} radius="sm" />
            )
          ) : usage.oldestDay === null ? (
            UI_MESSAGES.common.emptyValue
          ) : (
            T.oldestSince(usage.oldestDay)
          )}
        </Text>
      </Table.Td>
    </Table.Tr>
  );
}
