/**
 * People, week plans and templates of the fake ISAPI device (step 110) — the
 * state the sync writes to, answering as F-KD-3323PMC did in recon
 * (docs/iflow/recon/…/write.log.md, В7, В8, В11; ADR-0011, п. 11–17):
 * - week plan N — 1…128, template N — 1…1024; another number is 400 `invalidID`;
 *   plans and templates 1 and 2 are the factory ones, from the samples;
 * - a week plan PUT replaces the plan whole: a day not sent is emptied;
 *   overlapping segments of a day are `badJsonContent` (touching ones are fine);
 * - a template name over 32 bytes is `beyondARGSRangeLimit` (`templateName`);
 * - `UserInfo/SetUp` adds or changes; `employeeNo` only `[A-Za-z0-9]{1,32}`,
 *   name up to 128 bytes, `Valid` without an offset within 2000…2037, pin up
 *   to 8 digits; anything else is the terminal's bare `badJsonContent`.
 *   `password` not sent keeps the pin, `""` removes it. The template number
 *   is not checked (recon В8);
 * - `UserInfoDetail/Delete` starts a deletion; one bad number refuses the whole
 *   list. `DeleteProcess` answers `processing` for `deletePolls` polls, then
 *   `success` — the people are gone only then. Before any deletion, and after
 *   a refused one, it is `taskNotExist`. `mode: all` deletes everybody;
 *   `ClearPlansCfg` empties the plans and switches every template off, the
 *   factory ones too, and leaves the people (recon В32 (г));
 * - `UserInfo/Search` pages of at most 30, pins in plain text (as the terminal);
 * - cards (step 113, recon В9): `CardInfo/SetUp` keeps the number as sent,
 *   up to 20 characters, and is idempotent; a card another person holds is
 *   the bare `badJsonContent`, as is a 21st character. `CardInfo/Delete` by
 *   `EmployeeNoList` takes the person's cards off; deleting a person takes
 *   them too. `CardInfo/Search` by `EmployeeNoList` or `CardNoList`. A card
 *   for somebody not on the terminal is `badJsonContent` too — the fake's
 *   guess, not checked in recon (the sync never sends one).
 * - faces (step 114, recon В10): the libraries of the sample (`FDID` 1 — visible
 *   light, 2 — infrared), a library made by `POST FDLib`; `FDSetUp` is the
 *   multipart of `FaceDataRecord` + `img`, it adds or replaces the face of an
 *   FPID; the same picture on another FPID is `alreadyExistThisFace` (the
 *   terminal compares faces, the fake bytes); a picture marked `notAFace` is
 *   `SubpicAnalysisModelingError`; one over `FAKE_FACE_CUT_OFF_BYTES` is cut
 *   off without an answer. `FDSearch/Delete` by FPID; deleting a person takes
 *   the face too. A face for somebody not on the terminal, deleting by FPID and
 *   making a library are the fake's guesses after the ISAPI reference — recon
 *   did none of them (the sync never sends the first).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SAMPLES_DIR = join(import.meta.dir, '../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40');

const sampleCache = new Map<string, string>();

function sample(name: string): string {
  let text = sampleCache.get(name);
  if (text === undefined) {
    text = readFileSync(join(SAMPLES_DIR, name), 'utf8');
    sampleCache.set(name, text);
  }
  return text;
}

/** Ranges of F-KD-3323PMC (plans/weekPlan-capabilities.json, plans/template-capabilities.json). */
const WEEK_PLAN_MAX = 128;
const TEMPLATE_MAX = 1024;
const SEGMENTS_PER_DAY = 8;
const TEMPLATE_NAME_MAX_BYTES = 32;
const EMPLOYEE_NO = /^[A-Za-z0-9]{1,32}$/;
const NAME_MAX_BYTES = 128;
const VALID_MIN = '2000-01-01T00:00:00';
const VALID_MAX = '2037-12-31T23:59:59';
const PIN = /^\d{0,8}$/;
const DELETE_LIST_MAX = 1500;
/** users/capabilities.json `UserInfoDelCond.EmployeeNoList.maxSize`: список синхронного `UserInfo/Delete`. */
const DELETE_COND_LIST_MAX = 30;
/** cards/capabilities.json: `cardNo` 1…20, search and delete lists of 30. */
const CARD_NO = /^[A-Za-z0-9]{1,20}$/;
const CARD_LIST_MAX = 30;
/**
 * Recon В10: 29 KB was taken, 381 KB cut off without an answer; where between
 * the terminal draws the line was not measured — this is the fake's guess,
 * above the sync's own budget of 100 KB.
 */
export const FAKE_FACE_CUT_OFF_BYTES = 200 * 1024;

/** `UserInfo/Search` pages are at most this long (users/capabilities.json). */
export const FAKE_USER_SEARCH_PAGE_LIMIT = 30;

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export type FakeWeekPlanSegment = { week: string; id: number; beginTime: string; endTime: string };

