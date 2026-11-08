import type { IsapiClient, IsapiMethod } from '../isapi/isapi-client';
import { IsapiError, stripQuery } from '../isapi/isapi-errors';
import { buildFaceDataRecord, faceSetUpBody, type TerminalCardInfo } from '../payload/card-face';
import { userInfoSetUpBody, type TerminalUser } from '../payload/user-info';
import { buildWeekPlan, type TerminalPlanTemplate, type TerminalWeekPlan } from '../payload/week-plan';
import type {
  AccessDeviceDriver,
  DeleteUsersOptions,
  DriverCallOptions,
  ListedTerminalUser,
  TerminalUserPage,
} from './access-device-driver';
import type { DriverLimits } from './driver-limits';

/**
 * `AccessDeviceDriver` over ISAPI (steps 110, 113, 114; stage2 plan, «Раунды»;
 * ADR-0011, п. 11–17; ADR-0018).
 *
 * Bodies come from the builders in `payload/`; the ones that are not the
 * image of any data — the switched-off template, the delete list, the search —
 * are built here (ADR-0018, «Что не делается»). Nothing of a request or an
 * answer is logged or put into an error: IsapiError carries method, path
 * without query and the device's status codes only.
 */

const WEEK_PLAN_PATH = (planNo: number) => `/ISAPI/AccessControl/UserRightWeekPlanCfg/${planNo}?format=json`;
const PLAN_TEMPLATE_PATH = (templateNo: number) => `/ISAPI/AccessControl/UserRightPlanTemplate/${templateNo}?format=json`;
const USER_SET_UP_PATH = '/ISAPI/AccessControl/UserInfo/SetUp?format=json';
const USER_SEARCH_PATH = '/ISAPI/AccessControl/UserInfo/Search?format=json';
const USER_DELETE_PATH = '/ISAPI/AccessControl/UserInfoDetail/Delete?format=json';
const USER_DELETE_LIST_PATH = '/ISAPI/AccessControl/UserInfo/Delete?format=json';
const USER_DELETE_PROCESS_PATH = '/ISAPI/AccessControl/UserInfoDetail/DeleteProcess?format=json';
const CLEAR_PLANS_PATH = '/ISAPI/AccessControl/ClearPlansCfg?format=json';
const CARD_SET_UP_PATH ='/ISAPI/AccessControl/CardInfo/SetUp?format=json';
const CARD_DELETE_PATH = '/ISAPI/AccessControl/CardInfo/Delete?format=json';
const CARD_SEARCH_PATH = '/ISAPI/AccessControl/CardInfo/Search?format=json';
// FDLib is JSON only with `?format=json` — without it 404 `notSupport` (recon В1).
const FACE_LIBRARIES_PATH = '/ISAPI/Intelligent/FDLib?format=json';
const FACE_SET_UP_PATH = '/ISAPI/Intelligent/FDLib/FDSetUp?format=json';
const FACE_DELETE_PATH = (fdid: string) => `/ISAPI/Intelligent/FDLib/FDSearch/Delete?format=json&FDID=${fdid}&faceLibType=blackFD`;
/** The name of a library the system makes: `FDNameMaxLen` is 48 (faces/fdlib-capabilities.json). */
const FACE_LIBRARY_NAME = 'reflex';
// Канал 1 — единственный у F-KD-3323PMC, `G.711ulaw` (разведка 173, Д1, Д5).
/** Ответ и отбой вызова «Центра» (разведка 173, Д3: `call/callSignal-*.json`). `reject` не шлём: «линия занята» (ADR-0042). */
const CALL_SIGNAL_PATH = '/ISAPI/VideoIntercom/callSignal?format=json';
const TALK_OPEN_PATH = '/ISAPI/System/TwoWayAudio/channels/1/open';
const TALK_CLOSE_PATH = (sessionId: string | null) =>
  `/ISAPI/System/TwoWayAudio/channels/1/close${sessionId === null ? '' : `?sessionId=${encodeURIComponent(sessionId)}`}`;
