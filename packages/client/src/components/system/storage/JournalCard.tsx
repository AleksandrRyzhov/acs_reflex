import { Alert, Button, Group, NumberInput, Progress, Stack, Switch, Text, Tooltip } from '@mantine/core';
import { STORAGE_LIMITS, UI_MESSAGES, type ArchiveJob, type StorageEventsUsage, type StorageOverview } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { storageApi } from '../../../api/storage';
import { queryKeys } from '../../../lib/query-keys';
import { PermissionGate } from '../../PermissionGate';
import { SectionCard } from '../../common/SectionCard';
import { IconAlertTriangle, IconHistory } from '../../icons';
import { ArchiveMonthModal, type ArchiveModalKind } from './ArchiveMonthModal';
import { autoArchiveBoundary, retryRequest } from './storage-months';
import type { StorageForm } from './storage-form';

const T = UI_MESSAGES.system.storage;
const AUTO = STORAGE_LIMITS.eventsArchiveAfterMonths;

export interface JournalCardProps {
  overview: StorageOverview;
  /** Последняя задача переноса: из `GET /storage/events-archive/job`, пока он не пришёл — из обзора. */
  job: ArchiveJob | null;
  form: StorageForm;
  canManage: boolean;
}

/**
 * Журнал событий и архив (шаг 238, ADR-0047, п. 11–15, 20): что где лежит,
 * автоархив (поля общей формы сроков), перенос и возврат месяцев, ход задачи.
 */
export function JournalCard({ overview, job, form, canManage }: JournalCardProps) {
  const [modal, setModal] = useState<ArchiveModalKind | null>(null);
  const running = job?.status === 'running';
  const { values } = form;
  const months = typeof values.eventsArchiveAfterMonths === 'number' ? values.eventsArchiveAfterMonths : null;
  const monthsValid = months !== null && months >= AUTO.min && months <= AUTO.max;

  return (
    <SectionCard
      title={T.journalTitle}
      icon={<IconHistory size={16} />}
      aside={
        !running && (
          <PermissionGate permission="system.storage">
            <Group gap="xs">
              <Button variant="default" size="xs" onClick={() => setModal('archive')}>
                {T.archiveAction}
              </Button>
              <Button variant="default" size="xs" onClick={() => setModal('restore')}>
                {T.restoreAction}
              </Button>
            </Group>
          </PermissionGate>
        )
      }
    >
      <Stack gap="md">
        <Stack gap="xs">
          <JournalFact label={T.journalLive} usage={overview.database.events} live />
          <JournalFact label={T.journalArchive} usage={overview.database.archive} live={false} />
        </Stack>

        {job && <ArchiveJobState job={job} />}

        <Stack gap="xs">
          <Switch
            label={T.autoArchive}
            disabled={!canManage}
            {...form.getInputProps('eventsArchiveEnabled', { type: 'checkbox' })}
          />
          <NumberInput
            label={T.autoArchiveAfter}
            maw={200}
            min={AUTO.min}
            max={AUTO.max}
            allowDecimal={false}
            allowNegative={false}
            disabled={!canManage || !values.eventsArchiveEnabled}
            {...form.getInputProps('eventsArchiveAfterMonths')}
          />
          <Text size="xs" c="dimmed">
            {values.eventsArchiveEnabled
              ? monthsValid
                ? T.autoArchiveNow(autoArchiveBoundary(months))
                : null
              : T.autoArchiveOff}
          </Text>
        </Stack>
      </Stack>

      {modal && <ArchiveMonthModal kind={modal} overview={overview} onClose={() => setModal(null)} />}
    </SectionCard>
  );
}

/** «Оперативный журнал — с марта 2023 · ≈ 4,1 млн событий · 2,3 ГБ»; подпись мелко над значением. */
function JournalFact({ label, usage, live }: { label: string; usage: StorageEventsUsage | null; live: boolean }) {
  const empty = usage === null || usage.oldestMonth === null || usage.newestMonth === null;
  return (
    <Stack gap={2}>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      {empty ? (
        <Text size="sm">{live ? T.journalEmpty : T.archiveEmpty}</Text>
      ) : (
        <Group gap={6} wrap="wrap">
          <Text size="sm">{live ? T.sinceMonth(usage.oldestMonth!) : T.monthRange(usage.oldestMonth!, usage.newestMonth!)}</Text>
          <Text size="sm" c="dimmed">
            ·
          </Text>
          <Tooltip label={T.estimateHint} multiline w={260} events={{ hover: true, focus: true, touch: true }}>
            {/* Пунктир — «наведи, есть пояснение», а не ссылка. */}
            <Text size="sm" td="underline" tabIndex={0} style={{ textDecorationStyle: 'dotted', cursor: 'help' }}>
              {live ? T.estimatedEvents(usage.estimatedRows) : T.estimatedShort(usage.estimatedRows)}
            </Text>
          </Tooltip>
          <Text size="sm" c="dimmed">
            ·
          </Text>
          <Text size="sm">{T.bytes(usage.bytes)}</Text>
        </Group>
      )}
    </Stack>
  );
}

/**
 * Ход задачи: идёт — полоса и месяц; сбой — красная плашка с причиной от
 * сервера и «Повторить» (тот же запрос). Готовая задача здесь не видна: о ней
 * сообщает уведомление (`useArchiveJobDoneNotice`).
 */
function ArchiveJobState({ job }: { job: ArchiveJob }) {
  const queryClient = useQueryClient();
  const [dismissed, setDismissed] = useState<string | null>(null);
  const retry = useMutation({
    mutationFn: () => {
      const request = retryRequest(job);
      if (request === null) throw new Error('Archive job without months');
      return request.kind === 'archive' ? storageApi.archive(request.dto) : storageApi.restore(request.dto);
    },
    onSuccess: (started) => {
      // Ответ запуска — сразу в кэш задачи: короткая задача может кончиться раньше перечитывания,
      // и уведомление «готово» не узнало бы, что она шла.
      queryClient.setQueryData(queryKeys.storage.job, started);
      void queryClient.invalidateQueries({ queryKey: queryKeys.storage.all });
    },
  });

  if (job.status === 'running') {
    const total = job.months.length;
    return (
      <Stack gap={6}>
        <Text size="sm">
          {job.current === null ? T.jobStarting(job.kind) : T.jobProgress(job.kind, job.current, job.done + 1, total)}
        </Text>
        <Progress value={total > 0 ? (job.done / total) * 100 : 0} color="blue" animated aria-label={T.jobStarting(job.kind)} />
      </Stack>
    );
  }

  if (job.status !== 'failed' || dismissed === job.id) return null;
  return (
    <Alert
      color="red"
      variant="light"
      icon={<IconAlertTriangle size={18} />}
      title={T.jobFailedTitle(job.kind)}
      withCloseButton
      closeButtonLabel={T.dismissJobError}
      onClose={() => setDismissed(job.id)}
    >
      <Stack gap="xs" align="flex-start">
        <Text size="sm">{job.error?.message}</Text>
        {job.done > 0 && (
          <Text size="sm" c="dimmed">
            {T.jobFailedDone(job.done, job.months.length)}
          </Text>
        )}
        <PermissionGate permission="system.storage">
          <Button variant="default" size="xs" loading={retry.isPending} onClick={() => retry.mutate()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </PermissionGate>
      </Stack>
    </Alert>
  );
}