export type FakeFaceLibrary = { FDID: string; faceLibType: string; name: string };

export type FakePlanTemplate = { enable: boolean; templateName: string; weekPlanNo: number; holidayGroupNo: string };

/** A person as the terminal keeps it; `password` in plain text, as it reads back (recon В8). */
export type FakeTerminalUser = {
  employeeNo: string;
  name: string;
  userType: string;
  Valid: { enable: boolean; beginTime: string; endTime: string; timeType: string };
  password: string;
  doorRight: string;
  RightPlan: Array<{ doorNo: number; planTemplateNo: string }>;
};

type DeleteTask = { pollsLeft: number; outcome: 'success' | 'failed'; employeeNos: readonly string[] | 'all'; applied: boolean };

export type FakeRouteRegistrar = {
  route(method: string, path: string, handler: (request: FakeAccessRequest) => Response): void;
  routePattern(method: string, pattern: RegExp, handler: (request: FakeAccessRequest) => Response): void;
};

export type FakeAccessRequest = { url: URL; body: Uint8Array; text(): string };

/** JSON resources come as `application/xml` from the terminal (ADR-0011, п. 2). */
function json(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'application/xml' } });
}

const ok = () => json(sample('write/cleanup-template.json'));
const invalidId = () => json(sample('write/weekPlan-129-out-of-range.json'), 400);
const badJsonContent = () => json(sample('write/user-name-cyr65.json'), 400);
// The HTTP code of this answer was not recorded (recon logged the body only);
// the client reads the status from the body either way.
const taskNotExist = () => json(sample('write/employeeNo-cleanup-deleteProcess-first.json'), 400);

class Refused extends Error {
  constructor(readonly response: () => Response) {
    super('refused');
  }
}

export class FakeAccessRights {
  private readonly weekPlans = new Map<number, FakeWeekPlanSegment[]>();
  private readonly templates = new Map<number, FakePlanTemplate>();
  private readonly people = new Map<string, FakeTerminalUser>();
  /** Card number → employeeNo, in the order written. */
  private readonly cardHolders = new Map<string, string>();
  /** Face libraries, as `GET FDLib` lists them (faces/fdlib.json). */
  private faceLibraries = (JSON.parse(sample('faces/fdlib.json')) as { FDLib: FakeFaceLibrary[] }).FDLib;
  /** employeeNo (FPID) → its face's JPEG. */
  private readonly faces = new Map<string, Uint8Array>();
  /** sha256 of pictures the terminal finds no face in. */
  private readonly notFaces = new Set<string>();
  private readonly unclearFaces = new Set<string>();
  private deleteTask: DeleteTask | null = null;
  /** Принятых запросов `UserInfo/Delete` (тесты). */
  deletesNow = 0;
  private deletePolls = 1;
  private failDeletes = 0;
  /** `ClearPlansCfg` calls accepted — tests of adoption (step 116). */
  plansCleared = 0;

  constructor() {
    this.factoryPlans();
  }

  /** Plans and templates 1 and 2 as the factory made them (the samples). */
  private factoryPlans(): void {
    for (const no of [1, 2]) {
      const plan = JSON.parse(sample(`plans/weekPlan-${no}.json`)) as { UserRightWeekPlanCfg: { WeekPlanCfg: unknown[] } };
      this.weekPlans.set(no, enabledSegments(plan.UserRightWeekPlanCfg.WeekPlanCfg));
      this.templates.set(no, (JSON.parse(sample(`plans/template-${no}.json`)) as { UserRightPlanTemplate: FakePlanTemplate }).UserRightPlanTemplate);
    }
  }

