import { Alert, Card, Button, Center, Drawer, Loader, Modal, Stack, Text } from '@mantine/core';
import { UI_MESSAGES, type DepartmentItem } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { departmentsApi } from '../api/departments';
import { personasApi } from '../api/personas';
import { ConfirmModal } from '../components/common/ConfirmModal';
import { GatedButton } from '../components/common/GatedButton';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { DepartmentForm } from '../components/departments/DepartmentForm';
import { DepartmentTree } from '../components/departments/DepartmentTree';
import { RestructureBar } from '../components/departments/RestructureBar';
import { useDepartmentRestructure } from '../components/departments/useDepartmentRestructure';
import { PermissionGate } from '../components/PermissionGate';
import { WorkScheduleAssignment } from '../components/work-time/WorkScheduleAssignment';
import { usePermission } from '../hooks/usePermission';
import { notify } from '../lib/notify';
import { queryKeys } from '../lib/query-keys';
import { EmptyBlock } from '../components/common/EmptyBlock';
import { IconArrowsMove, IconPlus, IconSitemap } from '../components/icons';

type EditingState = { mode: 'create'; parentId: string | null } | { mode: 'rename'; item: DepartmentItem } | null;

/** Экран подразделений (шаг 50) — дерево и массовое редактирование структуры. */
function DepartmentsPage() {
  const queryClient = useQueryClient();
  const canViewPersonas = usePermission('personas.view');

  const departments = useQuery({
    queryKey: queryKeys.departments.all,
    queryFn: () => departmentsApi.list(),
  });

  // Без personas.view запрос не делается вовсе (задание шага 60) — счётчики
  // просто не показываются, а не остаются пустыми после отказа сервера.
  const departmentCounts = useQuery({
    queryKey: queryKeys.personas.departmentCounts,
    queryFn: () => personasApi.departmentCounts(),
    enabled: canViewPersonas,
  });

  const [editing, setEditing] = useState<EditingState>(null);
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const [deleting, setDeleting] = useState<DepartmentItem | null>(null);
  const [scheduleOf, setScheduleOf] = useState<DepartmentItem | null>(null);

  const restructure = useDepartmentRestructure(departments.data);
  const dirty = restructure.changes > 0 && !restructure.saving;

  // Уход со страницы с несохранёнными перемещениями — спросить; закрытие вкладки — браузерное предупреждение.
  const leave = useBlocker({
    shouldBlockFn: () => dirty,
    enableBeforeUnload: () => dirty,
    disabled: !dirty,
    withResolver: true,
  });

  // Ctrl+Z / ⌘Z — отменить последний шаг (кроме полей ввода: там это их собственная отмена).
  useEffect(() => {
    if (!restructure.active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, [contenteditable="true"]')) return;
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        restructure.undo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [restructure.active, restructure.undo]);

  function cancelRestructure() {
    if (restructure.changes > 0) setConfirmingDiscard(true);
    else restructure.discard();
  }

  const remove = useMutation({
    mutationFn: (id: string) => departmentsApi.remove(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.departments.all });
      notify.success(UI_MESSAGES.departments.deleted);
      setDeleting(null);
    },
  });

  return (
    <Stack gap="md">
      <PageHeader
        title={UI_MESSAGES.departments.title}
        actions={
          // Кнопки не исчезают в режиме редактирования: заголовок не меняет
          // высоту, и дерево под ним не прыгает (управление — в плавающей панели).
          <>
            <GatedButton
              permission="departments.manage"
              variant={restructure.active ? 'light' : 'default'}
              aria-pressed={restructure.active}
              leftSection={<IconArrowsMove size={16} />}
              disabled={!departments.isSuccess || departments.data.length < 2 || restructure.saving}
              onClick={restructure.active ? cancelRestructure : restructure.start}
            >
              {UI_MESSAGES.departments.restructure}
            </GatedButton>
            <GatedButton
              permission="departments.manage"
              leftSection={<IconPlus size={16} />}
              disabled={restructure.active}
              onClick={() => setEditing({ mode: 'create', parentId: null })}
            >
              {UI_MESSAGES.departments.create}
            </GatedButton>
          </>
        }
      />

      <RestructureBar
        opened={restructure.active}
        changes={restructure.changes}
        stale={restructure.stale}
        saving={restructure.saving}
        progress={restructure.progress}
        onUndo={restructure.undo}
        onCancel={cancelRestructure}
        onSave={restructure.save}
        onRestart={restructure.restart}
      />

      {departments.isPending && (
        <Center py="xl">
          <Loader />
        </Center>
      )}

      {departments.isError && (
        <Alert color="red" title={departments.error.message}>
          <Button variant="light" onClick={() => departments.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {departments.isSuccess && departments.data.length === 0 && (
        <EmptyBlock
          icon={<IconSitemap size={22} />}
          title={UI_MESSAGES.departments.empty}
          action={
            <GatedButton
              permission="departments.manage"
              onClick={() => setEditing({ mode: 'create', parentId: null })}
            >
              {UI_MESSAGES.departments.create}
            </GatedButton>
          }
        />
      )}

      {departments.isSuccess && departments.data.length > 0 && (
        <Card padding="xs">
          <DepartmentTree
            items={restructure.draft ?? departments.data}
            personaDirectCounts={canViewPersonas ? departmentCounts.data : undefined}
            view={
              restructure.active
                ? undefined
                : {
                    onAddChild: (parent) => setEditing({ mode: 'create', parentId: parent.id }),
                    onRename: (item) => setEditing({ mode: 'rename', item }),
                    onDelete: (item) => setDeleting(item),
                    onWorkSchedule: (item) => setScheduleOf(item),
                  }
            }
            edit={
              restructure.active && !restructure.saving
                ? { onMove: restructure.push, movedIds: restructure.movedIds }
                : undefined
            }
          />
        </Card>
      )}

      {restructure.active && <div className="rx-floating-bar-spacer" />}

      <Modal
        opened={editing !== null}
        onClose={() => setEditing(null)}
        title={
          editing?.mode === 'rename'
            ? UI_MESSAGES.departments.editTitle
            : editing?.parentId
              ? UI_MESSAGES.departments.createChildTitle
              : UI_MESSAGES.departments.createTitle
        }
      >
        {editing?.mode === 'create' && (
          <DepartmentForm parentId={editing.parentId} onSuccess={() => setEditing(null)} />
        )}
        {editing?.mode === 'rename' && (
          <DepartmentForm department={editing.item} onSuccess={() => setEditing(null)} />
        )}
      </Modal>

      {/* График работы подразделения (шаг 152): содержимое монтируется только в открытой шторке. */}
      <Drawer
        opened={scheduleOf !== null}
        onClose={() => setScheduleOf(null)}
        position="right"
        size="md"
        title={
          <Stack gap={2}>
            <Text fw={600}>{scheduleOf?.name}</Text>
            <Text size="sm" c="dimmed">
              {UI_MESSAGES.workTime.assignment.drawerSubtitle}
            </Text>
          </Stack>
        }
      >
        {scheduleOf && <WorkScheduleAssignment owner={{ kind: 'department', id: scheduleOf.id }} />}
      </Drawer>

      <ConfirmModal
        opened={confirmingDiscard}
        title={UI_MESSAGES.departments.restructureDiscardTitle}
        message={UI_MESSAGES.departments.restructureDiscardMessage(restructure.changes)}
        confirmLabel={UI_MESSAGES.departments.restructureDiscardConfirm}
        cancelLabel={UI_MESSAGES.common.cancel}
        onConfirm={() => {
          setConfirmingDiscard(false);
          restructure.discard();
        }}
        onClose={() => setConfirmingDiscard(false)}
      />

      <ConfirmModal
        opened={leave.status === 'blocked'}
        title={UI_MESSAGES.departments.restructureLeaveTitle}
        message={UI_MESSAGES.departments.restructureLeaveMessage}
        confirmLabel={UI_MESSAGES.departments.restructureLeaveConfirm}
        cancelLabel={UI_MESSAGES.common.cancel}
        onConfirm={() => leave.proceed?.()}
        onClose={() => leave.reset?.()}
      />

      <ConfirmModal
        opened={deleting !== null}
        title={UI_MESSAGES.departments.confirmDeleteTitle}
        message={deleting ? UI_MESSAGES.departments.confirmDeleteMessage(deleting.name) : ''}
        confirmLabel={UI_MESSAGES.common.delete}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        onClose={() => setDeleting(null)}
      />
    </Stack>
  );
}

/** Компонент маршрута — грузится лениво (разбиение бандла, аудит 2026-10). */
export function DepartmentsRouteComponent() {
  return (
    <PermissionGate permission="departments.view" fallback={<NoAccess />}>
      <DepartmentsPage />
    </PermissionGate>
  );
}
