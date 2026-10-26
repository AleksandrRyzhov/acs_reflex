import { ActionIcon, Badge, Group, Menu, Text, Tooltip } from '@mantine/core';
import { UI_MESSAGES, type DepartmentItem, type DepartmentNode } from '@reflex/shared';
import type { KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { usePermission } from '../../hooks/usePermission';
import {
  IconChevronRight,
  IconClock,
  IconDots,
  IconFolder,
  IconGripVertical,
  IconPencil,
  IconPlus,
  IconSitemap,
  IconTrash,
  IconUsers,
} from '../icons';
import type { MoveRefusal } from './move-draft';
import type { PersonaCount } from './persona-counts';

export type DropPlacement = 'before' | 'after' | 'inside';

export interface DropTarget {
  targetId: string;
  placement: DropPlacement;
}

/** Подсветка места броска на этой строке во время перетаскивания. */
export interface DropIndicator {
  placement: DropPlacement;
  refusal: MoveRefusal | null;
}

/** Обработчики режима массового редактирования. */
export interface DepartmentEditHandlers {
  onPointerDown: (event: PointerEvent<HTMLDivElement>, item: DepartmentItem) => void;
  onPointerMove: (event: PointerEvent<HTMLDivElement>) => void;
  onPointerUp: (event: PointerEvent<HTMLDivElement>) => void;
  onPointerCancel: (event: PointerEvent<HTMLDivElement>) => void;
  onHandleKeyDown: (event: KeyboardEvent<HTMLButtonElement>, item: DepartmentItem) => void;
}

/** Обработчики обычного режима — меню строки. */
export interface DepartmentViewHandlers {
  onAddChild: (parent: DepartmentItem) => void;
  onRename: (item: DepartmentItem) => void;
  onDelete: (item: DepartmentItem) => void;
  /** Шаг 152: шторка с графиком работы подразделения. */
  onWorkSchedule: (item: DepartmentItem) => void;
}

export interface DepartmentTreeNodeProps {
  node: DepartmentNode<DepartmentItem>;
  level: number;
  expanded: boolean;
  onToggle: (id: string) => void;
  /** Число сотрудников узла (шаг 60) — null, если у оператора нет personas.view. */
  personaCount: PersonaCount | null;
  /** Обычный режим: меню действий. */
  view?: DepartmentViewHandlers;
  /** Режим редактирования структуры: ручка, перетаскивание, клавиатура. */
  edit?: DepartmentEditHandlers & {
    dragging: boolean;
    moved: boolean;
    indicator: DropIndicator | null;
    keyboardHintId: string;
  };
  children?: ReactNode;
}

/**
 * Строка дерева подразделений (шаги 50, 60). Оформление — классы `rx-tree-*`
 * в styles/theme.css: направляющие вложенности, подсветка места броска.
 */
export function DepartmentTreeNode({
  node,
  level,
  expanded,
  onToggle,
  personaCount,
  view,
  edit,
  children,
}: DepartmentTreeNodeProps) {
  const canManage = usePermission('departments.manage');
  const canViewWorkTime = usePermission('workTime.view');
  const item = node.item;
  const hasChildren = node.children.length > 0;
  const isRoot = level === 0;

  return (
    <div className="rx-tree-node" data-root={isRoot || undefined}>
      <div
        className="rx-tree-row"
        data-dept-id={item.id}
        data-has-children={hasChildren || undefined}
        data-expanded={(hasChildren && expanded) || undefined}
        data-edit={edit ? true : undefined}
        data-dragging={edit?.dragging || undefined}
        data-moved={edit?.moved || undefined}
        data-drop={edit?.indicator?.placement}
        data-refused={edit?.indicator?.refusal ? true : undefined}
        onPointerDown={edit ? (event) => edit.onPointerDown(event, item) : undefined}
        onPointerMove={edit?.onPointerMove}
        onPointerUp={edit?.onPointerUp}
        onPointerCancel={edit?.onPointerCancel}
      >
        {hasChildren ? (
          <ActionIcon
            size="sm"
            className="rx-tree-toggle"
            data-expanded={expanded || undefined}
            aria-label={expanded ? UI_MESSAGES.departments.collapse : UI_MESSAGES.departments.expand}
            aria-expanded={expanded}
            onClick={() => onToggle(item.id)}
          >
            <IconChevronRight size={16} stroke={2} />
          </ActionIcon>
        ) : (
          <span className="rx-tree-toggle-spacer" />
        )}

        {/* Папка без плашки (ревизия 2026-10): плашка в каждой строке рябила; корневая — цветом акцента. */}
        <span className="rx-tree-folder" data-root={isRoot || undefined}>
          <IconFolder size={18} />
        </span>

        <Text className="rx-tree-name" fw={isRoot ? 600 : 500} size="sm" truncate>
          {item.name}
        </Text>

        {edit?.moved && (
          <Badge size="sm" color="brand" variant="light">
            {UI_MESSAGES.departments.restructureMoved}
          </Badge>
        )}

        <Group gap={6} wrap="nowrap" className="rx-tree-meta">
          {item.childCount > 0 && (
            <Tooltip label={UI_MESSAGES.departments.childCountHint(item.childCount)}>
              <Badge color="gray" variant="light" leftSection={<IconSitemap size={12} />}>
                {item.childCount}
              </Badge>
            </Tooltip>
          )}

          {personaCount !== null && personaCount.subtree > 0 && (
            <Tooltip label={UI_MESSAGES.departments.personaCountDirectHint(personaCount.direct)}>
              <Badge color="brand" variant="light" leftSection={<IconUsers size={12} />}>
                {personaCount.subtree}
              </Badge>
            </Tooltip>
          )}
        </Group>

        {/* Ручка — на месте меню «⋯» (в режиме редактирования его нет): ширина та же, строка не сдвигается. */}
        {edit && (
          <button
            type="button"
            className="rx-tree-handle"
            data-dept-handle={item.id}
            aria-label={UI_MESSAGES.departments.dragHandle(item.name)}
            aria-describedby={edit.keyboardHintId}
            onKeyDown={(event) => edit.onHandleKeyDown(event, item)}
          >
            <IconGripVertical size={16} />
          </button>
        )}

        {/* Меню есть, если доступно хоть что-то: правка структуры или график работы (шаг 152). */}
        {view && (canManage || canViewWorkTime) && (
          <Menu position="bottom-end" withinPortal>
            <Menu.Target>
              <ActionIcon aria-label={UI_MESSAGES.departments.menuActions} className="rx-tree-menu">
                <IconDots size={18} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              {canManage && (
                <>
                  <Menu.Item leftSection={<IconPlus size={16} />} onClick={() => view.onAddChild(item)}>
                    {UI_MESSAGES.departments.menuAddChild}
                  </Menu.Item>
                  <Menu.Item leftSection={<IconPencil size={16} />} onClick={() => view.onRename(item)}>
                    {UI_MESSAGES.departments.menuRename}
                  </Menu.Item>
                </>
              )}
              {/* Без права пункт виден, но неактивен с подсказкой — как GatedButton. */}
              <Tooltip label={UI_MESSAGES.common.noPermission} disabled={canViewWorkTime} position="left">
                <div>
                  <Menu.Item
                    leftSection={<IconClock size={16} />}
                    disabled={!canViewWorkTime}
                    onClick={() => view.onWorkSchedule(item)}
                  >
                    {UI_MESSAGES.departments.menuWorkSchedule}
                  </Menu.Item>
                </div>
              </Tooltip>
              {canManage && (
                <>
                  <Menu.Divider />
                  <Menu.Item color="red" leftSection={<IconTrash size={16} />} onClick={() => view.onDelete(item)}>
                    {UI_MESSAGES.departments.menuDelete}
                  </Menu.Item>
                </>
              )}
            </Menu.Dropdown>
          </Menu>
        )}
      </div>

      {hasChildren && expanded && <div className="rx-tree-children">{children}</div>}
    </div>
  );
}