  install(routes: FakeRouteRegistrar): void {
    routes.routePattern('GET', /^\/ISAPI\/AccessControl\/UserRightWeekPlanCfg\/(\d+)$/, (request) => this.getWeekPlan(request));
    routes.routePattern('PUT', /^\/ISAPI\/AccessControl\/UserRightWeekPlanCfg\/(\d+)$/, (request) => this.refusing(() => this.putWeekPlan(request)));
    routes.routePattern('GET', /^\/ISAPI\/AccessControl\/UserRightPlanTemplate\/(\d+)$/, (request) => this.getTemplate(request));
    routes.routePattern('PUT', /^\/ISAPI\/AccessControl\/UserRightPlanTemplate\/(\d+)$/, (request) => this.refusing(() => this.putTemplate(request)));
    routes.route('PUT', '/ISAPI/AccessControl/UserInfo/SetUp', (request) => this.refusing(() => this.setUpUser(request)));
    routes.route('POST', '/ISAPI/AccessControl/UserInfo/Search', (request) => this.refusing(() => this.searchUsers(request)));
    routes.route('PUT', '/ISAPI/AccessControl/UserInfoDetail/Delete', (request) => this.refusing(() => this.deleteUsers(request)));
    routes.route('PUT', '/ISAPI/AccessControl/UserInfo/Delete', (request) => this.refusing(() => this.deleteUsersNow(request)));
    routes.route('GET', '/ISAPI/AccessControl/UserInfoDetail/DeleteProcess', () => this.deleteProcess());
    routes.route('PUT', '/ISAPI/AccessControl/ClearPlansCfg', (request) => this.refusing(() => this.clearPlans(request)));
    routes.route('PUT', '/ISAPI/AccessControl/CardInfo/SetUp', (request) => this.refusing(() => this.setUpCard(request)));
    routes.route('PUT', '/ISAPI/AccessControl/CardInfo/Delete', (request) => this.refusing(() => this.deleteCards(request)));
    routes.route('POST', '/ISAPI/AccessControl/CardInfo/Search', (request) => this.refusing(() => this.searchCards(request)));
    routes.route('GET', '/ISAPI/Intelligent/FDLib', (request) => this.listFaceLibraries(request));
    routes.route('POST', '/ISAPI/Intelligent/FDLib', (request) => this.refusing(() => this.createFaceLibrary(request)));
    routes.route('PUT', '/ISAPI/Intelligent/FDLib/FDSetUp', (request) => this.refusing(() => this.setUpFace(request)));
    routes.route('PUT', '/ISAPI/Intelligent/FDLib/FDSearch/Delete', (request) => this.refusing(() => this.deleteFace(request)));
  }

  /** The JPEG of a person's face, `undefined` — none. */
  /** A face put on the terminal by someone else — a terminal the system ran before (step 221). */
  addFace(employeeNo: string, jpeg: Uint8Array): void {
    if (!this.people.has(employeeNo)) throw new Error(`no person ${employeeNo} on the fake terminal`);
    this.faces.set(employeeNo, jpeg);
  }

  faceOf(employeeNo: string): Uint8Array | undefined {
    return this.faces.get(employeeNo);
  }

  /** The terminal will find no face in this picture (recon `face-not-a-face`). */
  markNotAFace(jpeg: Uint8Array): void {
    this.notFaces.add(sha256(jpeg));
  }

  /**
   * The terminal will answer this picture with its bare `badJsonContent` — the
   * answer to any value it does not take (recon В10), saying nothing about the
   * face: the photo is only marked, not deleted (ADR-0019, п. 71).
   */
  markRefusedUnclearly(jpeg: Uint8Array): void {
    this.unclearFaces.add(sha256(jpeg));
  }

  /** A terminal with no face library at all — the system has to make one. */
  removeFaceLibraries(): void {
    this.faceLibraries = [];
    this.faces.clear();
  }

  get faceLibraryList(): readonly FakeFaceLibrary[] {
    return this.faceLibraries;
  }

  /** Card numbers of one person, sorted. */
  cardsOf(employeeNo: string): string[] {
    return [...this.cardHolders].filter(([, holder]) => holder === employeeNo).map(([cardNo]) => cardNo).sort();
  }

  /** Who holds the card, `undefined` — nobody. */
  cardHolder(cardNo: string): string | undefined {
    return this.cardHolders.get(cardNo);
  }

  /** A card put there by hand or by another program. */
  addCard(employeeNo: string, cardNo: string): void {
    this.cardHolders.set(cardNo, employeeNo);
  }

  /** People on the terminal, in the order they were added. */
  get users(): readonly FakeTerminalUser[] {
    return [...this.people.values()];
  }

  user(employeeNo: string): FakeTerminalUser | undefined {
    return this.people.get(employeeNo);
  }

  /** Someone put there by another program or by hand — a stranger to the system. */
  addUser(employeeNo: string, fields: Partial<Omit<FakeTerminalUser, 'employeeNo'>> = {}): void {
    this.people.set(employeeNo, {
      employeeNo,
      name: fields.name ?? `Stranger ${employeeNo}`,
      userType: 'normal',
      Valid: fields.Valid ?? { enable: true, beginTime: VALID_MIN, endTime: VALID_MAX, timeType: 'local' },
      password: fields.password ?? '',
      doorRight: '1',
      RightPlan: fields.RightPlan ?? [{ doorNo: 1, planTemplateNo: '1' }],
    });
  }

  /** Taken off the terminal by hand or by another program, with their cards and face (step 117). */
  removeUser(employeeNo: string): void {
    this.people.delete(employeeNo);
    this.dropCards(employeeNo);
    this.faces.delete(employeeNo);
  }

  /** Enabled segments of week plan N; `[]` — no access by it. */
  weekPlan(planNo: number): readonly FakeWeekPlanSegment[] {
    return this.weekPlans.get(planNo) ?? [];
  }

