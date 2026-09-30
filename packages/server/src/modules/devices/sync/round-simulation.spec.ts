import { describe, expect, it } from 'bun:test';
import { InMemoryDriver } from '../driver/in-memory-driver';
import type { DriverLimits } from '../driver/driver-limits';
import type { TerminalPayloadProfile } from '../payload/payload-profile';
import { buildTerminalUser } from '../payload/user-info';
import { buildPlanTemplate, buildWeekPlan } from '../payload/week-plan';
import type { AppliedPersona, PersonaDivergence, TemplateDivergence } from './device-sync.repository';
import { planRound, type RoundBudget, type RoundPlan } from './round-planner';

/**
 * Step 111: the round planner's invariants, on a terminal in memory.
 *
 * The test keeps a model of the database (people, groups, template rows, the
 * applied state), reconciles it the way the SQL of step 108 does, plans rounds
 * and runs them with a small executor of its own (the real one is step 112) —
 * with random changes and random failed writes in between. After every call
 * to the driver it checks what must hold on the terminal at ALL times, not
 * only at the end. Cards and faces have no driver methods yet (113–114): the
 * executor keeps them itself, unique per terminal as the terminal keeps them.
 */

const LIMITS: DriverLimits = { templateNoFirst: 3, templateNoLast: 128, employeeNoMaxLength: 32, userSearchPageSize: 30, userDeleteBatchSize: 1500 };
const PROFILE: TerminalPayloadProfile = { employeeNoMaxLength: 32, nameMaxBytes: 128, validMin: '2000-01-01', validMax: '2037-12-31' };
// Never a real pin: the in-memory driver keeps only «there is one».
const TEST_PIN = '5173';

type Person = { terminalNo: number; group: string; deleted: boolean; version: number; hasPin: boolean; cards: string[]; face: string | null };
type Group = { onDevice: boolean; templateNo: number; schedule: number };
type TemplateRow = { templateNo: number; group: string | null; state: 'active' | 'retiring'; appliedHash: string | null };

