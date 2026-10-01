import { UI_MESSAGES, type DepartmentItem } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import { departmentsApi } from '../../api/departments';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { type DraftMove, applyMoves, changedIds, isNoopMove, structureSignature } from './move-draft';

interface Session {
  /** Структура на момент входа в режим — от неё считаются все шаги. */
  base: DepartmentItem[];
  signature: string;
  moves: DraftMove[];
}

const EMPTY_IDS: ReadonlySet<string> = new Set();

/**
 * Массовое редактирование структуры подразделений.
 *
 * Шаги копятся локально (черновик), «Сохранить» повторяет их по очереди
 * обычным `POST /departments/:id/move`: каждое перемещение проходит те же
 * проверки и пишет ту же запись журнала, что и одиночное. Отдельного
 * пакетного эндпоинта нет намеренно — см. move-draft.ts.
 */
export function useDepartmentRestructure(items: DepartmentItem[] | undefined) {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  const [progress, setProgress] = useState(0);
  const applied = useRef(0);

  const draft = useMemo(() => (session ? applyMoves(session.base, session.moves) : null), [session]);
  const movedIds = useMemo(
    () => (session && draft ? changedIds(session.base, draft, session.moves) : EMPTY_IDS),
    [session, draft],
  );

  const save = useMutation({
    mutationFn: async (moves: DraftMove[]) => {
      applied.current = 0;
      for (const move of moves) {
        await departmentsApi.move(move.id, { parentId: move.parentId, index: move.index });
        applied.current += 1;
        setProgress(applied.current);
      }
    },
    onSuccess: () => {
      notify.success(UI_MESSAGES.departments.restructureSaved);
    },
    onError: (error, moves) => {
      // Свой onError отключает общий показ ошибок в mutationCache — показываем сами.
      notify.error(error);
      if (applied.current > 0) notify.info(UI_MESSAGES.departments.restructurePartial(applied.current, moves.length));
    },
    onSettled: () => {
      setSession(null);
      setProgress(0);
      void queryClient.invalidateQueries({ queryKey: queryKeys.departments.all });
    },
  });

  // Пока сохраняем, сервер сам меняет структуру нашими же шагами — это не «чужие изменения».
  const stale =
    session !== null && !save.isPending && items !== undefined && structureSignature(items) !== session.signature;

  function start() {
    if (!items) return;
    setSession({ base: items, signature: structureSignature(items), moves: [] });
  }

  function push(move: DraftMove) {
    setSession((current) => {
      if (!current) return current;
      if (isNoopMove(applyMoves(current.base, current.moves), move)) return current;
      return { ...current, moves: [...current.moves, move] };
    });
  }

  function undo() {
    setSession((current) => (current ? { ...current, moves: current.moves.slice(0, -1) } : current));
  }

  function discard() {
    setSession(null);
  }

  return {
    active: session !== null,
    draft,
    movedIds,
    changes: session?.moves.length ?? 0,
    stale,
    saving: save.isPending,
    progress,
    start,
    push,
    undo,
    discard,
    /** Начать заново от свежей структуры (после чужих изменений). */
    restart: start,
    save: () => session && session.moves.length > 0 && save.mutate(session.moves),
  };
}
