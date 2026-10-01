import { Group, Portal, Text } from '@mantine/core';
import { useLocalStorage } from '@mantine/hooks';
import { UI_MESSAGES, buildDepartmentTree, type DepartmentItem, type DepartmentNode } from '@reflex/shared';
import { type KeyboardEvent, type PointerEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import { IconFolder } from '../icons';
import {
  type DepartmentViewHandlers,
  DepartmentTreeNode,
  type DropIndicator,
  type DropPlacement,
} from './DepartmentTreeNode';
import { type DraftMove, type KeyboardDirection, keyboardMove, moveForDrop, refuseMove } from './move-draft';
import { sumPersonaCounts, type PersonaCount } from './persona-counts';

export interface DepartmentTreeProps {
  items: readonly DepartmentItem[];
  /** Прямые счётчики сотрудников по подразделению (шаг 60) — только с правом personas.view, иначе не запрашиваются. */
  personaDirectCounts?: Record<string, number>;
  /** Обычный режим: меню строки. Без него дерево только для чтения. */
  view?: DepartmentViewHandlers;
  /**
   * Режим массового редактирования: узлы перетаскиваются (мышь, палец, стилус)
   * и двигаются с клавиатуры; каждый шаг уходит в `onMove`, а не на сервер.
   */
  edit?: {
    onMove: (move: DraftMove) => void;
    movedIds: ReadonlySet<string>;
  };
}

const EXPANDED_STORAGE_KEY = 'reflex.departments.expanded';

/** Сдвиг указателя, после которого нажатие считается перетаскиванием, а не кликом. */
const DRAG_THRESHOLD_PX = 5;
/** Сколько держать узел над свёрнутой веткой, чтобы она раскрылась. */
const AUTO_EXPAND_MS = 650;
/** Полоса у края окна, в которой страница прокручивается сама. */
const AUTO_SCROLL_EDGE_PX = 72;
const AUTO_SCROLL_MAX_STEP_PX = 18;

const KEY_DIRECTIONS: Record<string, KeyboardDirection> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowRight: 'indent',
  ArrowLeft: 'outdent',
};

interface PendingDrag {
  id: string;
  name: string;
  pointerId: number;
  startX: number;
  startY: number;
}

interface HoverTarget {
  targetId: string;
  indicator: DropIndicator;
  move: DraftMove;
}

interface ActiveDrag {
  id: string;
  name: string;
  x: number;
  y: number;
  hover: HoverTarget | null;
}

/** По умолчанию раскрыты первые два уровня. */
function defaultExpanded(nodes: readonly DepartmentNode<DepartmentItem>[]): string[] {
  const ids: string[] = [];
  for (const node of nodes) {
    ids.push(node.item.id);
    for (const child of node.children) ids.push(child.item.id);
  }
  return ids;
}

/**
 * Дерево подразделений (шаг 50).
 *
 * Перетаскивание — на Pointer Events, а не HTML5 drag&drop: так оно одинаково
 * работает мышью и пальцем (на планшете охраны HTML5 DnD не работает вовсе),
 * а с клавиатуры узлы двигаются стрелками на ручке.
 */