/** Deterministic: a failing seed reproduces. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Conflict extends Error {}
class InjectedFailure extends Error {}

class Simulation {
  readonly persons = new Map<string, Person>();
  readonly groups = new Map<string, Group>();
  readonly rows = new Map<number, TemplateRow>();
  readonly applied = new Map<string, AppliedPersona>();
  readonly driver = new InMemoryDriver(LIMITS);
  /** Cards and faces on the terminal: number / photo → employeeNo. */
  readonly terminalCards = new Map<string, string>();
  readonly terminalFaces = new Map<string, string>();
  conflicts = 0;
  /** Rounds run, and who waits until which round after a conflict — the backoff of step 112. */
  round = 0;
  readonly backoffUntil = new Map<string, number>();

  constructor(
    private readonly random: () => number,
    private readonly failRate: number,
  ) {
    this.driver.afterCall = () => this.checkTerminal();
  }

  // --- the database model -------------------------------------------------

  addGroup(id: string, templateNo: number): void {
    this.groups.set(id, { onDevice: true, templateNo, schedule: 1 });
    this.rows.set(templateNo, { templateNo, group: id, state: 'active', appliedHash: null });
  }

  addPerson(id: string, terminalNo: number, group: string): void {
    this.persons.set(id, { terminalNo, group, deleted: false, version: 1, hasPin: false, cards: [], face: null });
  }

  /** What the allocator does to the rows (step 106): a group off the device retires its row, back on — reactivates it. */
  setOnDevice(groupId: string, onDevice: boolean): void {
    const group = this.groups.get(groupId)!;
    group.onDevice = onDevice;
    let row = [...this.rows.values()].find((candidate) => candidate.group === groupId);
    if (onDevice) {
      if (row === undefined) {
        row = { templateNo: group.templateNo, group: groupId, state: 'active', appliedHash: null };
        this.rows.set(row.templateNo, row);
      } else if (row.state === 'retiring') {
        row.state = 'active';
        row.appliedHash = null;
      }
    } else if (row !== undefined && row.state === 'active') {
      row.state = 'retiring';
    }
  }

  private desiredOf(person: Person) {
    const group = this.groups.get(person.group)!;
    const row = this.rows.get(group.templateNo);
    if (person.deleted || !group.onDevice || row?.state !== 'active' || row.group !== person.group) return null;
    return {
      terminalNo: person.terminalNo,
      templateNo: row.templateNo,
      userHash: `v${person.version}|t${row.templateNo}|p${person.hasPin}`,
      cardsHash: JSON.stringify([...person.cards].sort()),
      faceKey: person.face,
    };
  }

  /** The SQL of step 108, in memory: FULL JOIN of desired and applied, only what differs. */
  reconcilePersonas(): PersonaDivergence[] {
    const result: PersonaDivergence[] = [];
    const ids = new Set([...this.persons.keys(), ...this.applied.keys()]);
    for (const personaId of [...ids].sort()) {
      const person = this.persons.get(personaId)!;
      const desired = this.desiredOf(person);
      const applied = this.applied.get(personaId) ?? null;
      if (desired === null) {
        if (applied !== null) result.push({ kind: 'delete', personaId, terminalNo: person.terminalNo, applied });
        continue;
      }
      if (applied === null || applied.userHash === null) {
        if (applied?.cardsHash === desired.cardsHash && applied?.faceKey === desired.faceKey && applied?.userHash === desired.userHash) continue;
        result.push({ kind: 'add', personaId, desired, applied });
        continue;
      }
      const user = desired.userHash !== applied.userHash;
      const cards = desired.cardsHash !== applied.cardsHash;
      const face = desired.faceKey !== applied.faceKey;
      if (user || cards || face) result.push({ kind: 'change', personaId, desired, applied, user, cards, face });
    }
    return result;
  }

  reconcileTemplates(): TemplateDivergence[] {
    const result: TemplateDivergence[] = [];
    for (const row of [...this.rows.values()].sort((a, b) => a.templateNo - b.templateNo)) {
      if (row.state === 'retiring') {
        const referenced = [...this.applied.values()].some((applied) => applied.templateNo === row.templateNo);
        result.push({ kind: 'retire', templateNo: row.templateNo, written: row.appliedHash !== null, referenced });
        continue;
      }
      const group = this.groups.get(row.group!)!;
      const desiredHash = `schedule-${group.schedule}`;
      if (group.onDevice && desiredHash !== row.appliedHash) {
        result.push({ kind: 'write', templateNo: row.templateNo, accessGroupId: row.group!, scheduleId: `s-${row.group}`, desiredHash, appliedHash: row.appliedHash });
      }
    }
    return result;
  }

  // --- the executor of the test (step 112 will be the real one) ------------

  async runRound(hot: readonly string[], budget: RoundBudget): Promise<RoundPlan> {
    this.round += 1;
    const backoff = new Set([...this.backoffUntil].filter(([, until]) => until > this.round).map(([id]) => id));
    const plan = planRound({ personas: this.reconcilePersonas(), templates: this.reconcileTemplates(), hot, backoff }, budget);
    const mustGo = plan.deletes.map((item) => String(item.terminalNo));

    // 1. Deletions — never failed here: the invariant under test is that they are never deferred.
    // The terminal takes cards and faces away with the person (ISAPI 7.11.2.6) — in the same call.
    for (const employeeNo of mustGo) {
      this.dropCredentials(employeeNo, 'cards');
      this.dropCredentials(employeeNo, 'faces');
    }
    await this.driver.deleteUsers(mustGo);
    for (const item of plan.deletes) this.applied.delete(item.personaId);
    for (const employeeNo of mustGo) expect(this.driver.users.has(employeeNo)).toBe(false);

    // 2. Trims.
    for (const trim of plan.trims) {
      const applied = this.applied.get(trim.personaId)!;
      if (trim.cards) {
        this.dropCredentials(String(trim.terminalNo), 'cards');
        this.applied.set(trim.personaId, { ...this.applied.get(trim.personaId)!, cardsHash: null });
      }
      if (trim.face) {
        this.dropCredentials(String(trim.terminalNo), 'faces');
        this.applied.set(trim.personaId, { ...this.applied.get(trim.personaId)!, faceKey: null });
      }
      expect(applied).toBeDefined();
    }

    // 3. Week plans, then templates.
    const written = new Set<number>();
    for (const template of plan.templates) {
      if (this.fails()) continue;
      await this.driver.writeWeekPlan(template.templateNo, buildWeekPlan([{ weekday: 1, startMinute: 0, endMinute: 60 }]));
      await this.driver.writePlanTemplate(template.templateNo, buildPlanTemplate(template.templateNo));
      this.rows.get(template.templateNo)!.appliedHash = template.desiredHash;
      written.add(template.templateNo);
    }

    // 4. UserInfo. A person whose template did not get through waits — what
    // step 112 must do too: RightPlan to a template the terminal does not hold.
    for (const user of plan.users) {
      if (!this.driver.hasUsableTemplate(user.desired.templateNo) || this.fails()) continue;
      const person = this.persons.get(user.personaId)!;
      const terminalUser = buildTerminalUser(
        { terminalNo: person.terminalNo, lastName: `P${person.version}`, firstName: 'Тест', middleName: null, validFrom: null, validUntil: null, templateNo: user.desired.templateNo, hasPin: person.hasPin },
        PROFILE,
      );
      await this.driver.setUpUser(terminalUser, person.hasPin ? TEST_PIN : null);
      const previous = this.applied.get(user.personaId);
      this.applied.set(user.personaId, {
        userHash: user.desired.userHash,
        templateNo: user.desired.templateNo,
        cardsHash: previous?.cardsHash ?? null,
        faceKey: previous?.faceKey ?? null,
      });
    }

    // 5. Cards: all of the person's off, then each on; one held by someone else — a conflict (class b).
    for (const part of plan.cards) {
      const employeeNo = String(part.desired.terminalNo);
      if (!this.driver.users.has(employeeNo) || this.fails()) continue;
      const person = this.persons.get(part.personaId)!;
      this.dropCredentials(employeeNo, 'cards');
      try {
        for (const card of person.cards) this.put(this.terminalCards, card, employeeNo);
        this.applied.set(part.personaId, { ...this.applied.get(part.personaId)!, cardsHash: part.desired.cardsHash });
      } catch (error) {
        if (!(error instanceof Conflict)) throw error;
        this.dropCredentials(employeeNo, 'cards');
        this.applied.set(part.personaId, { ...this.applied.get(part.personaId)!, cardsHash: null });
        this.backoffUntil.set(part.personaId, this.round + 3);
      }
    }

    // 6. Faces.
    for (const part of plan.faces) {
      const employeeNo = String(part.desired.terminalNo);
      if (!this.driver.users.has(employeeNo) || this.fails()) continue;
      this.dropCredentials(employeeNo, 'faces');
      try {
        this.put(this.terminalFaces, part.desired.faceKey!, employeeNo);
        this.applied.set(part.personaId, { ...this.applied.get(part.personaId)!, faceKey: part.desired.faceKey });
      } catch (error) {
        if (!(error instanceof Conflict)) throw error;
        this.applied.set(part.personaId, { ...this.applied.get(part.personaId)!, faceKey: null });
        this.backoffUntil.set(part.personaId, this.round + 3);
      }
    }

    // 7. Retire: switched off, then the number released — if nobody applied points at it (the FK of step 106).
    for (const retire of plan.retire) {
      if (retire.disable) {
        if (this.fails()) continue;
        await this.driver.disableTemplate(retire.templateNo);
      }
      const row = this.rows.get(retire.templateNo);
      const referenced = [...this.applied.values()].some((applied) => applied.templateNo === retire.templateNo);
      if (row?.state === 'retiring' && !referenced) this.rows.delete(retire.templateNo);
    }
    this.checkTerminal();
    return plan;
  }

  private fails(): boolean {
    return this.random() < this.failRate;
  }

  private put(map: Map<string, string>, key: string, employeeNo: string): void {
    const holder = map.get(key);
    if (holder !== undefined && holder !== employeeNo) {
      this.conflicts += 1;
      throw new Conflict('held by another person');
    }
    map.set(key, employeeNo);
  }

  private dropCredentials(employeeNo: string, kind: 'cards' | 'faces'): void {
    const map = kind === 'cards' ? this.terminalCards : this.terminalFaces;
    for (const [key, holder] of map) if (holder === employeeNo) map.delete(key);
  }

  // --- invariants ---------------------------------------------------------

  /** What holds on the terminal after every single call. */
  checkTerminal(): void {
    for (const [employeeNo, user] of this.driver.users) {
      const templateNo = Number(user.userInfo.RightPlan[0]!.planTemplateNo);
      // Nobody stands on a template that is switched off or was never written.
      if (!this.driver.hasUsableTemplate(templateNo)) {
        throw new Error(`person ${employeeNo} is on template ${templateNo}, which the terminal does not hold`);
      }
    }
    for (const map of [this.terminalCards, this.terminalFaces]) {
      for (const holder of map.values()) {
        if (!this.driver.users.has(holder)) throw new Error(`a card or face of ${holder}, who is not on the terminal`);
      }
    }
  }

  /** Nothing left to do — and the terminal holds exactly the desired state. */
  expectConverged(): void {
    expect(this.reconcilePersonas()).toEqual([]);
    expect(this.reconcileTemplates().filter((template) => template.kind === 'write')).toEqual([]);
    const desired = [...this.persons.values()].filter((person) => this.desiredOf(person) !== null);
    expect([...this.driver.users.keys()].sort()).toEqual(desired.map((person) => String(person.terminalNo)).sort());
    for (const person of desired) {
      const employeeNo = String(person.terminalNo);
      const onTerminal = this.driver.users.get(employeeNo)!;
      expect(onTerminal.userInfo.name).toBe(`P${person.version} Тест`);
      expect(onTerminal.hasPin).toBe(person.hasPin);
      expect(Number(onTerminal.userInfo.RightPlan[0]!.planTemplateNo)).toBe(this.groups.get(person.group)!.templateNo);
      const cards = [...this.terminalCards].filter(([, holder]) => holder === employeeNo).map(([card]) => card).sort();
      expect(cards).toEqual([...person.cards].sort());
      const faces = [...this.terminalFaces].filter(([, holder]) => holder === employeeNo).map(([face]) => face);
      expect(faces).toEqual(person.face === null ? [] : [person.face]);
    }
  }

  /** Rounds until nothing is left; a bound — a planner that never finishes fails here. */
  async runUntilConverged(budget: RoundBudget, maxRounds = 500): Promise<number> {
    for (let round = 1; round <= maxRounds; round++) {
      const plan = await this.runRound([], budget);
      const idle =
        plan.deletes.length + plan.trims.length + plan.templates.length + plan.users.length + plan.cards.length + plan.faces.length === 0 &&
        plan.retire.every((retire) => !retire.disable) &&
        plan.deferred === 0;
      if (idle && this.reconcilePersonas().length === 0) return round;
    }
    throw new Error(`did not converge: ${JSON.stringify({ p: this.reconcilePersonas(), t: this.reconcileTemplates(), cards: [...this.terminalCards], faces: [...this.terminalFaces] })}`);
  }
}