  template(templateNo: number): FakePlanTemplate | undefined {
    return this.templates.get(templateNo);
  }

  /**
   * How the next deletions go: `polls` answers of `processing` before the end;
   * `fail` — so many of them end `failed` (nobody deleted).
   */
  setDeleteBehaviour(behaviour: { polls?: number; fail?: number }): void {
    if (behaviour.polls !== undefined) this.deletePolls = behaviour.polls;
    if (behaviour.fail !== undefined) this.failDeletes = behaviour.fail;
  }

  /** The terminal forgot its deletion (a reboot): `DeleteProcess` is `taskNotExist`. */
  forgetDeleteTask(): void {
    this.deleteTask = null;
  }

  private refusing(handler: () => Response): Response {
    try {
      return handler();
    } catch (error) {
      if (error instanceof Refused) return error.response();
      if (error instanceof SyntaxError) return badJsonContent();
      throw error;
    }
  }

  private getWeekPlan(request: FakeAccessRequest): Response {
    const planNo = numberAt(request.url);
    if (planNo < 1 || planNo > WEEK_PLAN_MAX) return invalidId();
    const enabled = this.weekPlan(planNo);
    const slots = WEEKDAYS.flatMap((week) =>
      Array.from({ length: SEGMENTS_PER_DAY }, (_, index) => {
        const segment = enabled.find((item) => item.week === week && item.id === index + 1);
        return {
          week,
          id: index + 1,
          enable: segment !== undefined,
          TimeSegment: { beginTime: segment?.beginTime ?? '00:00:00', endTime: segment?.endTime ?? '00:00:00' },
          authenticationTimesEnabled: false,
          authenticationTimes: 0,
        };
      }),
    );
    return json(JSON.stringify({ UserRightWeekPlanCfg: { enable: true, WeekPlanCfg: slots } }, null, 2));
  }

  private putWeekPlan(request: FakeAccessRequest): Response {
    const planNo = numberAt(request.url);
    if (planNo < 1 || planNo > WEEK_PLAN_MAX) return invalidId();
    const body = JSON.parse(request.text()) as { UserRightWeekPlanCfg?: { WeekPlanCfg?: unknown } };
    const list = body.UserRightWeekPlanCfg?.WeekPlanCfg;
    if (!Array.isArray(list) || list.length > WEEKDAYS.length * SEGMENTS_PER_DAY) throw new Refused(badJsonContent);
    for (const item of list) {
      const slot = item as Record<string, unknown>;
      const segment = slot.TimeSegment as Record<string, unknown> | undefined;
      if (
        !WEEKDAYS.includes(slot.week as string) ||
        !Number.isInteger(slot.id) ||
        (slot.id as number) < 1 ||
        (slot.id as number) > SEGMENTS_PER_DAY ||
        typeof slot.enable !== 'boolean' ||
        seconds(segment?.beginTime) === null ||
        seconds(segment?.endTime) === null
      ) {
        throw new Refused(badJsonContent);
      }
    }
    const enabled = enabledSegments(list);
    for (const week of WEEKDAYS) {
      const day = enabled.filter((segment) => segment.week === week).map((s) => [seconds(s.beginTime)!, seconds(s.endTime)!] as const);
      day.sort((a, b) => a[0] - b[0]);
      // An empty or reversed segment, or one overlapping the previous (touching is fine) — recon В7.
      if (day.some(([begin, end], i) => begin >= end || (i > 0 && begin < day[i - 1]![1]))) {
        throw new Refused(() => json(sample('write/weekPlan-128-overlap.json'), 400));
      }
    }
    this.weekPlans.set(planNo, enabled);
    return ok();
  }

  private getTemplate(request: FakeAccessRequest): Response {
    const templateNo = numberAt(request.url);
    if (templateNo < 1 || templateNo > TEMPLATE_MAX) return invalidId();
    // A number never written: switched off, as recon read template 1024 back
    // after the refused Cyrillic name (empty name) — the rest is the fake's guess.
    const template = this.templates.get(templateNo) ?? { enable: false, templateName: '', weekPlanNo: 1, holidayGroupNo: '' };
    return json(JSON.stringify({ UserRightPlanTemplate: template }, null, 2));
  }

