import type { DesiredPersona, PersonaDivergence, TemplateDivergence } from './device-sync.repository';

/**
 * One round of one device, planned (step 111; stage2 plan, «Раунды»).
 *
 * The phases go GLOBALLY over the device, not person by person: the terminal
 * keeps a card and a face unique, so «the card goes from A to B» works only if
 * A lost it before B gets it — whoever of the two comes first in the list.
 *
 * 1. delete people (`UserInfo/Delete` пачками или `mode: all`, когда уходят все);
 * 2. trims of the people who stay — cards and faces of the changed ones;
 * 3. week plans, then templates;
 * 4. `UserInfo` `SetUp` — changes, then additions;
 * 5. cards;
 * 6. faces;
 * 7. switch off templates nobody refers to.
 *
 * A round is bounded: after it the executor (step 112) reconciles again. So a
 * revocation never waits behind the first upload of 5000 photos.
 *
 * Pure: the ops carry ids and hashes, not payloads. The executor loads the
 * data when it sends — the latest data, and nothing of a pin in the plan.
 */

/**
 * The budget of one round in operations (requests of phases 2, 4–6).
 *
 * Why it is small: a round runs to its end, and whatever comes in meanwhile —
 * a revocation — waits for the next one (one round per device in flight,
 * ADR-0020, п. 9). The terminal takes ~0.4 s per `SetUp` (plan: 30–40 min for
 * 5000 people), so 10 operations are ~4 s — with the 500 ms debounce inside
 * the «revocation ≤ 5 s» target. A face upload is 10–100 KB over the line and
 * face modelling on the terminal: counted as several operations.
 */
export type RoundBudget = {
  readonly maxOperations: number;
  readonly faceUploadCost: number;
};

export const SYNC_ROUND_BUDGET = Symbol('SYNC_ROUND_BUDGET');

export const DEFAULT_SYNC_ROUND_BUDGET: RoundBudget = { maxOperations: 10, faceUploadCost: 3 };

export type RoundDelete = { readonly personaId: string; readonly terminalNo: number };

/** Phase 2: what to take off a person who stays, before anyone else gets it. */
export type RoundTrim = {
  readonly personaId: string;
  readonly terminalNo: number;
  readonly cards: boolean;
  readonly face: boolean;
};

export type RoundTemplateWrite = {
  readonly templateNo: number;
  readonly accessGroupId: string;
  readonly scheduleId: string;
  readonly desiredHash: string;
};

export type RoundUser = {
  readonly kind: 'change' | 'add';
  readonly personaId: string;
  readonly desired: DesiredPersona;
};

/** Phases 5 and 6: the person's cards / face written to the desired state. */
export type RoundPersonPart = { readonly personaId: string; readonly desired: DesiredPersona };

/** Phase 7. `disable` — it was written, there is something to switch off on the terminal. */
export type RoundRetire = { readonly templateNo: number; readonly disable: boolean };

export type RoundPlan = {
  readonly deletes: readonly RoundDelete[];
  /**
   * Уходят все, кого система считает записанными на терминале: удалить
   * `mode: all` (0,3 с вместо ~0,1 с на человека, разведка В22). Ставит
   * подготовка раунда (sync-round-preparer) — планировщик видит только расхождения.
   */
  readonly deleteAll: boolean;
  readonly trims: readonly RoundTrim[];
  readonly templates: readonly RoundTemplateWrite[];
  readonly users: readonly RoundUser[];
  readonly cards: readonly RoundPersonPart[];
  readonly faces: readonly RoundPersonPart[];
  readonly retire: readonly RoundRetire[];
  /** Divergent people left for the next rounds, those in backoff included. `0` — the round finishes the device. */
  readonly deferred: number;
  /** Of `deferred` — the ones in backoff: another round now would not take them either. */
  readonly waiting: number;
};

/**
 * The parts of a person the executor can write to this terminal. A part it
 * cannot write is neither trimmed nor written nor counted: it stays divergent
 * in the reconcile and waits for the driver that writes it — cards come with
 * step 113, faces with step 114. Without this a person with a card would take
 * the budget of every round and hold the additions behind it forever.
 */
export type WritableParts = { readonly cards: boolean; readonly faces: boolean };

export const ALL_PARTS_WRITABLE: WritableParts = { cards: true, faces: true };

type Candidate = {
  readonly divergence: Extract<PersonaDivergence, { kind: 'add' | 'change' }>;
  readonly trim: RoundTrim | null;
  readonly user: boolean;
  readonly cards: boolean;
  readonly face: boolean;
  readonly cost: number;
  /** `UserInfo` and cards first, the face later (`standsOnUnknownTemplate`). */
  readonly retemplate: boolean;
};

