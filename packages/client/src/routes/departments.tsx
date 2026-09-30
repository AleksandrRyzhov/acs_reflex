import { Alert, Card, Button, Center, Loader, Modal, Stack } from '@mantine/core';
import { UI_MESSAGES, type DepartmentItem } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { departmentsApi } from '../api/departments';
import { personasApi } from '../api/personas';
import { ConfirmModal } from '../components/common/ConfirmModal';
import { GatedButton } from '../components/common/GatedButton';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { DepartmentForm } from '../components/departments/DepartmentForm';
import { DepartmentTree } from '../components/departments/DepartmentTree';
import { MoveDepartmentModal } from '../components/departments/MoveDepartmentModal';
import { PermissionGate } from '../components/PermissionGate';
import { usePermission } from '../hooks/usePermission';
import { notify } from '../lib/notify';
import { queryKeys } from '../lib/query-keys';
import { EmptyBlock } from '../components/common/EmptyBlock';
import { IconSitemap } from '../components/icons';
import { rootRoute } from './root';

type EditingState = { mode: 'create'; parentId: string | null } | { mode: 'rename'; item: DepartmentItem } | null;

/** Экран подразделений (шаг 50) — дерево со сборкой мышью и без неё. */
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
  const [moving, setMoving] = useState<DepartmentItem | null>(null);
  const [deleting, setDeleting] = useState<DepartmentItem | null>(null);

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
          <GatedButton
            permission="departments.manage"
            onClick={() => setEditing({ mode: 'create', parentId: null })}
          >
            {UI_MESSAGES.departments.create}
          </GatedButton>
        }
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
            items={departments.data}
            onAddChild={(parent) => setEditing({ mode: 'create', parentId: parent.id })}
            onRename={(item) => setEditing({ mode: 'rename', item })}
            onMove={(item) => setMoving(item)}
            onDelete={(item) => setDeleting(item)}
            personaDirectCounts={canViewPersonas ? departmentCounts.data : undefined}
          />
        </Card>
      )}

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

      <MoveDepartmentModal
        department={moving}
        items={departments.data ?? []}
        onClose={() => setMoving(null)}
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

export const departmentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/departments',
  component: () => (
    <PermissionGate permission="departments.view" fallback={<NoAccess />}>
      <DepartmentsPage />
    </PermissionGate>
  ),
});