  private putTemplate(request: FakeAccessRequest): Response {
    const templateNo = numberAt(request.url);
    if (templateNo < 1 || templateNo > TEMPLATE_MAX) return invalidId();
    const body = JSON.parse(request.text()) as { UserRightPlanTemplate?: Record<string, unknown> };
    const template = body.UserRightPlanTemplate;
    if (
      template === undefined ||
      typeof template.enable !== 'boolean' ||
      typeof template.templateName !== 'string' ||
      !Number.isInteger(template.weekPlanNo) ||
      (template.weekPlanNo as number) < 1 ||
      (template.weekPlanNo as number) > WEEK_PLAN_MAX
    ) {
      throw new Refused(badJsonContent);
    }
    if (Buffer.byteLength(template.templateName) > TEMPLATE_NAME_MAX_BYTES) {
      throw new Refused(() => json(sample('write/template-1024-cyr32.json'), 400));
    }
    this.templates.set(templateNo, {
      enable: template.enable,
      templateName: template.templateName,
      weekPlanNo: template.weekPlanNo as number,
      holidayGroupNo: typeof template.holidayGroupNo === 'string' ? template.holidayGroupNo : '',
    });
    return ok();
  }

  private setUpUser(request: FakeAccessRequest): Response {
    const body = JSON.parse(request.text()) as { UserInfo?: Record<string, unknown> };
    const info = body.UserInfo;
    if (info === undefined) throw new Refused(badJsonContent);
    const { employeeNo, name, Valid: valid, RightPlan: rightPlan, password } = info as {
      employeeNo?: unknown;
      name?: unknown;
      Valid?: Record<string, unknown>;
      RightPlan?: unknown;
      password?: unknown;
    };
    const time = (value: unknown) =>
      typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(value) && value >= VALID_MIN && value <= VALID_MAX;
    if (
      typeof employeeNo !== 'string' ||
      !EMPLOYEE_NO.test(employeeNo) ||
      typeof name !== 'string' ||
      Buffer.byteLength(name) > NAME_MAX_BYTES ||
      valid === undefined ||
      !time(valid.beginTime) ||
      !time(valid.endTime) ||
      (valid.beginTime as string) > (valid.endTime as string) ||
      !Array.isArray(rightPlan) ||
      rightPlan.length > 1 ||
      (password !== undefined && (typeof password !== 'string' || !PIN.test(password)))
    ) {
      throw new Refused(badJsonContent);
    }
    const previous = this.people.get(employeeNo);
    this.people.set(employeeNo, {
      employeeNo,
      name,
      userType: typeof info.userType === 'string' ? info.userType : 'normal',
      Valid: {
        enable: valid.enable !== false,
        beginTime: valid.beginTime as string,
        endTime: valid.endTime as string,
        timeType: typeof valid.timeType === 'string' ? valid.timeType : 'local',
      },
      // Not sent — the pin stays; "" removes it (recon В8).
      password: password === undefined ? (previous?.password ?? '') : (password as string),
      doorRight: typeof info.doorRight === 'string' ? info.doorRight : '1',
      RightPlan: rightPlan as FakeTerminalUser['RightPlan'],
    });
    return ok();
  }

  private searchUsers(request: FakeAccessRequest): Response {
    const body = JSON.parse(request.text()) as { UserInfoSearchCond?: Record<string, unknown> };
    const cond = body.UserInfoSearchCond;
    if (cond === undefined || typeof cond.searchID !== 'string' || !Number.isInteger(cond.maxResults)) {
      throw new Refused(badJsonContent);
    }
    const wanted = Array.isArray(cond.EmployeeNoList)
      ? new Set((cond.EmployeeNoList as Array<{ employeeNo?: unknown }>).map((item) => item.employeeNo))
      : null;
    const matches = [...this.people.values()].filter((person) => wanted === null || wanted.has(person.employeeNo));
    const position = Math.max(0, Number(cond.searchResultPosition ?? 0) || 0);
    const size = Math.min(FAKE_USER_SEARCH_PAGE_LIMIT, Math.max(1, cond.maxResults as number));
    const page = matches.slice(position, position + size);
    const status = matches.length === 0 ? 'NO MATCH' : position + page.length < matches.length ? 'MORE' : 'OK';
    const search: Record<string, unknown> = {
      searchID: cond.searchID,
      responseStatusStrg: status,
      numOfMatches: page.length,
      totalMatches: matches.length,
    };
    if (page.length > 0) {
      search.UserInfo = page.map((person) => ({ ...person, numOfCard: this.cardsOf(person.employeeNo).length, numOfFace: this.faces.has(person.employeeNo) ? 1 : 0 }));
    }
    return json(JSON.stringify({ UserInfoSearch: search }, null, 2));
  }

