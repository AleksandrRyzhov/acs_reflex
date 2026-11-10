import { Button, Group, Modal, Stack, Text } from '@mantine/core';
import { MonthPickerInput } from '@mantine/dates';
import { UI_MESSAGES, type StorageOverview } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { ApiError } from '../../../api/client';
import { storageApi } from '../../../api/storage';
import { notify } from '../../../lib/notify';
import { queryKeys } from '../../../lib/query-keys';
import {
  archivableMonths,
  archiveRequest,
  archiveSelection,
  monthToPickerValue,
  pickerValueToMonth,
  restorableMonths,
  restoreSelection,
  sumRows,
} from './storage-months';

const T = UI_MESSAGES.system.storage;

export type ArchiveModalKind = 'archive' | 'restore';

/**
 * Окно «Перенести в архив…» / «Вернуть из архива…» (шаг 238, ADR-0047, п. 11–12).
 * Выбирается граничный месяц — он тоже переносится (возвращается); месяцы, которые
 * сервер не примет (текущий и прошлый, уже перенесённые, старше срока автоархива),
 * в календаре недоступны. Под выбором — итог: какие месяцы и примерно сколько событий.
 */
export function ArchiveMonthModal({
  kind,
  overview,
  onClose,
}: {
  kind: ArchiveModalKind;
  overview: StorageOverview;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const months = useMemo(
    () => (kind === 'archive' ? archivableMonths(overview) : restorableMonths(overview)),
    [kind, overview],
  );
  const available = useMemo(() => new Set(months.map((item) => item.month)), [months]);
  // Часть архива старше срока автоархива — вернуть её нельзя, о чём и подпись.
  const limitedByAuto = kind === 'restore' && (overview.database.archive?.months.length ?? 0) > months.length;

  const month = value === null ? null : pickerValueToMonth(value);
  const selected = month === null ? [] : kind === 'archive' ? archiveSelection(months, month) : restoreSelection(months, month);
  const first = selected[0]?.month;
  const last = selected.at(-1)?.month;

  const start = useMutation({
    mutationFn: (chosen: string) =>
      kind === 'archive' ? storageApi.archive(archiveRequest(chosen)) : storageApi.restore({ from: chosen }),
    onSuccess: (started) => {
      // Ответ запуска — сразу в кэш задачи: короткая задача может кончиться раньше перечитывания,
      // и уведомление «готово» не узнало бы, что она шла.
      queryClient.setQueryData(queryKeys.storage.job, started);
      void queryClient.invalidateQueries({ queryKey: queryKeys.storage.all });
      onClose();
    },
    onError: (failure) => {
      const fieldError = failure instanceof ApiError ? failure.fieldErrors?.[kind === 'archive' ? 'before' : 'from'] : undefined;
      if (fieldError) setError(fieldError);
      else notify.error(failure);
    },
  });

  const minMonth = months[0]?.month;
  const maxMonth = months.at(-1)?.month;

  return (
    <Modal opened onClose={onClose} title={kind === 'archive' ? T.archiveTitle : T.restoreTitle}>
      <Stack gap="md">
        {months.length === 0 ? (
          <Text size="sm" c="dimmed">
            {kind === 'archive' ? T.archiveNothing : T.restoreNothing}
          </Text>
        ) : (
          <MonthPickerInput
            label={kind === 'archive' ? T.archiveUpTo : T.restoreFrom}
            placeholder={T.monthPlaceholder}
            value={value}
            onChange={(next) => {
              setValue(next);
              setError(null);
            }}
            minDate={minMonth === undefined ? undefined : monthToPickerValue(minMonth)}
            maxDate={maxMonth === undefined ? undefined : monthToPickerValue(maxMonth)}
            getMonthControlProps={(date) => ({ disabled: !available.has(pickerValueToMonth(date)) })}
            description={limitedByAuto ? T.restoreAutoLimit : undefined}
            inputWrapperOrder={['label', 'input', 'description', 'error']}
            error={error}
            popoverProps={{ withinPortal: true }}
          />
        )}

        {first !== undefined && last !== undefined && (
          <Stack gap={4}>
            <Text size="sm">
              {kind === 'archive'
                ? T.archiveMonthsSummary(selected.length, first, last, sumRows(selected))
                : // Возврат идёт от новых к старым, но назвать месяцы проще по порядку.
                  T.restoreMonthsSummary(selected.length, first, last, sumRows(selected))}
            </Text>
            <Text size="sm" c="dimmed">
              {kind === 'archive' ? T.archiveConsequence : T.restoreConsequence}
            </Text>
          </Stack>
        )}

        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {UI_MESSAGES.common.cancel}
          </Button>
          <Button
            disabled={month === null || selected.length === 0}
            loading={start.isPending}
            onClick={() => month !== null && start.mutate(month)}
          >
            {kind === 'archive' ? T.archiveSubmit : T.restoreSubmit}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