/**
 * Кадр видеоканала JPEG (разведка Д13: `channels/101/picture` ≈34 КБ за ≈0,2 с;
 * `channels/1/picture` — 404). Снимок звонящего у пропущенного вызова (шаг 217).
 */
const PICTURE_PATH = (channel: string) => `/ISAPI/Streaming/channels/${encodeURIComponent(channel)}/picture`;
/** Кадр 1280×720 — десятки КБ; больше — не кадр, а что-то не то. */
const PICTURE_MAX_BYTES = 1024 * 1024;

export type IsapiDriverSettings = {
  /** Between `DeleteProcess` polls. Recon В11: two people took ~540 ms, two polls at 500 ms. */
  deletePollMs: number;
  /**
   * How long one delete list may run before the outcome is called unknown. Not
   * measured for a full list of 1500 (recon deleted two); the timeout only
   * ends the wait — repeating the delete is harmless (idempotent, ISAPI 7.11.2.6).
   */
  deleteTimeoutMs: number;
};

export const DEFAULT_ISAPI_DRIVER_SETTINGS: IsapiDriverSettings = {
  deletePollMs: 500,
  deleteTimeoutMs: 120_000,
};

export class IsapiDriver implements AccessDeviceDriver {
  private readonly settings: IsapiDriverSettings;
  /** The visible-light library, once found or made: a driver lives one round, faces of a round share it. */
  private faceLibraryId: string | null = null;

  /**
   * @param limits `null` — драйвер только для разговора (`openTalk`/`closeTalk`,
   *   шаг 176): лимиты сверки ему не нужны, и разговор не ждёт, пока терминал
   *   сообщит размеры страниц и пачек.
   */
  constructor(
    private readonly client: IsapiClient,
    private readonly limits: DriverLimits | null,
    settings: Partial<IsapiDriverSettings> = {},
  ) {
    this.settings = { ...DEFAULT_ISAPI_DRIVER_SETTINGS, ...settings };
  }

  private get syncLimits(): DriverLimits {
    if (this.limits === null) throw new Error('IsapiDriver built without device limits cannot sync');
    return this.limits;
  }

  async writeWeekPlan(planNo: number, plan: TerminalWeekPlan, options: DriverCallOptions = {}): Promise<void> {
    this.assertTemplateNo(planNo);
    await this.send('PUT', WEEK_PLAN_PATH(planNo), JSON.stringify(plan), options);
  }

  async writePlanTemplate(templateNo: number, template: TerminalPlanTemplate, options: DriverCallOptions = {}): Promise<void> {
    this.assertTemplateNo(templateNo);
    // One number for the pair (ADR-0011, п. 14): a template pointing at another
    // plan is a bug that would give a group someone else's schedule.
    if (template.UserRightPlanTemplate.weekPlanNo !== templateNo) {
      throw new RangeError('template must point at the week plan of its own number');
    }
    await this.send('PUT', PLAN_TEMPLATE_PATH(templateNo), JSON.stringify(template), options);
  }

  /**
   * The plan first: from that request on nobody gets through by it, whatever
   * the terminal makes of a person on a switched-off template (not checked in
   * recon) — access goes before the number does (plan, principle 6).
   *
   * The template body is the one recon cleaned up with (`cleanup-template`,
   * accepted): switched off, no name, still on its own plan.
   */
  async disableTemplate(templateNo: number, options: DriverCallOptions = {}): Promise<void> {
    this.assertTemplateNo(templateNo);
    await this.send('PUT', WEEK_PLAN_PATH(templateNo), JSON.stringify(buildWeekPlan([])), options);
    const off = { UserRightPlanTemplate: { enable: false, templateName: '', weekPlanNo: templateNo, holidayGroupNo: '' } };
    await this.send('PUT', PLAN_TEMPLATE_PATH(templateNo), JSON.stringify(off), options);
  }

  async setUpUser(user: TerminalUser, pin: string | null, options: DriverCallOptions = {}): Promise<void> {
    // The body with the pin lives only in this call: built, sent, dropped.
    await this.send('PUT', USER_SET_UP_PATH, userInfoSetUpBody(user, pin), options);
  }