  private deleteUsers(request: FakeAccessRequest): Response {
    // A refused deletion leaves no task behind (recon: `taskNotExist` right after).
    this.deleteTask = null;
    const body = JSON.parse(request.text()) as { UserInfoDetail?: { mode?: unknown; EmployeeNoList?: unknown } };
    const detail = body.UserInfoDetail;
    let employeeNos: readonly string[] | 'all';
    if (detail?.mode === 'all') {
      employeeNos = 'all';
    } else if (detail?.mode === 'byEmployeeNo' && Array.isArray(detail.EmployeeNoList)) {
      const list = (detail.EmployeeNoList as Array<{ employeeNo?: unknown }>).map((item) => item.employeeNo);
      // One bad number refuses the whole list (ADR-0011, п. 17).
      if (list.length === 0 || list.length > DELETE_LIST_MAX || !list.every((no) => typeof no === 'string' && EMPLOYEE_NO.test(no))) {
        throw new Refused(badJsonContent);
      }
      employeeNos = list as string[];
    } else {
      throw new Refused(badJsonContent);
    }
    const outcome = this.failDeletes > 0 ? 'failed' : 'success';
    if (this.failDeletes > 0) this.failDeletes -= 1;
    this.deleteTask = { pollsLeft: this.deletePolls, outcome, employeeNos, applied: false };
    return ok();
  }

  /**
   * `UserInfo/Delete` (разведка В22): синхронно, список до 30 номеров; люди
   * уходят с картами и лицом к ответу. Номера, которого нет, — не ошибка;
   * один недопустимый — отказ всего списка, как у `UserInfoDetail/Delete`.
   * Сбой терминала — общей подменой ответа (`inject`).
   */
  private deleteUsersNow(request: FakeAccessRequest): Response {
    const body = JSON.parse(request.text()) as { UserInfoDelCond?: { EmployeeNoList?: unknown } };
    const raw = body.UserInfoDelCond?.EmployeeNoList;
    if (!Array.isArray(raw)) throw new Refused(badJsonContent);
    const list = (raw as Array<{ employeeNo?: unknown }>).map((item) => item.employeeNo);
    if (list.length === 0 || list.length > DELETE_COND_LIST_MAX || !list.every((no) => typeof no === 'string' && EMPLOYEE_NO.test(no))) {
      throw new Refused(badJsonContent);
    }
    for (const employeeNo of list as string[]) this.removeUser(employeeNo);
    this.deletesNow += 1;
    return ok();
  }

  /**
   * `ClearPlansCfg` with the user-right flags (steps 116, 221) as the live
   * terminal did it (recon В32 (г)): every week plan emptied, every template —
   * the factory 1 and 2 too — `enable false`, `weekPlanNo 0`. People, cards and
   * faces stay; their `RightPlan` is not touched.
   */
  private clearPlans(request: FakeAccessRequest): Response {
    const body = JSON.parse(request.text()) as { ClearPlansCfg?: { ClearFlags?: Record<string, unknown> } };
    const flags = body.ClearPlansCfg?.ClearFlags;
    if (flags === undefined || typeof flags !== 'object' || flags === null) throw new Refused(badJsonContent);
    if (flags.userRightWeekPlan === true) this.weekPlans.clear();
    if (flags.userRightTemplate === true) {
      for (const [templateNo, template] of this.templates) {
        this.templates.set(templateNo, { ...template, enable: false, weekPlanNo: 0 });
      }
    }
    this.plansCleared += 1;
    return ok();
  }

  private setUpCard(request: FakeAccessRequest): Response {
    const body = JSON.parse(request.text()) as { CardInfo?: Record<string, unknown> };
    const card = body.CardInfo;
    const employeeNo = card?.employeeNo;
    const cardNo = card?.cardNo;
    if (
      typeof employeeNo !== 'string' ||
      !this.people.has(employeeNo) ||
      typeof cardNo !== 'string' ||
      !CARD_NO.test(cardNo) ||
      (card!.cardType !== undefined && card!.cardType !== 'normalCard')
    ) {
      throw new Refused(badJsonContent);
    }
    // Someone else's card: the same bare refusal (recon `card-taken-by-a`).
    const holder = this.cardHolders.get(cardNo);
    if (holder !== undefined && holder !== employeeNo) throw new Refused(badJsonContent);
    this.cardHolders.set(cardNo, employeeNo);
    return ok();
  }

  private deleteCards(request: FakeAccessRequest): Response {
    const body = JSON.parse(request.text()) as { CardInfoDelCond?: Record<string, unknown> };
    const cond = body.CardInfoDelCond;
    if (cond === undefined) throw new Refused(badJsonContent);
    const employeeNos = listOf(cond.EmployeeNoList, 'employeeNo', EMPLOYEE_NO);
    const cardNos = listOf(cond.CardNoList, 'cardNo', CARD_NO);
    if (employeeNos === null && cardNos === null) throw new Refused(badJsonContent);
    for (const [cardNo, holder] of this.cardHolders) {
      if (employeeNos?.has(holder) || cardNos?.has(cardNo)) this.cardHolders.delete(cardNo);
    }
    return ok();
  }

