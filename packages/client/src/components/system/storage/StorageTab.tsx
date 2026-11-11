import { Alert, Button, Group, List, Modal, SimpleGrid, Skeleton, Stack, Text } from '@mantine/core';
import { useForm } from '@mantine/form';
import {
  STORAGE_FILE_STORES,
  UI_MESSAGES,
  storageSettingsSchema,
  type ArchiveJob,
  type StorageFilesOverview,
  type StorageOverview,
  type StoragePreview,
  type StorageSettingsValues,
} from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { storageApi } from '../../../api/storage';
import { usePermission } from '../../../hooks/usePermission';
import { applyServerFieldErrors, revealFormErrors, zodFormValidator } from '../../../lib/forms';
import { notify } from '../../../lib/notify';
import { queryKeys } from '../../../lib/query-keys';
import { PermissionGate } from '../../PermissionGate';
import { DiskUsageCard } from './DiskUsageCard';
import { FilesCard } from './FilesCard';
import { JournalCard } from './JournalCard';
import {
  draftSettings,
  formValuesOf,
  previewNeedsConfirm,
  previewRemovesFiles,
  toStorageDto,
  type StorageFormValues,
} from './storage-form';

const T = UI_MESSAGES.system.storage;

const validateSettings = zodFormValidator(storageSettingsSchema);

/**
 * Вкладка «Хранение» раздела «Система» (шаг 238, ADR-0047, п. 4, 12, 20).
 * Видна с `system.view`; без `system.storage` — только смотреть: поля
 * неактивны, кнопок переноса и сохранения нет.
 */
export function StorageTab() {
  // Быстрое (сроки, карта, журнал) и медленное (обход папок с файлами) — двумя запросами (шаг 244):
  // вкладка не ждёт обхода, на месте его цифр — скелетоны.
  const overview = useQuery({ queryKey: queryKeys.storage.overview, queryFn: storageApi.overview });
  const files = useQuery({ queryKey: queryKeys.storage.files, queryFn: storageApi.files });
  // Задача — отдельным запросом: её будит транзитный storage.archiveProgress, а обход файлов обзора ему ни к чему.
  const job = useQuery({ queryKey: queryKeys.storage.job, queryFn: storageApi.job });

  if (overview.isPending) return <StorageTabSkeleton />;

  if (overview.isError) {
    return (
      <Alert color="red" title={UI_MESSAGES.common.noConnection}>
        <Button variant="default" size="xs" onClick={() => void overview.refetch()}>
          {UI_MESSAGES.common.retry}
        </Button>
      </Alert>
    );
  }

  return (
    <StorageScreen
      overview={overview.data}
      files={files.data}
      filesFailed={files.isError && files.data === undefined}
      onRetryFiles={() => void files.refetch()}
      job={job.data !== undefined ? job.data : overview.data.job}
    />
  );
}

/** Первая загрузка (доли секунды): раскладка вкладки скелетами, а не спиннер посреди пустоты. */
function StorageTabSkeleton() {
  return (
    <Stack gap="lg" aria-busy>
      <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="lg">
        <Skeleton height={420} radius="lg" />
        <Skeleton height={420} radius="lg" />
      </SimpleGrid>
      <Skeleton height={330} radius="lg" />
    </Stack>
  );
}

type PendingSave = { dto: StorageSettingsValues; preview: StoragePreview };

