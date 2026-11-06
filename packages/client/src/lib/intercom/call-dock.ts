import type { IncomingCallView } from '@reflex/shared';

/** «Ответил(а) …» висит столько, потом карточка гаснет. */
export const ANSWERED_ELSEWHERE_MS = 3_000;
/** «Пропущенный вызов» висит столько; дальше — карточка на главной (шаг 217). */
export const MISSED_MS = 5_000;

/**
 * Карточка дока звонков (шаг 179). Сервер отдаёт только живые вызовы
 * (`GET /intercom/calls/mine`), а доку нужно ещё и то, что было: исчез
 * звонивший — «Пропущенный вызов», ответил другой — «Ответил(а) …» на 3 с.
 *
 * - `ringing` — звонит, можно ответить; `since` — начало звонка по часам браузера.
 * - `mine` — ответил я (в этой или другой вкладке): карточки нет, есть окно разговора.
 * - `taken` — ответил другой адресат или 409 на мой ответ; `until` — когда погаснуть.
 * - `missed` — звонил и пропал без ответа; `until` — когда погаснуть.
 */
export type DockEntry =
  | { readonly kind: 'ringing'; readonly view: IncomingCallView; readonly since: number }
  | { readonly kind: 'mine'; readonly view: IncomingCallView; readonly since: number }
  | { readonly kind: 'taken'; readonly view: IncomingCallView; readonly name: string; readonly until: number; readonly since: number }
  | { readonly kind: 'missed'; readonly view: IncomingCallView; readonly until: number; readonly since: number };

export type DockState = ReadonlyMap<string, DockEntry>;

/**
 * Новый ответ сервера → карточки. `declined` — вызовы, отклонённые мной: они
 * исчезают молча, без «Пропущенного». Порядок — как у сервера (старые первыми),
 * исчезнувшие остаются на своих местах до истечения.
 */
export function reconcileDock(
  previous: DockState,
  calls: readonly IncomingCallView[],
  meId: string,
  declined: ReadonlySet<string>,
  now: number,
): DockState {
  const next = new Map<string, DockEntry>();
  const live = new Set<string>();

  for (const view of calls) {
    if (declined.has(view.callId)) continue;
    live.add(view.callId);
    const before = previous.get(view.callId);
    const since = before?.since ?? now - view.ringingSeconds * 1_000;
    if (view.answeredBy?.id === meId) {
      next.set(view.callId, { kind: 'mine', view, since });
    } else if (view.answeredBy !== null) {
      // Таймер «Ответил(а)» не продлевается каждым кадром SSE: погасла — так и остаётся.
      const until = before?.kind === 'taken' ? before.until : now + ANSWERED_ELSEWHERE_MS;
      next.set(view.callId, { kind: 'taken', view, name: view.answeredBy.name, until, since });
    } else if (before?.kind === 'taken' && before.until > now) {
      // 409 на мой ответ пришёл раньше кадра SSE — держим «Ответил(а)», пока сервер не догонит.
      // Погасла, а вызов снова звонит (ответ другого сорвался, шаг 215) — снова звонок.
      next.set(view.callId, { ...before, view });
    } else {
      next.set(view.callId, { kind: 'ringing', view, since });
    }
  }

  for (const [callId, before] of previous) {
    if (live.has(callId) || declined.has(callId)) continue;
    if (before.kind === 'ringing') {
      next.set(callId, { kind: 'missed', view: before.view, until: now + MISSED_MS, since: before.since });
    } else if ((before.kind === 'taken' || before.kind === 'missed') && before.until > now) {
      next.set(callId, before);
    }
    // `mine` исчез — разговор кончился: окно закроется, карточка не нужна.
  }
  return next;
}

/** 409 `callAlreadyAnswered` на мой ответ: «Ответил(а) …» сразу, не дожидаясь SSE. */
export function markTaken(state: DockState, callId: string, name: string, now: number): DockState {
  const before = state.get(callId);
  if (!before) return state;
  const next = new Map(state);
  next.set(callId, { kind: 'taken', view: before.view, name, until: now + ANSWERED_ELSEWHERE_MS, since: before.since });
  return next;
}

/** Видна ли карточка сейчас: погасшие `taken` и `missed` — нет, `mine` — не карточка, а окно разговора. */
export function isCardVisible(entry: DockEntry, now: number): boolean {
  if (entry.kind === 'mine') return false;
  if (entry.kind === 'taken' || entry.kind === 'missed') return entry.until > now;
  return true;
}

/** Что рисовать сейчас, в порядке появления. */
export function visibleCards(state: DockState, now: number): DockEntry[] {
  return [...state.values()].filter((entry) => isCardVisible(entry, now));
}

/** Ближайший момент, когда что-то погаснет, — для одного таймера дока. */
export function nextExpiry(state: DockState, now: number): number | null {
  let soonest: number | null = null;
  for (const entry of state.values()) {
    if ((entry.kind === 'taken' || entry.kind === 'missed') && entry.until > now) {
      soonest = soonest === null ? entry.until : Math.min(soonest, entry.until);
    }
  }
  return soonest;
}

/** Убрать погасшие карточки, которых сервер больше не отдаёт (и «Ответил(а)» живого чужого разговора — нет: он ещё в ответе). */
export function pruneDock(state: DockState, now: number): DockState {
  let changed = false;
  const next = new Map<string, DockEntry>();
  for (const [callId, entry] of state) {
    if (entry.kind === 'missed' && entry.until <= now) {
      changed = true;
      continue;
    }
    next.set(callId, entry);
  }
  return changed ? next : state;
}