  private searchCards(request: FakeAccessRequest): Response {
    const body = JSON.parse(request.text()) as { CardInfoSearchCond?: Record<string, unknown> };
    const cond = body.CardInfoSearchCond;
    if (cond === undefined || typeof cond.searchID !== 'string' || !Number.isInteger(cond.maxResults)) {
      throw new Refused(badJsonContent);
    }
    const employeeNos = listOf(cond.EmployeeNoList, 'employeeNo', EMPLOYEE_NO);
    const cardNos = listOf(cond.CardNoList, 'cardNo', CARD_NO);
    const matches = [...this.cardHolders]
      .filter(([cardNo, holder]) => (employeeNos === null || employeeNos.has(holder)) && (cardNos === null || cardNos.has(cardNo)))
      .map(([cardNo, employeeNo]) => ({ employeeNo, cardNo, leaderCard: '', cardType: 'normalCard' }));
    const position = Math.max(0, Number(cond.searchResultPosition ?? 0) || 0);
    const size = Math.min(CARD_LIST_MAX, Math.max(1, cond.maxResults as number));
    const page = matches.slice(position, position + size);
    const search: Record<string, unknown> = {
      searchID: cond.searchID,
      responseStatusStrg: matches.length === 0 ? 'NO MATCH' : position + page.length < matches.length ? 'MORE' : 'OK',
      numOfMatches: page.length,
      totalMatches: matches.length,
    };
    if (page.length > 0) search.CardInfo = page;
    return json(JSON.stringify({ CardInfoSearch: search }, null, 2));
  }

  private listFaceLibraries(request: FakeAccessRequest): Response {
    if (request.url.searchParams.get('format') !== 'json') return notSupport();
    const body: Record<string, unknown> = { statusCode: 1, statusString: 'OK', subStatusCode: 'ok' };
    if (this.faceLibraries.length > 0) body.FDLib = this.faceLibraries;
    return json(JSON.stringify(body, null, 2));
  }

  private createFaceLibrary(request: FakeAccessRequest): Response {
    if (request.url.searchParams.get('format') !== 'json') return notSupport();
    const body = JSON.parse(request.text()) as Record<string, unknown>;
    if ((body.faceLibType !== 'blackFD' && body.faceLibType !== 'infraredFD') || typeof body.name !== 'string' || body.name.length > 48) {
      throw new Refused(badJsonContent);
    }
    const fdid = String(Math.max(0, ...this.faceLibraries.map((library) => Number(library.FDID))) + 1);
    this.faceLibraries.push({ FDID: fdid, faceLibType: body.faceLibType, name: body.name });
    return json(JSON.stringify({ statusCode: 1, statusString: 'OK', subStatusCode: 'ok', FDID: fdid }, null, 2));
  }

  private setUpFace(request: FakeAccessRequest): Response {
    if (request.url.searchParams.get('format') !== 'json') return notSupport();
    if (request.body.length > FAKE_FACE_CUT_OFF_BYTES) return cutOff();
    const parts = parseMultipart(request.body);
    const recordPart = parts?.find((part) => part.name === 'FaceDataRecord');
    const image = parts?.find((part) => part.name === 'img')?.body;
    if (recordPart === undefined || image === undefined) throw new Refused(badJsonContent);
    const record = JSON.parse(new TextDecoder().decode(recordPart.body)) as Record<string, unknown>;
    const library = this.faceLibraries.find((item) => item.FDID === record.FDID);
    const fpid = record.FPID;
    if (
      library === undefined ||
      library.faceLibType !== 'blackFD' ||
      record.faceLibType !== 'blackFD' ||
      typeof fpid !== 'string' ||
      !EMPLOYEE_NO.test(fpid) ||
      !this.people.has(fpid)
    ) {
      throw new Refused(badJsonContent);
    }
    const notAFace = () => json(sample('write/with-existing-people-face-not-a-face.json'), 400);
    if (this.unclearFaces.has(sha256(image))) throw new Refused(badJsonContent);
    if (image[0] !== 0xff || image[1] !== 0xd8 || image[2] !== 0xff || this.notFaces.has(sha256(image))) throw new Refused(notAFace);
    for (const [holder, face] of this.faces) {
      if (holder !== fpid && Buffer.from(face).equals(Buffer.from(image))) {
        throw new Refused(() => json(sample('write/with-existing-people-face-a-small.json'), 400));
      }
    }
    this.faces.set(fpid, image);
    return ok();
  }

  private deleteFace(request: FakeAccessRequest): Response {
    const { searchParams } = request.url;
    if (searchParams.get('format') !== 'json') return notSupport();
    const library = this.faceLibraries.find((item) => item.FDID === searchParams.get('FDID'));
    if (library === undefined || library.faceLibType !== searchParams.get('faceLibType')) throw new Refused(badJsonContent);
    const body = JSON.parse(request.text()) as { FPID?: unknown };
    if (!Array.isArray(body.FPID) || body.FPID.length === 0) throw new Refused(badJsonContent);
    const fpids = (body.FPID as Array<{ value?: unknown }>).map((item) => item?.value);
    if (!fpids.every((fpid) => typeof fpid === 'string' && EMPLOYEE_NO.test(fpid))) throw new Refused(badJsonContent);
    for (const fpid of fpids as string[]) this.faces.delete(fpid);
    return ok();
  }