  /**
   * `UserInfo/Delete` пачками размера устройства (`UserInfoDelCond`, 30 у
   * F-KD-3323PMC), одна за другой; ответ приходит, когда пачка удалена — без
   * `DeleteProcess`. Список в 1500 (`UserInfoDetail/Delete`) медленнее
   * (24 с на 236 против 19 с пачками, разведка В22) и отзывает всех разом в
   * конце, а пачки — первых через ~2 с.
   */
  async deleteUsers(employeeNos: readonly string[], options: DeleteUsersOptions = {}): Promise<void> {
    const unique = [...new Set(employeeNos)];
    // One bad number fails the whole list (ADR-0011, п. 17) — and would look
    // like any other `badJsonContent`. Our numbers are digits; a wrong one is a bug.
    for (const employeeNo of unique) this.assertEmployeeNo(employeeNo);

    const total = unique.length;
    let done = 0;
    for (let start = 0; start < total; start += this.syncLimits.userDeleteBatchSize) {
      const batch = unique.slice(start, start + this.syncLimits.userDeleteBatchSize);
      const body = { UserInfoDelCond: { EmployeeNoList: batch.map((employeeNo) => ({ employeeNo })) } };
      await this.send('PUT', USER_DELETE_LIST_PATH, JSON.stringify(body), options);
      done += batch.length;
      options.onProgress?.({ done, total });
    }
  }

  /**
   * The bodies of the recon script's `wipe` (recon-write.ts): `mode: all` of
   * `UserInfoDetail/Delete` (recon В11 lists the mode, the delete it ran was
   * `byEmployeeNo`) and `ClearPlansCfg` with the two user-right flags.
   * `mode: all` проверен на живом терминале (разведка В22), `ClearPlansCfg` — в В32 (г).
   *
   * People first: from that request on nobody gets through; the plans are
   * cleared after, when nothing on the terminal refers to them.
   */
  async clearAll(options: DriverCallOptions = {}): Promise<void> {
    await this.deleteAllUsers(options);
    await this.clearPlans(options);
  }

  /** Тело проверено на живом терминале (разведка В32 (г)): `statusCode 1`, люди, карты и лица на месте. */
  async clearPlans(options: DriverCallOptions = {}): Promise<void> {
    const clear = { ClearPlansCfg: { ClearFlags: { userRightWeekPlan: true, userRightTemplate: true } } };
    await this.send('PUT', CLEAR_PLANS_PATH, JSON.stringify(clear), options);
  }

  /** `mode: all` — проверено на живом терминале (разведка В22): люди, карты и лица за 0,3 с. */
  async deleteAllUsers(options: DriverCallOptions = {}): Promise<void> {
    await this.send('PUT', USER_DELETE_PATH, JSON.stringify({ UserInfoDetail: { mode: 'all' } }), options);
    await this.awaitDeletion(options, () => undefined);
  }

  /** The body recon deleted by (`card-delete-by-employee`, accepted; the person's cards were gone). */
  async deleteCards(employeeNo: string, options: DriverCallOptions = {}): Promise<void> {
    this.assertEmployeeNo(employeeNo);
    const body = { CardInfoDelCond: { EmployeeNoList: [{ employeeNo }] } };
    await this.send('PUT', CARD_DELETE_PATH, JSON.stringify(body), options);
  }