export function DepartmentTree({ items, personaDirectCounts, view, edit }: DepartmentTreeProps) {
  const tree = buildDepartmentTree(items);
  const personaCounts: Map<string, PersonaCount> | null = personaDirectCounts
    ? sumPersonaCounts(tree, personaDirectCounts)
    : null;
  const keyboardHintId = useId();

  const [expanded, setExpanded] = useLocalStorage<string[]>({
    key: EXPANDED_STORAGE_KEY,
    defaultValue: defaultExpanded(tree),
    getInitialValueInEffect: false,
  });
  const expandedSet = new Set(expanded);

  const expand = useCallback(
    (id: string) => setExpanded((current) => (current.includes(id) ? current : [...current, id])),
    [setExpanded],
  );

  function toggle(id: string) {
    setExpanded((current) =>
      current.includes(id) ? current.filter((existing) => existing !== id) : [...current, id],
    );
  }

  // ── Перетаскивание ──────────────────────────────────────────────────

  const pending = useRef<PendingDrag | null>(null);
  const [drag, setDrag] = useState<ActiveDrag | null>(null);
  // Последние данные — для обработчиков таймеров и прокрутки, живущих дольше рендера.
  const latest = useRef({ items, drag, expandedSet });
  latest.current = { items, drag, expandedSet };
  const autoExpand = useRef<{ id: string; timer: number } | null>(null);
  const focusAfterMove = useRef<string | null>(null);

  const hitTest = useCallback((x: number, y: number, dragId: string): HoverTarget | null => {
    const row = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-dept-id]');
    const targetId = row?.dataset.deptId;
    if (!row || !targetId || targetId === dragId) return null;

    const rect = row.getBoundingClientRect();
    const ratio = (y - rect.top) / rect.height;
    // У раскрытой ветки нижняя кромка визуально уже принадлежит её детям,
    // поэтому «после» у неё нет: всё ниже верхней полосы — «внутрь».
    const openBranch = row.dataset.expanded !== undefined;
    const placement: DropPlacement =
      ratio < 0.28 ? 'before' : !openBranch && ratio > 0.72 ? 'after' : 'inside';

    const move = moveForDrop(latest.current.items, dragId, targetId, placement);
    return { targetId, move, indicator: { placement, refusal: refuseMove(latest.current.items, move) } };
  }, []);

  const scheduleAutoExpand = useCallback(
    (hover: HoverTarget | null) => {
      const wanted =
        hover &&
        hover.indicator.placement === 'inside' &&
        !hover.indicator.refusal &&
        !latest.current.expandedSet.has(hover.targetId)
          ? hover.targetId
          : null;
      if (autoExpand.current?.id === wanted) return;
      if (autoExpand.current) window.clearTimeout(autoExpand.current.timer);
      autoExpand.current = wanted
        ? { id: wanted, timer: window.setTimeout(() => expand(wanted), AUTO_EXPAND_MS) }
        : null;
    },
    [expand],
  );

  const updateDrag = useCallback(
    (x: number, y: number) => {
      setDrag((current) => {
        if (!current) return current;
        const hover = hitTest(x, y, current.id);
        scheduleAutoExpand(hover);
        return { ...current, x, y, hover };
      });
    },
    [hitTest, scheduleAutoExpand],
  );

  const endDrag = useCallback(() => {
    pending.current = null;
    if (autoExpand.current) window.clearTimeout(autoExpand.current.timer);
    autoExpand.current = null;
    setDrag(null);
  }, []);

  function handlePointerDown(event: PointerEvent<HTMLDivElement>, item: DepartmentItem) {
    if (!edit || event.button !== 0) return;
    const target = event.target as HTMLElement;
    const onHandle = target.closest('.rx-tree-handle') !== null;
    // Кнопка раскрытия ветки остаётся кнопкой.
    if (!onHandle && target.closest('button')) return;
    // Пальцем тянут только за ручку — по остальной строке палец листает страницу.
    if (event.pointerType !== 'mouse' && !onHandle) return;

    pending.current = {
      id: item.id,
      name: item.name,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    const start = pending.current;
    if (!start || start.pointerId !== event.pointerId) return;

    if (!latest.current.drag) {
      const distance = Math.hypot(event.clientX - start.startX, event.clientY - start.startY);
      if (distance < DRAG_THRESHOLD_PX) return;
      window.getSelection()?.removeAllRanges();
      setDrag({ id: start.id, name: start.name, x: event.clientX, y: event.clientY, hover: null });
    }
    updateDrag(event.clientX, event.clientY);
  }

  function handlePointerUp(event: PointerEvent<HTMLDivElement>) {
    if (!pending.current || pending.current.pointerId !== event.pointerId) return;
    const hover = latest.current.drag?.hover;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    endDrag();
    if (edit && hover && !hover.indicator.refusal) {
      if (hover.indicator.placement === 'inside') expand(hover.targetId);
      edit.onMove(hover.move);
    }
  }

  // Esc отменяет перетаскивание; страница прокручивается, когда узел у края окна.
  useEffect(() => {
    if (!drag) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') endDrag();
    };
    let frame = 0;
    const scroll = () => {
      const current = latest.current.drag;
      if (current) {
        const { y } = current;
        const fromTop = y - AUTO_SCROLL_EDGE_PX;
        const fromBottom = window.innerHeight - AUTO_SCROLL_EDGE_PX - y;
        const step =
          fromTop < 0
            ? -Math.ceil((-fromTop / AUTO_SCROLL_EDGE_PX) * AUTO_SCROLL_MAX_STEP_PX)
            : fromBottom < 0
              ? Math.ceil((-fromBottom / AUTO_SCROLL_EDGE_PX) * AUTO_SCROLL_MAX_STEP_PX)
              : 0;
        if (step !== 0) {
          window.scrollBy(0, step);
          updateDrag(current.x, current.y);
        }
      }
      frame = requestAnimationFrame(scroll);
    };
    frame = requestAnimationFrame(scroll);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [drag !== null, endDrag, updateDrag]);

  // Выход из режима редактирования посреди перетаскивания — ничего не оставляем висеть.
  useEffect(() => {
    if (!edit) endDrag();
  }, [edit === undefined, endDrag]);

  // ── Клавиатура ──────────────────────────────────────────────────────

  function handleHandleKeyDown(event: KeyboardEvent<HTMLButtonElement>, item: DepartmentItem) {
    const direction = KEY_DIRECTIONS[event.key];
    if (!edit || !direction || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    const move = keyboardMove(items, item.id, direction);
    if (!move || refuseMove(items, move)) return;
    if (move.parentId !== null) expand(move.parentId);
    focusAfterMove.current = item.id;
    edit.onMove(move);
  }

  // Узел, сдвинутый с клавиатуры, перемонтируется под новым родителем —
  // возвращаем фокус на его ручку, чтобы можно было двигать дальше.
  useEffect(() => {
    const id = focusAfterMove.current;
    if (!id) return;
    focusAfterMove.current = null;
    document.querySelector<HTMLButtonElement>(`[data-dept-handle="${CSS.escape(id)}"]`)?.focus();
  });

  // ── Отрисовка ───────────────────────────────────────────────────────

  function renderNodes(nodes: readonly DepartmentNode<DepartmentItem>[], level: number) {
    return nodes.map((node) => (
      <DepartmentTreeNode
        key={node.item.id}
        node={node}
        level={level}
        expanded={expandedSet.has(node.item.id)}
        onToggle={toggle}
        personaCount={personaCounts?.get(node.item.id) ?? null}
        view={edit ? undefined : view}
        edit={
          edit && {
            dragging: drag?.id === node.item.id,
            moved: edit.movedIds.has(node.item.id),
            indicator: drag?.hover?.targetId === node.item.id ? drag.hover.indicator : null,
            keyboardHintId,
            onPointerDown: handlePointerDown,
            onPointerMove: handlePointerMove,
            onPointerUp: handlePointerUp,
            onPointerCancel: endDrag,
            onHandleKeyDown: handleHandleKeyDown,
          }
        }
      >
        {renderNodes(node.children, level + 1)}
      </DepartmentTreeNode>
    ));
  }

  const refusal = drag?.hover?.indicator.refusal;

  return (
    <div className="rx-tree" data-edit={edit ? true : undefined} data-dragging={drag ? true : undefined}>
      {renderNodes(tree, 0)}

      {edit && (
        <span id={keyboardHintId} hidden>
          {UI_MESSAGES.departments.restructureKeyboardHint}
        </span>
      )}

      {drag && (
        <Portal>
          <div
            className="rx-tree-ghost"
            data-refused={refusal ? true : undefined}
            style={{ transform: `translate(${drag.x + 14}px, ${drag.y + 10}px)` }}
          >
            <Group gap={8} wrap="nowrap">
              <IconFolder size={16} />
              <Text size="sm" fw={600} truncate>
                {drag.name}
              </Text>
            </Group>
            {refusal && (
              <Text size="xs" c="red" fw={500} mt={4}>
                {refusal === 'cycle'
                  ? UI_MESSAGES.departments.dropRefusedCycle
                  : UI_MESSAGES.departments.dropRefusedNameTaken}
              </Text>
            )}
          </div>
        </Portal>
      )}
    </div>
  );
}
