import { Box, LoadingOverlay, Stack } from '@mantine/core';
import { useLocalStorage } from '@mantine/hooks';
import { buildDepartmentTree, type DepartmentItem, type DepartmentNode } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { departmentsApi } from '../../api/departments';
import { queryKeys } from '../../lib/query-keys';
import { canDropOnTarget, resolveMoveTarget } from './drop-target';
import { DepartmentTreeNode, type DropTarget } from './DepartmentTreeNode';
import { sumPersonaCounts, type PersonaCount } from './persona-counts';

export interface DepartmentTreeProps {
  items: readonly DepartmentItem[];
  onAddChild: (parent: DepartmentItem) => void;
  onRename: (item: DepartmentItem) => void;
  onMove: (item: DepartmentItem) => void;
  onDelete: (item: DepartmentItem) => void;
  /** Прямые счётчики сотрудников по подразделению (шаг 60) — только с правом personas.view, иначе не запрашиваются. */
  personaDirectCounts?: Record<string, number>;
}

const EXPANDED_STORAGE_KEY = 'reflex.departments.expanded';

/** По умолчанию раскрыты первые два уровня. */
function defaultExpanded(nodes: readonly DepartmentNode<DepartmentItem>[]): string[] {
  const ids: string[] = [];
  for (const node of nodes) {
    ids.push(node.item.id);
    for (const child of node.children) ids.push(child.item.id);
  }
  return ids;
}

/** Дерево подразделений с drag&drop (шаг 50). */
export function DepartmentTree({
  items,
  onAddChild,
  onRename,
  onMove,
  onDelete,
  personaDirectCounts,
}: DepartmentTreeProps) {
  const queryClient = useQueryClient();
  const tree = buildDepartmentTree(items);
  const personaCounts: Map<string, PersonaCount> | null = personaDirectCounts
    ? sumPersonaCounts(tree, personaDirectCounts)
    : null;

  const [expanded, setExpanded] = useLocalStorage<string[]>({
    key: EXPANDED_STORAGE_KEY,
    defaultValue: defaultExpanded(tree),
    getInitialValueInEffect: false,
  });
  const expandedSet = new Set(expanded);

  const [draggingId, setDraggingId] = useState<string | null>(null);

  const move = useMutation({
    mutationFn: (variables: { id: string; parentId: string | null; index: number }) =>
      departmentsApi.move(variables.id, { parentId: variables.parentId, index: variables.index }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.departments.all });
    },
  });

  function toggle(id: string) {
    setExpanded((current) =>
      current.includes(id) ? current.filter((existing) => existing !== id) : [...current, id],
    );
  }

  function handleDrop(dragId: string, target: DropTarget) {
    const dto = resolveMoveTarget(items, dragId, target.targetId, target.placement);
    move.mutate({ id: dragId, ...dto });
  }

  function renderNodes(nodes: readonly DepartmentNode<DepartmentItem>[], level: number) {
    return nodes.map((node) => (
      <DepartmentTreeNode
        key={node.item.id}
        node={node}
        level={level}
        expanded={expandedSet.has(node.item.id)}
        hasChildren={node.children.length > 0}
        onToggle={toggle}
        canDropOn={(targetId) => (draggingId ? canDropOnTarget(items, draggingId, targetId) : false)}
        draggingId={draggingId}
        onDragStart={setDraggingId}
        onDragEnd={() => setDraggingId(null)}
        onDrop={handleDrop}
        onAddChild={onAddChild}
        onRename={onRename}
        onMove={onMove}
        onDelete={onDelete}
        dragDisabled={move.isPending}
        personaCount={personaCounts?.get(node.item.id) ?? null}
      >
        {node.children.length > 0 && renderNodes(node.children, level + 1)}
      </DepartmentTreeNode>
    ));
  }

  return (
    <Box pos="relative">
      <LoadingOverlay visible={move.isPending} />
      <Stack gap={0}>{renderNodes(tree, 0)}</Stack>
    </Box>
  );
}