  /**
   * The number goes as stored, leading zeros included: the terminal keeps the
   * string it was given and reports the same string in passage events (recon
   * В9), so there is nothing to normalize on the way — `buildCardInfo` only
   * refuses a number that is not a stored one.
   *
   * The terminal answers a card held by someone else with the same bare
   * `badJsonContent` as any invalid value (recon В9 `card-taken-by-a`). A
   * search by the number tells them apart (ADR-0011, п. 6): held by another
   * person — class b, it will be freed by the rounds that serve the holder;
   * otherwise the refusal stays class a.
   */
  async setUpCard(card: TerminalCardInfo, options: DriverCallOptions = {}): Promise<void> {
    this.assertEmployeeNo(card.CardInfo.employeeNo);
    try {
      await this.send('PUT', CARD_SET_UP_PATH, JSON.stringify(card), options);
    } catch (error) {
      if (!(error instanceof IsapiError) || error.subStatusCode !== 'badJsonContent') throw error;
      const holder = await this.cardHolder(card.CardInfo.cardNo, options, error);
      if (holder === null || holder === card.CardInfo.employeeNo) throw error;
      // ISAPI's own code for this case: the operator reads «cardNoAlreadyExist»
      // instead of a `badJsonContent` that says nothing (step 118 shows it).
      throw new IsapiError({ ...detailsOf(error), errorClass: 'conflict', subStatusCode: 'cardNoAlreadyExist' });
    }
  }

  /**
   * Who holds the card on the terminal, `null` — nobody. The search by
   * `CardNoList` is in the capabilities (cards/capabilities.json) but recon
   * searched by `EmployeeNoList` only; a device that refuses it leaves the
   * refusal as it was (class a) — except a transient failure of the search
   * itself, which is thrown: the round retries the whole write.
   */
  private async cardHolder(cardNo: string, options: DriverCallOptions, refusal: IsapiError): Promise<string | null> {
    const body = {
      CardInfoSearchCond: { searchID: crypto.randomUUID(), searchResultPosition: 0, maxResults: 1, CardNoList: [{ cardNo }] },
    };
    let answer: unknown;
    try {
      answer = (await this.send('POST', CARD_SEARCH_PATH, JSON.stringify(body), options)).json();
    } catch (error) {
      if (error instanceof IsapiError && (error.errorClass === 'transient' || error.errorClass === 'unknownOutcome')) throw error;
      throw refusal;
    }
    const holders = parseCardHolders(answer);
    if (holders === null) throw refusal;
    return holders.get(cardNo) ?? null;
  }

  /**
   * FDSetUp puts the face under its FPID, adding or replacing (the ISAPI
   * reference, `FDSetUp`): recon did not see a replacement — its first
   * upload was cut off for size and the second refused as a duplicate —
   * phase 2 takes the old face off before a new one anyway.
   *
   * Refusals keep their classes (`isapi-errors.ts`): `alreadyExistThisFace`
   * — conflict (b); `SubpicAnalysisModelingError` and other face-quality codes
   * — data (a). The multipart upload has the `upload` timeout (30 s): the
   * terminal answers after modelling the face (243 ms in recon).
   */
  async setUpFace(employeeNo: string, jpeg: Uint8Array, options: DriverCallOptions = {}): Promise<void> {
    this.assertEmployeeNo(employeeNo);
    const fdid = await this.faceLibrary(options);
    const { body, contentType } = faceSetUpBody(buildFaceDataRecord(employeeNo, fdid), jpeg);
    await this.client.request({ method: 'PUT', path: FACE_SET_UP_PATH, body, contentType, timeout: 'upload', signal: options.signal });
  }

  /**
   * `FDSearch/Delete` by FPID — the ISAPI reference's way; recon did not
   * delete a single face (open question of step 129, ADR-0011). A FPID with
   * no face is no error there either: the delete is by condition.
   */
  async deleteFace(employeeNo: string, options: DriverCallOptions = {}): Promise<void> {
    this.assertEmployeeNo(employeeNo);
    const fdid = await this.faceLibrary(options);
    await this.send('PUT', FACE_DELETE_PATH(fdid), JSON.stringify({ FPID: [{ value: employeeNo }] }), options);
  }