/**
 * @param hot employees of the latest signals — served first (ADR-0020, п. 7).
 * @param backoff employees whose retry time has not come (the executor's
 *   backoff after a failure, step 112) — not served this round, deletions
 *   excepted. Without it a person the terminal keeps refusing — its card still
 *   held by someone further down the list (class b) — would take the head of
 *   every round, and the one who holds the card would never be reached.
 * @param refused employees the terminal refused for their data (class a). A
 *   person kept at adoption among them is taken off the terminal: it stands
 *   there with another program's data, and its refusal must not hold the
 *   templates of everybody (`holdTemplates`). Off the terminal, it is an `add`
 *   whose refusal keeps it off.
 * @param holdTemplates people kept at adoption are not rewritten yet (step 221,
 *   `countKeptPending`): no template is written. Until its `UserInfo` and cards
 *   are the system's, a kept person must not pass — not on another group's
 *   template under its old number, not with a term, pin or card revoked while
 *   the terminal was away. The templates come in the round after the last of
 *   them (ADR-0044, п. 12).
 */
export function planRound(
  input: {
    readonly personas: readonly PersonaDivergence[];
    readonly templates: readonly TemplateDivergence[];
    readonly hot: readonly string[];
    readonly backoff?: ReadonlySet<string>;
    readonly refused?: ReadonlySet<string>;
    readonly writable?: WritableParts;
    readonly holdTemplates?: boolean;
  },
  budget: RoundBudget,
): RoundPlan {
  const writable = input.writable ?? ALL_PARTS_WRITABLE;
  // Deletions are never deferred: they are revocations, and the terminal takes
  // up to 1500 in one request — the whole list costs a few requests.
  const deletes: RoundDelete[] = [];
  const candidates: Candidate[] = [];
  let waiting = 0;
  for (const divergence of input.personas) {
    if (divergence.kind === 'delete') {
      deletes.push({ personaId: divergence.personaId, terminalNo: divergence.terminalNo });
    } else if (divergence.kind === 'change' && standsOnUnknownTemplate(divergence) && input.refused?.has(divergence.personaId)) {
      deletes.push({ personaId: divergence.personaId, terminalNo: divergence.desired.terminalNo });
    } else {
      const candidate = candidateOf(divergence, budget, writable);
      // Only parts nobody can write yet differ — nothing to do, nothing to wait for.
      if (candidate === null) continue;
      if (input.backoff?.has(divergence.personaId)) waiting += 1;
      else candidates.push(candidate);
    }
  }

  // Templates are never deferred either: a schedule narrowed is a revocation
  // for the whole group, their number is bounded by the groups on the device
  // (126 on F-KD-3323PMC), and every person written in phase 4 needs the
  // template of its number already there.
  const templates: RoundTemplateWrite[] = [];
  const retire: RoundRetire[] = [];
  for (const template of input.templates) {
    if (template.kind === 'write') {
      if (input.holdTemplates) continue;
      templates.push({
        templateNo: template.templateNo,
        accessGroupId: template.accessGroupId,
        scheduleId: template.scheduleId,
        desiredHash: template.desiredHash,
      });
    } else if (!template.referenced) {
      // Only a number nobody applied refers to BEFORE the round. A reference
      // this round removes (the person moved to another group) is gone from
      // `device_personas` only when phase 4 succeeded — if it failed, the
      // person still stands on this template on the terminal. The next round,
      // after the reconcile, retires it: seconds later, never under anybody.
      retire.push({ templateNo: template.templateNo, disable: template.written });
    }
  }

  const selected = select(candidates, input.hot, budget);

  const trims: RoundTrim[] = [];
  const changes: RoundUser[] = [];
  const additions: RoundUser[] = [];
  const cards: RoundPersonPart[] = [];
  const faces: RoundPersonPart[] = [];
  for (const candidate of selected) {
    const { divergence } = candidate;
    if (candidate.trim) trims.push(candidate.trim);
    if (candidate.user) {
      (divergence.kind === 'change' ? changes : additions).push({
        kind: divergence.kind,
        personaId: divergence.personaId,
        desired: divergence.desired,
      });
    }
    if (candidate.cards) cards.push({ personaId: divergence.personaId, desired: divergence.desired });
    if (candidate.face) faces.push({ personaId: divergence.personaId, desired: divergence.desired });
  }

  return {
    deletes,
    deleteAll: false,
    trims,
    templates,
    // Changes before additions: a change may take access away (a shorter
    // term, a pin removed, a narrower group) — principle 6 of the plan.
    users: [...changes, ...additions],
    cards,
    faces,
    retire,
    deferred: candidates.length - selected.length + waiting,
    waiting,
  };
}