  private dropCards(employeeNo: string): void {
    for (const [cardNo, holder] of this.cardHolders) if (holder === employeeNo) this.cardHolders.delete(cardNo);
  }

  private deleteProcess(): Response {
    const task = this.deleteTask;
    if (task === null) return taskNotExist();
    if (task.pollsLeft > 0) {
      task.pollsLeft -= 1;
      return json(sample('write/delete-b-deleteProcess-first.json'));
    }
    if (task.outcome === 'success' && !task.applied) {
      task.applied = true;
      // Cards and faces go with their person (ISAPI 7.11.2.6).
      if (task.employeeNos === 'all') {
        this.people.clear();
        this.cardHolders.clear();
        this.faces.clear();
      } else {
        for (const employeeNo of task.employeeNos) {
          this.people.delete(employeeNo);
          this.dropCards(employeeNo);
          this.faces.delete(employeeNo);
        }
      }
    }
    if (task.outcome === 'failed') return json(JSON.stringify({ UserInfoDetailDeleteProcess: { status: 'failed' } }, null, 2));
    return json(sample('write/delete-b-deleteProcess-last.json'));
  }
}

/** The terminal's answer to FDLib without `?format=json` — the recon sample itself (faces/fdlib.alt.xml). */
function notSupport(): Response {
  return new Response(sample('faces/fdlib.alt.xml'), { status: 404, headers: { 'Content-Type': 'application/xml' } });
}

/**
 * The connection reset without an answer, as the terminal does to an
 * oversized face (recon В10) — the same trick as the device's `drop` fault
 * (a body stream failing before its first byte).
 */
function cutOff(): Response {
  return new Response(
    new ReadableStream({
      pull(controller) {
        controller.error();
      },
    }),
  );
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

type MultipartPart = { name: string | undefined; body: Uint8Array };

/**
 * `multipart/form-data` of `FDSetUp`, by bytes: the picture is binary. The
 * boundary is the first line — what the terminal reads it by is its own
 * business; the fake needs no header for it. `null` — not multipart.
 */
function parseMultipart(body: Uint8Array): MultipartPart[] | null {
  const text = Buffer.from(body);
  const firstLineEnd = text.indexOf('\r\n');
  if (firstLineEnd < 3 || text[0] !== 0x2d || text[1] !== 0x2d) return null;
  const delimiter = Buffer.concat([Buffer.from('\r\n'), text.subarray(0, firstLineEnd)]);
  const parts: MultipartPart[] = [];
  let at = firstLineEnd + 2;
  for (;;) {
    const headersEnd = text.indexOf('\r\n\r\n', at);
    if (headersEnd === -1) return null;
    const headers = text.subarray(at, headersEnd).toString('latin1');
    const end = text.indexOf(delimiter, headersEnd + 4);
    if (end === -1) return null;
    parts.push({ name: /name="([^"]*)"/i.exec(headers)?.[1], body: new Uint8Array(text.subarray(headersEnd + 4, end)) });
    at = end + delimiter.length;
    if (text[at] === 0x2d && text[at + 1] === 0x2d) return parts;
    at += 2;
  }
}

/** `EmployeeNoList` / `CardNoList` of a card condition: `null` — absent; a bad list refuses the request. */
function listOf(value: unknown, field: 'employeeNo' | 'cardNo', pattern: RegExp): Set<string> | null {
  if (value === undefined) return null;
  if (!Array.isArray(value) || value.length === 0 || value.length > CARD_LIST_MAX) throw new Refused(badJsonContent);
  const items = (value as Array<Record<string, unknown>>).map((item) => item?.[field]);
  if (!items.every((item) => typeof item === 'string' && pattern.test(item))) throw new Refused(badJsonContent);
  return new Set(items as string[]);
}

function numberAt(url: URL): number {
  return Number(url.pathname.slice(url.pathname.lastIndexOf('/') + 1));
}

/** `HH:MM:SS` → seconds, `24:00:00` at most; anything else `null`. */
function seconds(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{2}):(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const [h, m, s] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (m > 59 || s > 59) return null;
  const total = h * 3600 + m * 60 + s;
  return total <= 24 * 3600 ? total : null;
}

function enabledSegments(list: readonly unknown[]): FakeWeekPlanSegment[] {
  return list
    .map((item) => item as { week: string; id: number; enable: boolean; TimeSegment: { beginTime: string; endTime: string } })
    .filter((slot) => slot.enable)
    .map((slot) => ({ week: slot.week, id: slot.id, beginTime: slot.TimeSegment.beginTime, endTime: slot.TimeSegment.endTime }));
}