  /**
   * The id of the visible-light library (`blackFD`) — the one people are
   * recognized by (recon В10: `FDID=1` on F-KD-3323PMC, made by the factory).
   * A terminal without one gets it made: `POST FDLib`, then the list read again
   * — the answer to the creation was not seen in recon, the list was.
   */
  private async faceLibrary(options: DriverCallOptions): Promise<string> {
    if (this.faceLibraryId !== null) return this.faceLibraryId;
    let fdid = await this.visibleFaceLibrary(options);
    if (fdid === null) {
      const body = { faceLibType: 'blackFD', name: FACE_LIBRARY_NAME, customInfo: '' };
      await this.send('POST', FACE_LIBRARIES_PATH, JSON.stringify(body), options);
      fdid = await this.visibleFaceLibrary(options);
      if (fdid === null) throw this.badResponse('POST', FACE_LIBRARIES_PATH);
    }
    this.faceLibraryId = fdid;
    return fdid;
  }

  private async visibleFaceLibrary(options: DriverCallOptions): Promise<string | null> {
    const libraries = parseFaceLibraries((await this.send('GET', FACE_LIBRARIES_PATH, undefined, options)).json());
    if (libraries === null) throw this.badResponse('GET', FACE_LIBRARIES_PATH);
    return libraries.find((library) => library.faceLibType === 'blackFD')?.fdid ?? null;
  }

  async listUsers(searchId: string, position: number, options: DriverCallOptions = {}): Promise<TerminalUserPage> {
    if (!Number.isSafeInteger(position) || position < 0) throw new RangeError('position must be a non-negative integer');
    const body = {
      UserInfoSearchCond: { searchID: searchId, searchResultPosition: position, maxResults: this.syncLimits.userSearchPageSize },
    };
    const response = await this.send('POST', USER_SEARCH_PATH, JSON.stringify(body), options);
    // The parsed answer holds every pin of the page (ADR-0011, п. 13): only
    // the numbers and names are copied out, the rest goes with `response`.
    const page = parseUserSearchPage(response.json());
    if (page === null) throw this.badResponse('POST', USER_SEARCH_PATH);
    return page;
  }

  /**
   * Polls `DeleteProcess` until the terminal says `success`.
   *
   * - `failed` — `taskFailed`, transient: the list is ours and valid, so it is
   *   the terminal's moment, and deleting again is harmless;
   * - `taskNotExist` after the delete was accepted — the terminal lost the
   *   task (a reboot): `unknownOutcome`, delete again. On its own the code is
   *   class c (statusCode 4) — here it is not about the device's abilities;
   * - no answer in `deleteTimeoutMs` — `timeout`, `unknownOutcome`.
   */
  private async awaitDeletion(options: DriverCallOptions, onPercent: (percent: number) => void): Promise<void> {
    const deadline = performance.now() + this.settings.deleteTimeoutMs;
    for (;;) {
      await delay(this.settings.deletePollMs, options.signal, USER_DELETE_PROCESS_PATH);
      let state: DeleteProcessState | null;
      try {
        state = parseDeleteProcess((await this.send('GET', USER_DELETE_PROCESS_PATH, undefined, options)).json());
      } catch (error) {
        if (error instanceof IsapiError && error.subStatusCode === 'taskNotExist') {
          throw new IsapiError({ ...detailsOf(error), errorClass: 'unknownOutcome' });
        }
        throw error;
      }
      if (state === null) throw this.badResponse('GET', USER_DELETE_PROCESS_PATH);
      if (state.status === 'success') return;
      if (state.status === 'failed') {
        throw new IsapiError({ kind: 'taskFailed', errorClass: 'transient', method: 'GET', path: stripQuery(USER_DELETE_PROCESS_PATH) });
      }
      if (state.percent !== null) onPercent(state.percent);
      if (performance.now() >= deadline) {
        throw new IsapiError({ kind: 'timeout', errorClass: 'unknownOutcome', method: 'GET', path: stripQuery(USER_DELETE_PROCESS_PATH) });
      }
    }
  }