function world(seed: number, failRate: number): Simulation {
  const sim = new Simulation(prng(seed), failRate);
  for (const [index, group] of ['g1', 'g2', 'g3', 'g4'].entries()) sim.addGroup(group, 3 + index);
  for (let i = 1; i <= 30; i++) sim.addPerson(`p${String(i).padStart(2, '0')}`, 100 + i, `g${1 + (i % 4)}`);
  return sim;
}

describe('Раунды на терминале в памяти', () => {
  it('первичная заливка ограниченными раундами сходится к желаемому', async () => {
    const sim = world(1, 0);
    for (const person of sim.persons.values()) {
      person.cards = [`card-${person.terminalNo}`];
      person.face = `face-${person.terminalNo}`;
      person.hasPin = person.terminalNo % 2 === 0;
    }
    const rounds = await sim.runUntilConverged({ maxOperations: 10, faceUploadCost: 3 });
    // 30 people × 5 operations, 10 per round — the rounds were bounded indeed.
    expect(rounds).toBeGreaterThan(10);
    sim.expectConverged();
    expect(sim.conflicts).toBe(0);
  });

  it('карта и лицо переходят от A к B за один раунд без конфликта: фазы — по всему устройству', async () => {
    const sim = world(2, 0);
    const a = sim.persons.get('p01')!;
    const b = sim.persons.get('p02')!;
    a.cards = ['0012345678'];
    a.face = 'photo-1';
    await sim.runUntilConverged({ maxOperations: 1000, faceUploadCost: 3 });

    // B is first by id: a person-by-person round would give B the card before A loses it.
    [a.cards, b.cards] = [[], ['0012345678']];
    [a.face, b.face] = [null, 'photo-1'];
    a.version += 1;
    b.version += 1;
    await sim.runRound(['p02', 'p01'], { maxOperations: 1000, faceUploadCost: 3 });

    expect(sim.conflicts).toBe(0);
    sim.expectConverged();
  });

  it('удалённый уходит с терминала в первом же раунде, даже за очередью заливки', async () => {
    const sim = world(3, 0);
    await sim.runUntilConverged({ maxOperations: 1000, faceUploadCost: 3 });
    for (const person of sim.persons.values()) person.face = `new-face-${person.terminalNo}`;
    const fired = sim.persons.get('p17')!;
    fired.deleted = true;

    const plan = await sim.runRound([], { maxOperations: 3, faceUploadCost: 3 });

    expect(plan.deferred).toBeGreaterThan(0);
    expect(sim.driver.users.has(String(fired.terminalNo))).toBe(false);
  });

  it('группа ушла с устройства: люди удаляются, шаблон выключается только после них', async () => {
    const sim = world(4, 0);
    await sim.runUntilConverged({ maxOperations: 1000, faceUploadCost: 3 });
    sim.setOnDevice('g2', false);

    await sim.runRound([], { maxOperations: 1000, faceUploadCost: 3 });
    // Its people were referring to it before this round — it waits for the next one.
    expect(sim.driver.hasUsableTemplate(4)).toBe(true);
    await sim.runUntilConverged({ maxOperations: 1000, faceUploadCost: 3 });

    expect(sim.driver.hasUsableTemplate(4)).toBe(false);
    expect(sim.rows.has(4)).toBe(false);
    sim.expectConverged();
  });

  it('перевод в другую группу при сбое записи: старый шаблон не выключается под человеком', async () => {
    const sim = world(5, 0);
    await sim.runUntilConverged({ maxOperations: 1000, faceUploadCost: 3 });
    for (const person of sim.persons.values()) if (person.group === 'g1') person.group = 'g3';
    sim.setOnDevice('g1', false);
    // Every write of the next rounds may fail; checkTerminal runs after each call.
    const flaky = new Simulation(prng(55), 0.5);
    Object.assign(flaky, { persons: sim.persons, groups: sim.groups, rows: sim.rows, applied: sim.applied });
    Object.assign(flaky, { driver: sim.driver, terminalCards: sim.terminalCards, terminalFaces: sim.terminalFaces });
    sim.driver.afterCall = () => flaky.checkTerminal();
    for (let round = 0; round < 20; round++) await flaky.runRound([], { maxOperations: 1000, faceUploadCost: 3 });
    await sim.runUntilConverged({ maxOperations: 1000, faceUploadCost: 3 });
    sim.expectConverged();
  });

  for (const seed of [11, 12, 13, 14, 15, 16, 17, 18]) {
    it(`случайные изменения и сбои записи (seed ${seed}): инварианты на каждом шаге, в конце — желаемое`, async () => {
      const random = prng(seed * 7919);
      const sim = world(seed, 0.2);
      const ids = [...sim.persons.keys()];
      const pick = <T>(items: readonly T[]) => items[Math.floor(random() * items.length)]!;
      const budget: RoundBudget = { maxOperations: 1 + Math.floor(random() * 8), faceUploadCost: 3 };
      let nextCard = 1;

      for (let step = 0; step < 60; step++) {
        const id = pick(ids);
        const person = sim.persons.get(id)!;
        const other = sim.persons.get(pick(ids))!;
        switch (Math.floor(random() * 9)) {
          case 0:
            person.version += 1; // name, term
            break;
          case 1:
            person.group = pick(['g1', 'g2', 'g3', 'g4']);
            break;
          case 2:
            person.deleted = !person.deleted; // deleted — or restored (step 78)
            break;
          case 3:
            if (person.cards.length < 5) person.cards.push(String(nextCard++).padStart(10, '0'));
            break;
          case 4:
            // A card moves: taken from one, given to another.
            if (other !== person && other.cards.length > 0 && person.cards.length < 5) person.cards.push(other.cards.pop()!);
            break;
          case 5:
            // The same photo moves to another person, or a new one.
            if (other !== person && other.face !== null) [person.face, other.face] = [other.face, null];
            else person.face = `photo-${step}`;
            break;
          case 6:
            person.hasPin = !person.hasPin;
            break;
          case 7:
            sim.setOnDevice(pick(['g1', 'g2', 'g3', 'g4']), random() < 0.6);
            break;
          case 8:
            sim.groups.get(pick(['g1', 'g2', 'g3', 'g4']))!.schedule += 1;
            break;
        }
        // Never deferred: whoever must not be on the terminal is gone after this round.
        await sim.runRound([id], budget);
        for (const [personaId, candidate] of sim.persons) {
          const desiredGroup = sim.groups.get(candidate.group)!;
          if (candidate.deleted || !desiredGroup.onDevice) {
            expect({ personaId, onTerminal: sim.driver.users.has(String(candidate.terminalNo)) }).toEqual({ personaId, onTerminal: false });
          }
        }
      }

      // Writes stop failing — everything must come to the desired state.
      const settled = new Simulation(prng(seed), 0);
      Object.assign(settled, { persons: sim.persons, groups: sim.groups, rows: sim.rows, applied: sim.applied });
      Object.assign(settled, { driver: sim.driver, terminalCards: sim.terminalCards, terminalFaces: sim.terminalFaces });
      sim.driver.afterCall = () => settled.checkTerminal();
      await settled.runUntilConverged(budget);
      settled.expectConverged();
    });
  }
});
