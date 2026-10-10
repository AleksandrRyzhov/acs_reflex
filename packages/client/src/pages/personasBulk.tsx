import { Alert, Button, Center, Group, Loader, Paper, Stack, Text, Title } from '@mantine/core';
import { UI_MESSAGES, type BulkPreview, type BulkPreviewDto } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createRoute, useNavigate } from '@tanstack/react-router';
import { useMemo, useRef, useState } from 'react';
import { ApiError } from '../api/client';
import { personasApi } from '../api/personas';
import { ConfirmModal } from '../components/common/ConfirmModal';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { BackToList } from '../components/personas/BackToList';
import { BulkConditionRows } from '../components/personas/bulk/BulkConditionRows';
import { BulkOperationFields } from '../components/personas/bulk/BulkOperationFields';
import { BulkPreviewResult } from '../components/personas/bulk/BulkPreviewResult';
import {
  INITIAL_OPERATION,
  buildPreviewRequest,
  explainConditions,
  newConditionRow,
  summarizeOperation,
  type ConditionRow,
  type OperationDraft,
} from '../components/personas/bulk/bulk-draft';
import { PermissionGate } from '../components/PermissionGate';
import { usePermission } from '../hooks/usePermission';
import { notify } from '../lib/notify';
import { queryKeys } from '../lib/query-keys';
import { rootRoute } from '../routes/root';

const T = UI_MESSAGES.personaBulk;

/** Предпросмотр вместе с запросом, по которому он построен: применяется именно этот запрос. */
interface ShownPreview {
  request: BulkPreviewDto;
  result: BulkPreview;
}

/**
 * Массовое изменение сотрудников (шаг 77): фраза «кого изменить — что
 * сделать», предпросмотр, применение.
 *
 * Отдельная страница, а не диалог: таблице предпросмотра нужна ширина,
 * а случайный Esc не должен терять собранную фразу. Отбор задаётся только
 * условиями здесь — фильтр и поиск списка на него не влияют.
 *
 * Состояние — useState, а не @mantine/form: строки условий добавляются
 * и удаляются, и у каждой свой набор полей.
 */
function PersonasBulkPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canDelete = usePermission('personas.delete');

  const reference = useQuery({
    queryKey: queryKeys.personas.reference,
    queryFn: () => personasApi.reference(),
  });

  // Ключи строк — счётчик, а не индекс массива (см. ConditionRow.key).
  const nextKey = useRef(1);
  const [rows, setRows] = useState<ConditionRow[]>(() => [newConditionRow(0)]);
  const [operation, setOperation] = useState<OperationDraft>(INITIAL_OPERATION);
  const [shown, setShown] = useState<ShownPreview | null>(null);
  const [confirming, setConfirming] = useState(false);

  const built = useMemo(() => buildPreviewRequest(rows, operation), [rows, operation]);
  const explanation = useMemo(() => explainConditions(rows, reference.data), [rows, reference.data]);

  // Предпросмотр устарел, если фразу поменяли после него: применять можно
  // только то, что оператор видел.
  const fresh = shown !== null && built.ok && JSON.stringify(built.request) === JSON.stringify(shown.request);

  const preview = useMutation({
    mutationFn: (request: BulkPreviewDto) => personasApi.bulkPreview(request),
    onSuccess: (result, request) => setShown({ request, result }),
  });

  const apply = useMutation({
    // Тело — сохранённый запрос предпросмотра и его today/fingerprint, а не текущие поля.
    mutationFn: ({ request, result }: ShownPreview) => {
      const { conditions, operation: saved } = request;
      const echo = { today: result.today, fingerprint: result.fingerprint };
      return saved.kind === 'delete'
        ? personasApi.bulkDelete({ conditions, ...echo })
        : personasApi.bulkUpdate({ conditions, operation: saved, ...echo });
    },
    onSuccess: ({ affectedCount }, { request }) => {
      notify.success(request.operation.kind === 'delete' ? T.deleted(affectedCount) : T.updated(affectedCount));
      queryClient.invalidateQueries({ queryKey: queryKeys.personas.all });
      void navigate({ to: '/personas' });
    },
  });

  function applyShown(target: ShownPreview) {
    apply.mutate(target, {
      // onError у вызова, а не у useMutation: так нотификацию с текстом сервера
      // по-прежнему покажет mutationCache (query-client.ts).
      onError: (error) => {
        setConfirming(false);
        // Данные изменились после предпросмотра — перестраиваем его по тому же
        // запросу, оператор увидит новые числа и решит заново.
        if (error instanceof ApiError && error.code === 'persona.bulkSelectionChanged') {
          preview.mutate(target.request);
        }
      },
    });
  }

  function changeRow(key: number, patch: Partial<ConditionRow>) {
    setRows((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  function addRow() {
    setRows((prev) => [...prev, newConditionRow(nextKey.current++)]);
  }

  function removeRow(key: number) {
    setRows((prev) => {
      const next = prev.filter((row) => row.key !== key);
      // Новая первая строка не связывается ни с чем — её связка всегда «И».
      return next.map((row, index) => (index === 0 && row.join !== 'and' ? { ...row, join: 'and' } : row));
    });
  }

  if (reference.isPending) {
    return (
      <Center py="xl">
        <Loader />
      </Center>
    );
  }

  if (reference.isError) {
    return (
      <Alert color="red" title={reference.error.message}>
        <Button variant="light" onClick={() => reference.refetch()}>
          {UI_MESSAGES.common.retry}
        </Button>
      </Alert>
    );
  }

  const shownIsDelete = shown?.request.operation.kind === 'delete';
  const summary = shown ? summarizeOperation(shown.request.operation, reference.data) : null;

  return (
    <Stack gap="md">
      <BackToList />
      <PageHeader title={T.title} />

      <Paper withBorder p="md">
        <Stack gap="sm">
          <Title order={4}>{T.whoTitle}</Title>
          <BulkConditionRows
            rows={rows}
            reference={reference.data}
            onChange={changeRow}
            onAdd={addRow}
            onRemove={removeRow}
          />
          {explanation && <Text fw={500}>{T.selectionExplanation(explanation)}</Text>}
        </Stack>
      </Paper>

      <Paper withBorder p="md">
        <Stack gap="sm">
          <Title order={4}>{T.whatTitle}</Title>
          <BulkOperationFields
            operation={operation}
            reference={reference.data}
            canDelete={canDelete}
            onChange={(patch) => setOperation((prev) => ({ ...prev, ...patch }))}
          />
        </Stack>
      </Paper>

      <Stack gap={4} align="flex-start">
        <Button
          disabled={!built.ok}
          loading={preview.isPending}
          onClick={() => built.ok && preview.mutate(built.request)}
        >
          {T.previewButton}
        </Button>
        {!built.ok && (
          <Text size="sm" c="dimmed">
            {built.hint}
          </Text>
        )}
      </Stack>

      {shown && !fresh && <Alert color="yellow">{T.stalePreview}</Alert>}

      {shown && fresh && (
        <Paper withBorder p="md">
          <Stack gap="md">
            <BulkPreviewResult preview={shown.result} isDelete={shownIsDelete} />
            {shown.result.affectedCount > 0 && (
              <Group>
                <Button
                  color={shownIsDelete ? 'red' : undefined}
                  disabled={shown.result.conflictCount > 0 || preview.isPending}
                  onClick={() => setConfirming(true)}
                >
                  {T.applyButton(shown.result.affectedCount)}
                </Button>
              </Group>
            )}
          </Stack>
        </Paper>
      )}

      <ConfirmModal
        opened={confirming && shown !== null && fresh}
        title={shownIsDelete ? T.confirmDeleteTitle : T.confirmTitle}
        message={
          shown
            ? shownIsDelete || !summary
              ? T.confirmDelete(shown.result.affectedCount)
              : T.confirmUpdate(T.operationSummary(summary), shown.result.affectedCount)
            : ''
        }
        confirmLabel={shownIsDelete ? T.confirmDeleteButton : T.confirmApply}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={apply.isPending}
        onConfirm={() => shown && applyShown(shown)}
        onClose={() => setConfirming(false)}
      />
    </Stack>
  );
}

/**
 * Статический сегмент `/personas/bulk` выигрывает у `/personas/$personaId`:
 * TanStack Router ранжирует пути по специфичности, а не по порядку в дереве.
 */
export const personasBulkRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/personas/bulk',
  component: () => (
    <PermissionGate permission="personas.bulk" fallback={<NoAccess />}>
      <PersonasBulkPage />
    </PermissionGate>
  ),
});