  /**
   * Ответ — `<TwoWayAudioSession><sessionId>…</sessionId>` (разведка 173,
   * `intercom/talk/open.xml`: 32 символа `[a-z0-9]`). Без `sessionId` —
   * `null`: `audioData` и `close` уйдут без него. Не `sessionId` вида
   * терминала — `badResponse`: он попал бы в адрес запроса.
   */
  async openTalk(options: DriverCallOptions = {}): Promise<{ sessionId: string | null }> {
    const response = await this.send('PUT', TALK_OPEN_PATH, undefined, options);
    const sessionId = response.xml().childText('sessionId')?.trim() ?? '';
    if (sessionId === '') return { sessionId: null };
    if (!/^[A-Za-z0-9]{1,64}$/.test(sessionId)) throw this.badResponse('PUT', TALK_OPEN_PATH);
    return { sessionId };
  }

  async closeTalk(sessionId: string | null, options: DriverCallOptions = {}): Promise<void> {
    await this.send('PUT', TALK_CLOSE_PATH(sessionId), undefined, options);
  }

  /**
   * JPEG канала. Не JPEG (нет `FF D8` в начале) — `badResponse`: тело не
   * разбирается и никуда не пишется, кроме вызывающего.
   */
  async picture(channel: string, options: DriverCallOptions = {}): Promise<Uint8Array> {
    const path = PICTURE_PATH(channel);
    const response = await this.client.request({ method: 'GET', path, maxResponseBytes: PICTURE_MAX_BYTES, signal: options.signal });
    const body = response.body;
    if (body.length < 4 || body[0] !== 0xff || body[1] !== 0xd8) throw this.badResponse('GET', path);
    return body;
  }

  /** `answer` до `TwoWayAudio/open`, `hangUp` после `close` — порядок разведки 173. */
  async callSignal(cmdType: 'answer' | 'hangUp', options: DriverCallOptions = {}): Promise<void> {
    await this.send('PUT', CALL_SIGNAL_PATH, JSON.stringify({ CallSignal: { cmdType } }), options);
  }

  private send(method: IsapiMethod, path: string, body: string | undefined, options: DriverCallOptions) {
    return this.client.request({
      method,
      path,
      ...(body === undefined ? {} : { body, contentType: 'application/json' }),
      signal: options.signal,
    });
  }

  /**
   * Numbers 1 and 2 are the factory «access always / never» (ADR-0011, п. 14):
   * the allocator never gives them out, and the driver is the last place a bug
   * could turn "access never" into "access always" on a live terminal.
   */
  private assertTemplateNo(templateNo: number): void {
    if (!Number.isSafeInteger(templateNo) || templateNo < this.syncLimits.templateNoFirst || templateNo > this.syncLimits.templateNoLast) {
      throw new RangeError('template number is outside the range the device gives the system');
    }
  }

  private assertEmployeeNo(employeeNo: string): void {
    if (!/^[A-Za-z0-9]+$/.test(employeeNo) || employeeNo.length > this.syncLimits.employeeNoMaxLength) {
      throw new RangeError('employeeNo is not a terminal number');
    }
  }

  private badResponse(method: IsapiMethod, path: string): IsapiError {
    return new IsapiError({ kind: 'badResponse', errorClass: 'device', method, path: stripQuery(path) });
  }
}

type DeleteProcessState = { status: 'processing' | 'success' | 'failed'; percent: number | null };

/**
 * `{ "UserInfoDetailDeleteProcess": { "status": "processing" } }` (recon
 * write/delete-b-deleteProcess-*.json). `percent` is in the ISAPI reference
 * but F-KD-3323PMC did not send it — progress then moves by whole lists.
 * An unknown status is `null` — `badResponse`, not an endless poll.
 */
export function parseDeleteProcess(body: unknown): DeleteProcessState | null {
  if (!isRecord(body) || !isRecord(body.UserInfoDetailDeleteProcess)) return null;
  const { status, percent } = body.UserInfoDetailDeleteProcess;
  if (status !== 'processing' && status !== 'success' && status !== 'failed') return null;
  const value = typeof percent === 'string' ? Number(percent) : percent;
  const known = typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
  return { status, percent: known ? value : null };
}