function StorageScreen({
  overview,
  files,
  filesFailed,
  onRetryFiles,
  job,
}: {
  overview: StorageOverview;
  files: StorageFilesOverview | undefined;
  filesFailed: boolean;
  onRetryFiles: () => void;
  job: ArchiveJob | null;
}) {
  const queryClient = useQueryClient();
  const canManage = usePermission('system.storage');
  const [pending, setPending] = useState<PendingSave | null>(null);
  useArchiveJobDoneNotice(job);

  const form = useForm<StorageFormValues>({
    initialValues: formValuesOf(overview.settings),
    validate: (values) => validateSettings(toStorageDto(values)),
  });

  // Сроки поменял другой оператор (storage.settingsChanged → обзор перечитан): несохранённую правку не трогаем.
  const { updatedAt } = overview.settings;
  useEffect(() => {
    if (form.isDirty()) return;
    const values = formValuesOf(overview.settings);
    form.setInitialValues(values);
    form.setValues(values);
    form.resetDirty(values);
    // Только при новой версии строки сроков, а не на каждый перечитанный обзор.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [updatedAt]);

  const save = useMutation({
    mutationFn: (dto: StorageSettingsValues) => storageApi.saveSettings(dto),
    onSuccess: (settings) => {
      const values = formValuesOf(settings);
      form.setInitialValues(values);
      form.setValues(values);
      form.resetDirty(values);
      setPending(null);
      notify.success(T.saved);
      void queryClient.invalidateQueries({ queryKey: queryKeys.storage.all });
    },
    onError: (error) => {
      setPending(null);
      if (!applyServerFieldErrors(form, error)) notify.error(error);
    },
  });

  // Перед PUT — что удалят и перенесут новые сроки (ADR-0047, п. 4); нечего — сохраняется сразу.
  const preview = useMutation({
    mutationFn: (dto: StorageSettingsValues) => storageApi.preview(dto),
    onSuccess: (result, dto) => {
      if (previewNeedsConfirm(result)) setPending({ dto, preview: result });
      else save.mutate(dto);
    },
    onError: (error) => {
      if (!applyServerFieldErrors(form, error)) notify.error(error);
    },
  });

  const dirty = form.isDirty();
  // Прогноз под введённые сроки — ещё до «Сохранить» (шаг 243).
  const draft = draftSettings(form.values, overview.settings);
  const busy = preview.isPending || save.isPending;

  return (
    <form onSubmit={form.onSubmit((values) => preview.mutate(toStorageDto(values)), revealFormErrors)}>
      <Stack gap="lg">
        <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="lg">
          <DiskUsageCard overview={overview} files={files} filesFailed={filesFailed} settings={draft} draft={dirty} />
          <JournalCard overview={overview} job={job} form={form} canManage={canManage} />
        </SimpleGrid>
        <FilesCard
          files={files}
          filesFailed={filesFailed}
          onRetryFiles={onRetryFiles}
          form={form}
          settings={draft}
          canManage={canManage}
        />

        <PermissionGate permission="system.storage">
          <Group justify="flex-end" gap="sm">
            <Button variant="subtle" disabled={!dirty || busy} onClick={() => form.reset()}>
              {T.reset}
            </Button>
            <Button type="submit" disabled={!dirty} loading={busy}>
              {UI_MESSAGES.common.save}
            </Button>
          </Group>
        </PermissionGate>
      </Stack>

      {pending && (
        <SaveConfirmModal
          pending={pending}
          loading={save.isPending}
          onConfirm={() => save.mutate(pending.dto)}
          onClose={() => setPending(null)}
        />
      )}
    </form>
  );
}

/**
 * Подтверждение сохранения со списком последствий. Удаляются файлы — красная
 * «Удалить и сохранить» и «Удалённые файлы не восстановить»; только перенос в
 * архив — обычная «Сохранить»: его можно вернуть.
 */
function SaveConfirmModal({
  pending,
  loading,
  onConfirm,
  onClose,
}: {
  pending: PendingSave;
  loading: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { preview } = pending;
  const removes = previewRemovesFiles(preview);
  const lines: string[] = [];
  for (const store of STORAGE_FILE_STORES) {
    const item = preview.files[store];
    if (item !== null && item.files > 0) lines.push(T.removeFilesSummary(store, item.files, item.bytes, item.fromDay, item.toDay));
  }
  const archive = preview.archive;
  const firstMonth = archive?.months[0];
  const lastMonth = archive?.months.at(-1);
  if (archive && firstMonth !== undefined && lastMonth !== undefined) {
    lines.push(T.autoArchiveSummary(archive.months.length, firstMonth, lastMonth, archive.estimatedRows));
  }

  return (
    <Modal opened onClose={onClose} title={T.confirmTitle}>
      <Stack gap="md">
        <List size="sm" spacing={6}>
          {lines.map((line) => (
            <List.Item key={line}>{line}</List.Item>
          ))}
        </List>
        {removes && (
          <Text size="sm" c="red">
            {T.removeWarning}
          </Text>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {UI_MESSAGES.common.cancel}
          </Button>
          <Button color={removes ? 'red' : undefined} loading={loading} onClick={onConfirm}>
            {removes ? T.removeAndSave : UI_MESSAGES.common.save}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/**
 * «Готово» — уведомлением, когда на глазах у оператора задача из «идёт»
 * перешла в «готово». Задача, завершившаяся до открытия вкладки, не всплывает.
 */
function useArchiveJobDoneNotice(job: ArchiveJob | null): void {
  const seen = useRef<{ id: string; status: ArchiveJob['status'] } | null>(null);
  useEffect(() => {
    const previous = seen.current;
    seen.current = job === null ? null : { id: job.id, status: job.status };
    if (job === null || job.status !== 'done') return;
    if (previous?.id === job.id && previous.status === 'running') notify.success(T.jobDone(job.kind, job.months.length));
  }, [job]);
}
