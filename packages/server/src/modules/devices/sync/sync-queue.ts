import type { DeviceSyncQueue } from '@reflex/shared';
import type { PersonaDivergence, TemplateDivergence } from './device-sync.repository';
import { planRound, type WritableParts } from './round-planner';

/** Everybody fits: the queue is the whole divergence, not one round of it. */
const UNBOUNDED = { maxOperations: Number.POSITIVE_INFINITY, faceUploadCost: 0 } as const;

/**
 * What differs between the system and the terminal, by the phases of a round
 * (step 118). Counted by the round's own planner with no budget — not by a
 * second copy of its rules: which part of a person is written, which template
 * can be retired, who waits after a refusal is decided in one place, and the
 * screen cannot show a queue the rounds would not work through.
 *
 * @param waiting who waits after a refusal (`waitingPersonas`): not in the phases.
 */
export function syncQueueOf(input: {
  readonly personas: readonly PersonaDivergence[];
  readonly templates: readonly TemplateDivergence[];
  readonly waiting: ReadonlySet<string>;
  readonly writable: WritableParts;
}): DeviceSyncQueue {
  const plan = planRound(
    { personas: input.personas, templates: input.templates, hot: [], backoff: input.waiting, writable: input.writable },
    UNBOUNDED,
  );
  // A face taken off without a new one (the photo was removed) is a trim only.
  const faces = new Set([
    ...plan.faces.map((part) => part.personaId),
    ...plan.trims.filter((trim) => trim.face).map((trim) => trim.personaId),
  ]);
  return {
    deletes: plan.deletes.length,
    templates: plan.templates.length,
    changes: plan.users.filter((user) => user.kind === 'change').length,
    additions: plan.users.filter((user) => user.kind === 'add').length,
    cards: plan.cards.length,
    faces: input.writable.faces ? faces.size : null,
    retire: plan.retire.length,
    waiting: plan.waiting,
  };
}