/**
 * `UserInfoSearch` (recon users/search.json): `responseStatusStrg` `OK` /
 * `MORE` / `NO MATCH`, people in `UserInfo`. `null` — not a search answer, or
 * a person without a usable `employeeNo`: skipping one would make the deep
 * reconciliation miss a stranger on the terminal. A name that is not a string
 * is `''` — such a person is nobody's own at adoption (step 221), a stranger.
 * Only these two fields are copied: the rest of the person holds the pin.
 */
export function parseUserSearchPage(body: unknown): TerminalUserPage | null {
  if (!isRecord(body) || !isRecord(body.UserInfoSearch)) return null;
  const search = body.UserInfoSearch;
  const status = search.responseStatusStrg;
  if (status !== 'OK' && status !== 'MORE' && status !== 'NO MATCH') return null;
  const people = search.UserInfo === undefined ? [] : search.UserInfo;
  if (!Array.isArray(people)) return null;
  const users: ListedTerminalUser[] = [];
  for (const person of people) {
    if (!isRecord(person) || typeof person.employeeNo !== 'string' || person.employeeNo === '') return null;
    users.push({ employeeNo: person.employeeNo, name: typeof person.name === 'string' ? person.name : '' });
  }
  const total = search.totalMatches;
  return {
    users,
    totalMatches: typeof total === 'number' && Number.isSafeInteger(total) && total >= 0 ? total : users.length,
    more: status === 'MORE',
  };
}

/**
 * `CardInfoSearch` (recon cards/search.json): card number → employeeNo.
 * `NO MATCH` comes without `CardInfo`. `null` — not a search answer.
 */
export function parseCardHolders(body: unknown): Map<string, string> | null {
  if (!isRecord(body) || !isRecord(body.CardInfoSearch)) return null;
  const search = body.CardInfoSearch;
  const status = search.responseStatusStrg;
  if (status !== 'OK' && status !== 'MORE' && status !== 'NO MATCH') return null;
  const cards = search.CardInfo === undefined ? [] : search.CardInfo;
  if (!Array.isArray(cards)) return null;
  const holders = new Map<string, string>();
  for (const card of cards) {
    if (!isRecord(card) || typeof card.cardNo !== 'string' || typeof card.employeeNo !== 'string') return null;
    holders.set(card.cardNo, card.employeeNo);
  }
  return holders;
}

/**
 * `GET FDLib` (recon faces/fdlib.json): `{ FDLib: [{ FDID, faceLibType, name }] }`.
 * A terminal with no library may leave `FDLib` out — an empty list. `null` —
 * not a library list, or a library without a usable `FDID` (`buildFaceDataRecord`
 * takes digits only).
 */
export function parseFaceLibraries(body: unknown): Array<{ fdid: string; faceLibType: string }> | null {
  if (!isRecord(body)) return null;
  const list = body.FDLib === undefined ? [] : body.FDLib;
  if (!Array.isArray(list)) return null;
  const libraries: Array<{ fdid: string; faceLibType: string }> = [];
  for (const library of list) {
    if (!isRecord(library) || typeof library.faceLibType !== 'string') return null;
    const fdid = typeof library.FDID === 'number' ? String(library.FDID) : library.FDID;
    if (typeof fdid !== 'string' || !/^\d+$/.test(fdid)) return null;
    libraries.push({ fdid, faceLibType: library.faceLibType });
  }
  return libraries;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function detailsOf(error: IsapiError) {
  return {
    kind: error.kind,
    errorClass: error.errorClass,
    method: error.method,
    path: error.path,
    httpStatus: error.httpStatus,
    statusCode: error.statusCode,
    subStatusCode: error.subStatusCode,
    errorCode: error.errorCode,
    errorMsg: error.errorMsg,
  };
}

/** A pause the lane's signal can cut: shutdown must not wait out a poll. */
function delay(ms: number, signal: AbortSignal | undefined, path: string): Promise<void> {
  const aborted = () => new IsapiError({ kind: 'aborted', errorClass: 'unknownOutcome', method: 'GET', path: stripQuery(path) });
  if (signal?.aborted) return Promise.reject(aborted());
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(aborted());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
