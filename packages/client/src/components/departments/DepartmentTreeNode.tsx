import { ActionIcon, Badge, Box, Group, Menu, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { UI_MESSAGES, type DepartmentItem, type DepartmentNode } from '@reflex/shared';
import { type DragEvent, type ReactNode, useState } from 'react';
import { usePermission } from '../../hooks/usePermission';
import type { PersonaCount } from './persona-counts';

/** Данные, которые `dataTransfer` переносит между узлами дерева. */
export const DEPARTMENT_DRAG_MIME = 'application/x-reflex-department';

export type DropPlacement = 'before' | 'after' | 'inside';

export interface DropTarget {
  targetId: string;
  placement: DropPlacement;
}

export interface DepartmentTreeNodeProps {
  node: DepartmentNode<DepartmentItem>;
  level: number;
  expanded: boolean;
  hasChildren: boolean;
  onToggle: (id: string) => void;
  /** Можно ли бросить перетаскиваемый узел на этот (не сам себе и не в своё поддерево). */
  canDropOn: (targetId: string) => boolean;
  draggingId: string | null;
  onDragStart: (id: string) => void;
  onDragEnd: () => void;
  onDrop: (dragId: string, target: DropTarget) => void;
  onAddChild: (parent: DepartmentItem) => void;
  onRename: (item: DepartmentItem) => void;
  onMove: (item: DepartmentItem) => void;
  onDelete: (item: DepartmentItem) => void;
  dragDisabled: boolean;
  /** Число сотрудников узла (шаг 60) — null, если у оператора нет personas.view. */
  personaCount: PersonaCount | null;
  children?: ReactNode;
}

const ROW_INDENT_PX = 24;
const TOGGLE_WIDTH_PX = 20;

/** Строка узла дерева подразделений (шаг 50) — раскрытие, drag&drop, меню действий. */
export function DepartmentTreeNode({
  node,
  level,
  expanded,
  hasChildren,
  onToggle,
  canDropOn,
  draggingId,
  onDragStart,
  onDragEnd,
  onDrop,
  onAddChild,
  onRename,
  onMove,
  onDelete,
  dragDisabled,
  personaCount,
  children,
}: DepartmentTreeNodeProps) {
  const canManage = usePermission('departments.manage');
  const [dropPlacement, setDropPlacement] = useState<DropPlacement | null>(null);
  const item = node.item;

  const canBeDropTarget = draggingId !== null && draggingId !== item.id && canDropOn(item.id);

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    if (!canBeDropTarget) {
      event.dataTransfer.dropEffect = 'none';
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';

    const rect = event.currentTarget.getBoundingClientRect();
    const offsetY = event.clientY - rect.top;
    const ratio = offsetY / rect.height;
    const placement: DropPlacement = ratio < 0.25 ? 'before' : ratio > 0.75 ? 'after' : 'inside';
    setDropPlacement(placement);
  }

  function handleDragLeave() {
    setDropPlacement(null);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDropPlacement(null);
    const dragId = event.dataTransfer.getData(DEPARTMENT_DRAG_MIME);
    if (!dragId || !canBeDropTarget || !dropPlacement) return;
    onDrop(dragId, { targetId: item.id, placement: dropPlacement });
  }

  return (
    <Box>
      <Box
        draggable={canManage && !dragDisabled}
        onDragStart={(event) => {
          event.dataTransfer.setData(DEPARTMENT_DRAG_MIME, item.id);
          event.dataTransfer.effectAllowed = 'move';
          onDragStart(item.id);
        }}
        onDragEnd={onDragEnd}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        style={{
          paddingLeft: level * ROW_INDENT_PX,
          borderTop: dropPlacement === 'before' ? '2px solid var(--mantine-color-blue-6)' : '2px solid transparent',
          borderBottom: dropPlacement === 'after' ? '2px solid var(--mantine-color-blue-6)' : '2px solid transparent',
          backgroundColor: dropPlacement === 'inside' ? 'var(--mantine-color-blue-0)' : undefined,
        }}
      >
        <Group gap="xs" py={4} wrap="nowrap">
          {hasChildren ? (
            <UnstyledButton onClick={() => onToggle(item.id)} w={TOGGLE_WIDTH_PX}>
              <Text ta="center">{expanded ? '▾' : '▸'}</Text>
            </UnstyledButton>
          ) : (
            <Box w={TOGGLE_WIDTH_PX} />
          )}

          <Text style={{ flex: 1 }}>{item.name}</Text>

          {item.childCount > 0 && (
            <Badge variant="light" color="gray">
              {item.childCount}
            </Badge>
          )}

          {personaCount !== null && personaCount.subtree > 0 && (
            <Tooltip label={UI_MESSAGES.departments.personaCountDirectHint(personaCount.direct)}>
              <Badge variant="light" color="blue">
                {personaCount.subtree}
              </Badge>
            </Tooltip>
          )}

          {canManage && (
            <Menu position="bottom-end" withinPortal>
              <Menu.Target>
                <ActionIcon variant="subtle" color="gray">
                  <Text size="lg">⋮</Text>
                </ActionIcon>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Item onClick={() => onAddChild(item)}>{UI_MESSAGES.departments.menuAddChild}</Menu.Item>
                <Menu.Item onClick={() => onRename(item)}>{UI_MESSAGES.departments.menuRename}</Menu.Item>
                <Menu.Item onClick={() => onMove(item)}>{UI_MESSAGES.departments.menuMove}</Menu.Item>
                <Menu.Item color="red" onClick={() => onDelete(item)}>
                  {UI_MESSAGES.departments.menuDelete}
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          )}
        </Group>
      </Box>

      {expanded && children}
    </Box>
  );
}