/**
 * What one person needs. Cards and the face on a `change` go in two steps —
 * off in phase 2, on in phases 5–6 — so that another person's card or face
 * can move in between (ADR-0011, п. 16: `alreadyExistThisFace`).
 *
 * No «remove the pin» in phase 2: the terminal allows the same pin on two
 * people (ADR-0011, п. 13) — nothing to make room for, and the `SetUp` of
 * phase 4 always carries `password`.
 *
 * An `add` whose earlier attempt got some parts through (the row exists, the
 * user part does not) writes only the parts that differ.
 */
function candidateOf(
  divergence: Extract<PersonaDivergence, { kind: 'add' | 'change' }>,
  budget: RoundBudget,
  writable: WritableParts,
): Candidate | null {
  const { desired, applied } = divergence;
  let user: boolean;
  let cards: boolean;
  let face: boolean;
  let trim: RoundTrim | null = null;
  if (divergence.kind === 'change' && standsOnUnknownTemplate(divergence)) {
    // Kept at adoption (step 221): `UserInfo` and the cards — whatever cards the
    // terminal holds go off, the system's go on. The face in a later round, as
    // a `change` against `REWRITE_MARK`: faces are what takes hours.
    const cards = writable.cards;
    const trim = cards ? { personaId: divergence.personaId, terminalNo: divergence.desired.terminalNo, cards, face: false } : null;
    return { divergence, trim, user: true, cards, face: false, cost: 1 + (cards ? 2 : 0), retemplate: true };
  }
  if (divergence.kind === 'change') {
    user = divergence.user;
    cards = writable.cards && divergence.cards;
    face = writable.faces && divergence.face && desired.faceKey !== null;
    // Cards come off whenever they change: an attempt that failed half-way may
    // have left some on the terminal with nothing recorded. A face upload is
    // one request — either it is there (recorded) or not at all.
    const faceOff = writable.faces && divergence.face && divergence.applied.faceKey !== null;
    if (cards || faceOff) {
      trim = { personaId: divergence.personaId, terminalNo: desired.terminalNo, cards, face: faceOff };
    }
    if (!user && !cards && trim === null && !face) return null;
  } else {
    user = true;
    cards = writable.cards && applied?.cardsHash !== desired.cardsHash;
    face = writable.faces && desired.faceKey !== null && applied?.faceKey !== desired.faceKey;
  }
  const trimCost = trim === null ? 0 : Number(trim.cards) + Number(trim.face);
  const cost = trimCost + Number(user) + Number(cards) + (face ? budget.faceUploadCost : 0);
  return { divergence, trim, user, cards, face, cost, retemplate: false };
}

/**
 * On the terminal, its template number unknown: a person kept at adoption
 * (`recordKeptPersons`, step 221). The adoption cleared the templates, and
 * the number in its `RightPlan` is another program's — the template the round
 * writes under it may be another group's. No other row is like this: a
 * written user part always records its template (`applyChanges`).
 */
function standsOnUnknownTemplate(divergence: Extract<PersonaDivergence, { kind: 'change' }>): boolean {
  return divergence.applied.userHash !== null && divergence.applied.templateNo === null;
}

/**
 * Who goes this round: hot people in the order of the signals, then people
 * kept at adoption (`retemplate` — `UserInfo` and cards of all of them before
 * any face: the templates wait for them, `holdTemplates`, and so does
 * everybody's access on the terminal), then changes, then additions (the
 * reconcile order — by id — within each). Whole people: half a person on the
 * terminal (a user without its cards) is a state nobody planned — the kept
 * ones have their face already. The first one always goes, even over the
 * budget, or a person with a face could never be written.
 */
function select(candidates: readonly Candidate[], hot: readonly string[], budget: RoundBudget): Candidate[] {
  const byId = new Map(candidates.map((candidate) => [candidate.divergence.personaId, candidate]));
  const ordered: Candidate[] = [];
  const taken = new Set<string>();
  const take = (candidate: Candidate | undefined) => {
    if (candidate === undefined || taken.has(candidate.divergence.personaId)) return;
    taken.add(candidate.divergence.personaId);
    ordered.push(candidate);
  };
  for (const personaId of hot) take(byId.get(personaId));
  for (const candidate of candidates) if (candidate.retemplate) take(candidate);
  for (const candidate of candidates) if (candidate.divergence.kind === 'change') take(candidate);
  for (const candidate of candidates) take(candidate);

  const selected: Candidate[] = [];
  let spent = 0;
  for (const candidate of ordered) {
    if (selected.length > 0 && spent + candidate.cost > budget.maxOperations) break;
    selected.push(candidate);
    spent += candidate.cost;
  }
  return selected;
}
