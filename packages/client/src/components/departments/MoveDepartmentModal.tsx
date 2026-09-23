import { Button, Group, Modal, Select, Stack } from '@mantine/core';
import {
  UI_MESSAGES,
  buildDepartmentTree,
  flattenDepartmentTree,
  type DepartmentItem,
} from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { departmentsApi } from '../../api/departments';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { canDropOnTarget } from './drop-target';

const ROOT_OPTION_VALUE = '__root__';

export interface MoveDepartmentModalProps {
  department: DepartmentItem | null;
  items: readonly DepartmentItem[];
  onClose: () => void;
}

/**
 * Перемещение подразделения без мыши (шаг 50): единственный способ на
 * планшете охраны, где HTML5 drag&drop не работает вовсе.
 */
export function MoveDepartmentModal({ department, items, onClose }: MoveDepartmentModalProps) {
  const queryClient = useQueryClient();
  const [target, setTarget] = useState<string | null>(null);

  const tree = buildDepartmentTree(items);
  const flat = flattenDepartmentTree(tree);

  const options = department
    ? [
        { value: ROOT_OPTION_VALUE, label: UI_MESSAGES.departments.moveToRoot },
        ...flat
          .filter(({ item }) => canDropOnTarget(items, department.id, item.id))
          .map(({ item, level }) => ({ value: item.id, label: item.name, level })),
      ]
    : [];

  const move = useMutation({
    mutationFn: (parentId: string | null) => {
      if (!department) throw new Error('No department selected');
      const siblingsCount = items.filter(
        (item) => item.parentId === parentId && item.id !== department.id,
      ).length;
      return departmentsApi.move(department.id, { parentId, index: siblingsCount });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.departments.all });
      notify.success(UI_MESSAGES.departments.moved);
      handleClose();
    },
  });

  function handleClose() {
    setTarget(null);
    onClose();
  }

  function handleSubmit() {
    if (target === null) return;
    move.mutate(target === ROOT_OPTION_VALUE ? null : target);
  }

  return (
    <Modal opened={department !== null} onClose={handleClose} title={UI_MESSAGES.departments.moveTitle}>
      <Stack gap="md">
        <Select
          label={UI_MESSAGES.departments.moveTarget}
          data={options}
          value={target}
          onChange={setTarget}
          searchable
          renderOption={({ option }) => {
            const level = (option as { level?: number }).level ?? 0;
            return <span style={{ paddingLeft: level * 16 }}>{option.label}</span>;
          }}
          comboboxProps={{ withinPortal: true }}
        />

        <Group justify="flex-end" mt="xs">
          <Button variant="default" onClick={handleClose}>
            {UI_MESSAGES.common.cancel}
          </Button>
          <Button onClick={handleSubmit} loading={move.isPending} disabled={target === null}>
            {UI_MESSAGES.departments.moveSubmit}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
