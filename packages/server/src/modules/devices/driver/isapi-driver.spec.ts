import { afterAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expectRejects } from '../../../testing/expect-rejects';
import { notSupportResponse, startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { DEFAULT_ISAPI_TRANSPORT_SETTINGS, IsapiClient } from '../isapi/isapi-client';
import { IsapiError } from '../isapi/isapi-errors';
import { buildCardInfo } from '../payload/card-face';
import { buildTerminalUser, type TerminalUserInput } from '../payload/user-info';
import type { TerminalPayloadProfile } from '../payload/payload-profile';
import { buildPlanTemplate, buildWeekPlan, type TerminalWeekPlan } from '../payload/week-plan';
import type { DeleteProgress } from './access-device-driver';
import type { DriverLimits } from './driver-limits';
import {
  IsapiDriver,
  parseCardHolders,
  parseDeleteProcess,
  parseFaceLibraries,
  parseUserSearchPage,
  type IsapiDriverSettings,
} from './isapi-driver';

const RECON_DIR = join(import.meta.dir, '../../../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40');

// The driver against the fake terminal (step 110): what it sends, what the
// terminal is left with, and how the terminal's answers become error classes.

/** F-KD-3323PMC, from the step 85 capabilities (device-capabilities.spec.ts). */
const LIMITS: DriverLimits = {
  templateNoFirst: 3,
  templateNoLast: 128,
  employeeNoMaxLength: 32,
  userSearchPageSize: 30,
  userDeleteBatchSize: 30,
};

const PROFILE: TerminalPayloadProfile = { employeeNoMaxLength: 32, nameMaxBytes: 128, validMin: '2000-01-01', validMax: '2037-12-31' };

// Never a real pin — and never printed: assertions only check it is absent.
const PIN = '4817';

const devices: FakeIsapiDevice[] = [];

afterAll(async () => {
  await Promise.all(devices.map((device) => device.stop()));
});

function setup(limits: Partial<DriverLimits> = {}, settings: Partial<IsapiDriverSettings> = {}) {
  const fake = startFakeIsapiDevice();
  devices.push(fake);
  const client = new IsapiClient(fake.endpoint, fake.credentials, { label: 'driver', settings: DEFAULT_ISAPI_TRANSPORT_SETTINGS });
  const driver = new IsapiDriver(client, { ...LIMITS, ...limits }, { deletePollMs: 5, ...settings });
  // Path and method of what reached a handler — the handshake 401s are not requests.
  const sent = () => fake.journal.filter((record) => record.auth === 'ok').map((record) => `${record.method} ${record.path.split('?')[0]}`);
  return { fake, driver, sent };
}

function person(terminalNo: number, overrides: Partial<TerminalUserInput> = {}): TerminalUserInput {
  return {
    terminalNo,
    lastName: 'Иванов',
    firstName: 'Иван',
    middleName: 'Иванович',
    validFrom: '2026-01-01',
    validUntil: null,
    templateNo: 3,
    hasPin: false,
    ...overrides,
  };
}

async function expectIsapiError(action: () => Promise<unknown>): Promise<IsapiError> {
  const error = await expectRejects(action);
  expect(error).toBeInstanceOf(IsapiError);
  return error as IsapiError;
}

describe('недельные планы и шаблоны', () => {
  test('пара «план N + шаблон N»: терминал хранит склеенные интервалы и 24:00:00', async () => {
    const { fake, driver } = setup();
    const plan = buildWeekPlan([
      { weekday: 1, startMinute: 480, endMinute: 720 },
      { weekday: 1, startMinute: 720, endMinute: 1080 },
      { weekday: 7, startMinute: 1200, endMinute: 1440 },
    ]);

    await driver.writeWeekPlan(5, plan);
    await driver.writePlanTemplate(5, buildPlanTemplate(5));

    expect(fake.accessRights.weekPlan(5)).toEqual([
      { week: 'Monday', id: 1, beginTime: '08:00:00', endTime: '18:00:00' },
      { week: 'Sunday', id: 1, beginTime: '20:00:00', endTime: '24:00:00' },
    ]);
    expect(fake.accessRights.template(5)).toEqual({ enable: true, templateName: 'reflex-5', weekPlanNo: 5, holidayGroupNo: '' });
  });

  test('план переписывается целиком: день, которого нет в новом плане, пустеет', async () => {
    const { fake, driver } = setup();
    await driver.writeWeekPlan(3, buildWeekPlan([{ weekday: 1, startMinute: 0, endMinute: 60 }]));
    await driver.writeWeekPlan(3, buildWeekPlan([{ weekday: 2, startMinute: 0, endMinute: 60 }]));
    expect(fake.accessRights.weekPlan(3).map((segment) => segment.week)).toEqual(['Tuesday']);
  });

  test('пустое расписание — ни одного включённого слота: доступа нет', async () => {
    const { fake, driver } = setup();
    await driver.writeWeekPlan(3, buildWeekPlan([{ weekday: 3, startMinute: 0, endMinute: 1440 }]));
    await driver.writeWeekPlan(3, buildWeekPlan([]));
    expect(fake.accessRights.weekPlan(3)).toEqual([]);
  });

  test('заводские 1 и 2 и номера вне диапазона устройства не пишутся — запрос не уходит', async () => {
    const { fake, driver, sent } = setup();
    for (const no of [1, 2, 129, 0, 3.5]) {
      await expectRejects(() => driver.writeWeekPlan(no, buildWeekPlan([])));
      await expectRejects(() => driver.writePlanTemplate(no, buildPlanTemplate(Math.max(1, Math.floor(no)))));
      await expectRejects(() => driver.disableTemplate(no));
    }
    expect(sent()).toEqual([]);
    expect(fake.accessRights.template(1)?.templateName).toBe('Доступ всегда');
    expect(fake.accessRights.weekPlan(1)).not.toEqual([]);
  });

  test('шаблон, ссылающийся на чужой план, — ошибка программы, а не запрос', async () => {
    const { driver, sent } = setup();
    await expectRejects(() => driver.writePlanTemplate(4, buildPlanTemplate(5)));
    expect(sent()).toEqual([]);
  });

  test('выключение: сначала план без слотов, затем шаблон выключен', async () => {
    const { fake, driver, sent } = setup();
    await driver.writeWeekPlan(7, buildWeekPlan([{ weekday: 1, startMinute: 0, endMinute: 1440 }]));
    await driver.writePlanTemplate(7, buildPlanTemplate(7));
    fake.clearJournal();

    await driver.disableTemplate(7);

    expect(sent()).toEqual([
      'PUT /ISAPI/AccessControl/UserRightWeekPlanCfg/7',
      'PUT /ISAPI/AccessControl/UserRightPlanTemplate/7',
    ]);
    expect(fake.accessRights.weekPlan(7)).toEqual([]);
    expect(fake.accessRights.template(7)).toEqual({ enable: false, templateName: '', weekPlanNo: 7, holidayGroupNo: '' });
  });

  test('пересекающиеся интервалы терминал отвергает голым badJsonContent — класс «a»', async () => {
    // The builder joins overlaps; a hand-made plan shows what the terminal does without it.
    const { driver } = setup();
    const segment = (id: number, beginTime: string, endTime: string) => ({
      week: 'Monday' as const,
      id,
      enable: true,
      TimeSegment: { beginTime, endTime },
    });
    const overlapping: TerminalWeekPlan = {
      UserRightWeekPlanCfg: { enable: true, WeekPlanCfg: [segment(1, '08:00:00', '12:00:00'), segment(2, '11:00:00', '18:00:00')] },
    };
    const error = await expectIsapiError(() => driver.writeWeekPlan(3, overlapping));
    expect(error).toMatchObject({ kind: 'status', errorClass: 'data', subStatusCode: 'badJsonContent' });
  });

  test('номер за пределами терминала — invalidID, класс «c» (уровень устройства)', async () => {
    // The driver's own range is wider than the terminal's: the capabilities lied.
    const { driver } = setup({ templateNoLast: 200 });
    const error = await expectIsapiError(() => driver.writeWeekPlan(129, buildWeekPlan([])));
    expect(error).toMatchObject({ kind: 'status', errorClass: 'device', subStatusCode: 'invalidID' });
  });
});

describe('UserInfo SetUp', () => {
  test('добавляет человека: номер, ФИО, срок без смещения, шаблон, без пина — пустой password', async () => {
    const { fake, driver } = setup();
    await driver.setUpUser(buildTerminalUser(person(17), PROFILE), null);
    expect(fake.accessRights.user('17')).toEqual({
      employeeNo: '17',
      name: 'Иванов Иван Иванович',
      userType: 'normal',
      Valid: { enable: true, beginTime: '2026-01-01T00:00:00', endTime: '2037-12-31T23:59:59', timeType: 'local' },
      password: '',
      doorRight: '1',
      RightPlan: [{ doorNo: 1, planTemplateNo: '3' }],
    });
  });

  test('пин ставится и снимается: password уходит всегда, null — пустая строка', async () => {
    const { fake, driver } = setup();
    const withPin = buildTerminalUser(person(18, { hasPin: true }), PROFILE);
    await driver.setUpUser(withPin, PIN);
    expect(fake.accessRights.user('18')?.password === PIN).toBe(true);

    // The key does not decrypt the pin (step 115): no pin rather than a stale one.
    await driver.setUpUser(withPin, null);
    expect(fake.accessRights.user('18')?.password).toBe('');
  });

  test('повторный SetUp меняет, а не дублирует (идемпотентен)', async () => {
    const { fake, driver } = setup();
    await driver.setUpUser(buildTerminalUser(person(19), PROFILE), null);
    await driver.setUpUser(buildTerminalUser(person(19, { templateNo: 4, lastName: 'Петров' }), PROFILE), null);
    expect(fake.accessRights.users).toHaveLength(1);
    expect(fake.accessRights.user('19')).toMatchObject({ name: 'Петров Иван Иванович', RightPlan: [{ doorNo: 1, planTemplateNo: '4' }] });
  });

  test('отказ терминала — класс «a», и в ошибке нет ни пина, ни имени, ни тела', async () => {
    const { driver } = setup();
    // A profile wider than the terminal: the name passes the builder, the terminal refuses it.
    const longName = 'Щ'.repeat(70);
    const user = buildTerminalUser(person(20, { hasPin: true, lastName: longName }), { ...PROFILE, nameMaxBytes: 1000 });
    const error = await expectIsapiError(() => driver.setUpUser(user, PIN));
    expect(error).toMatchObject({ kind: 'status', errorClass: 'data', subStatusCode: 'badJsonContent' });
    const text = `${error.message} ${JSON.stringify(error)} ${error.path}`;
    expect(text.includes(PIN)).toBe(false);
    expect(text.includes(longName)).toBe(false);
    expect(text.includes('password')).toBe(false);
  });
});

describe('удаление людей', () => {
  test('UserInfo/Delete пачкой, синхронно: люди с картами и лицом уходят к ответу, без DeleteProcess', async () => {
    const { fake, driver, sent } = setup();
    for (const no of ['1', '2', '3']) fake.accessRights.addUser(no);
    fake.accessRights.addCard('3', '5550003');

    await driver.deleteUsers(['1', '3', '404']);

    expect(fake.accessRights.users.map((user) => user.employeeNo)).toEqual(['2']);
    expect(fake.accessRights.cardHolder('5550003')).toBeUndefined();
    expect(sent()).toEqual(['PUT /ISAPI/AccessControl/UserInfo/Delete']);
    const [body] = fake.journal.filter((r) => r.auth === 'ok' && r.method === 'PUT').map((r) => JSON.parse(new TextDecoder().decode(r.body)));
    expect(body).toEqual({ UserInfoDelCond: { EmployeeNoList: [{ employeeNo: '1' }, { employeeNo: '3' }, { employeeNo: '404' }] } });
  });

  test('один человек — пачка из одного', async () => {
    const { fake, driver, sent } = setup();
    fake.accessRights.addUser('1');
    await driver.deleteUsers(['1']);
    expect(fake.accessRights.users).toEqual([]);
    expect(sent()).toEqual(['PUT /ISAPI/AccessControl/UserInfo/Delete']);
  });

  test('список длиннее пачки устройства — пачки подряд, прогресс в людях', async () => {
    const { fake, driver, sent } = setup({ userDeleteBatchSize: 2 });
    for (let no = 1; no <= 5; no++) fake.accessRights.addUser(String(no));
    const progress: DeleteProgress[] = [];

    await driver.deleteUsers(['1', '2', '3', '4', '5', '5'], { onProgress: (p) => progress.push(p) });

    expect(fake.accessRights.users).toEqual([]);
    expect(sent()).toEqual(Array(3).fill('PUT /ISAPI/AccessControl/UserInfo/Delete'));
    expect(progress).toEqual([
      { done: 2, total: 5 },
      { done: 4, total: 5 },
      { done: 5, total: 5 },
    ]);
  });

  test('пачка размера устройства (30) — терминал её принимает', async () => {
    const { fake, driver } = setup();
    for (let no = 1; no <= 31; no++) fake.accessRights.addUser(String(no));
    await driver.deleteUsers(Array.from({ length: 31 }, (_, i) => String(i + 1)));
    expect(fake.accessRights.users).toEqual([]);
    expect(fake.accessRights.deletesNow).toBe(2);
  });

  test('пустой список — ни одного запроса', async () => {
    const { driver, sent } = setup();
    await driver.deleteUsers([]);
    expect(sent()).toEqual([]);
  });

  test('недопустимый номер не уходит на терминал: он свалил бы весь список', async () => {
    const { fake, driver, sent } = setup();
    fake.accessRights.addUser('1');
    for (const bad of ['1-2', 'тест', '', '1'.repeat(33)]) {
      await expectRejects(() => driver.deleteUsers(['1', bad]));
    }
    expect(sent()).toEqual([]);
    expect(fake.accessRights.users).toHaveLength(1);
  });

  test('терминал занят — ошибка временная, люди на месте, повтор безопасен', async () => {
    const { fake, driver } = setup();
    fake.accessRights.addUser('1');
    fake.inject({ kind: 'busy' }, { path: '/ISAPI/AccessControl/UserInfo/Delete', times: 1 });
    const error = await expectIsapiError(() => driver.deleteUsers(['1']));
    expect(error.errorClass).toBe('transient');
    expect(fake.accessRights.users).toHaveLength(1);

    await driver.deleteUsers(['1']);
    expect(fake.accessRights.users).toEqual([]);
  });
});

describe('все люди разом (mode: all)', () => {
  test('UserInfoDetail/Delete mode all до success; планы и шаблоны не трогаются', async () => {
    const { fake, driver, sent } = setup();
    fake.accessRights.addUser('1');
    fake.accessRights.addUser('A77');
    fake.accessRights.addCard('A77', '5550001');
    fake.accessRights.setDeleteBehaviour({ polls: 1 });

    await driver.deleteAllUsers();

    expect(fake.accessRights.users).toEqual([]);
    expect(fake.accessRights.cardHolder('5550001')).toBeUndefined();
    expect(fake.accessRights.plansCleared).toBe(0);
    expect(sent()).toEqual([
      'PUT /ISAPI/AccessControl/UserInfoDetail/Delete',
      'GET /ISAPI/AccessControl/UserInfoDetail/DeleteProcess',
      'GET /ISAPI/AccessControl/UserInfoDetail/DeleteProcess',
    ]);
  });

  test('DeleteProcess failed — taskFailed, временная: повтор безопасен, люди на месте', async () => {
    const { fake, driver } = setup();
    fake.accessRights.addUser('1');
    fake.accessRights.setDeleteBehaviour({ fail: 1 });
    const error = await expectIsapiError(() => driver.deleteAllUsers());
    expect(error).toMatchObject({ kind: 'taskFailed', errorClass: 'transient' });
    expect(fake.accessRights.users).toHaveLength(1);

    await driver.deleteAllUsers();
    expect(fake.accessRights.users).toEqual([]);
  });

  test('терминал потерял задачу (taskNotExist после принятого удаления) — исход неизвестен', async () => {
    const { fake, driver } = setup();
    fake.accessRights.addUser('1');
    fake.accessRights.setDeleteBehaviour({ polls: 5 });
    const original = fake.routeOf('GET', '/ISAPI/AccessControl/UserInfoDetail/DeleteProcess')!;
    fake.route('GET', '/ISAPI/AccessControl/UserInfoDetail/DeleteProcess', (request) => {
      fake.accessRights.forgetDeleteTask(); // a reboot between the PUT and the poll
      return original(request);
    });
    const error = await expectIsapiError(() => driver.deleteAllUsers());
    expect(error).toMatchObject({ kind: 'status', errorClass: 'unknownOutcome', subStatusCode: 'taskNotExist' });
  });

  test('удаление не закончилось за срок — timeout, исход неизвестен', async () => {
    const { fake, driver } = setup({}, { deleteTimeoutMs: 30 });
    fake.accessRights.addUser('1');
    fake.accessRights.setDeleteBehaviour({ polls: 1_000_000 });
    const error = await expectIsapiError(() => driver.deleteAllUsers());
    expect(error).toMatchObject({ kind: 'timeout', errorClass: 'unknownOutcome' });
  });

  test('сигнал очереди обрывает ожидание DeleteProcess', async () => {
    const { fake, driver } = setup({}, { deletePollMs: 50 });
    fake.accessRights.addUser('1');
    fake.accessRights.setDeleteBehaviour({ polls: 1_000_000 });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 120);
    const error = await expectIsapiError(() => driver.deleteAllUsers({ signal: controller.signal }));
    expect(error.kind).toBe('aborted');
  });
});

describe('полная очистка (принятие, шаг 116)', () => {
  test('сначала все люди (mode: all, до success), потом планы и шаблоны прав', async () => {
    const { fake, driver, sent } = setup();
    fake.accessRights.addUser('1');
    fake.accessRights.addUser('A77');
    fake.accessRights.addCard('A77', '5550001');
    fake.accessRights.setDeleteBehaviour({ polls: 1 });

    await driver.clearAll();

    expect(fake.accessRights.users).toEqual([]);
    expect(fake.accessRights.cardHolder('5550001')).toBeUndefined();
    expect(fake.accessRights.plansCleared).toBe(1);
    expect(sent()).toEqual([
      'PUT /ISAPI/AccessControl/UserInfoDetail/Delete',
      'GET /ISAPI/AccessControl/UserInfoDetail/DeleteProcess',
      'GET /ISAPI/AccessControl/UserInfoDetail/DeleteProcess',
      'PUT /ISAPI/AccessControl/ClearPlansCfg',
    ]);
    const bodies = fake.journal.filter((r) => r.auth === 'ok' && r.method === 'PUT').map((r) => JSON.parse(new TextDecoder().decode(r.body)));
    // The bodies of the recon script's wipe (recon-write.ts).
    expect(bodies).toEqual([
      { UserInfoDetail: { mode: 'all' } },
      { ClearPlansCfg: { ClearFlags: { userRightWeekPlan: true, userRightTemplate: true } } },
    ]);
  });

  test('удаление не прошло (failed) — планы не трогаются, люди на месте, повтор безопасен', async () => {
    const { fake, driver } = setup();
    fake.accessRights.addUser('1');
    fake.accessRights.setDeleteBehaviour({ fail: 1 });

    const error = await expectIsapiError(() => driver.clearAll());

    expect(error).toMatchObject({ kind: 'taskFailed', errorClass: 'transient' });
    expect(fake.accessRights.users).toHaveLength(1);
    expect(fake.accessRights.plansCleared).toBe(0);

    await driver.clearAll();
    expect(fake.accessRights.users).toEqual([]);
  });
});

describe('стирание планов без людей (принятие «Оставить», шаг 221)', () => {
  test('ClearPlansCfg с двумя флагами: люди, карты и лица на месте, шаблоны выключены, заводские тоже', async () => {
    const { fake, driver, sent } = setup();
    fake.accessRights.addUser('7');
    fake.accessRights.addCard('7', '5550007');
    await driver.writeWeekPlan(3, buildWeekPlan([{ weekday: 1, startMinute: 0, endMinute: 60 }]));
    await driver.writePlanTemplate(3, buildPlanTemplate(3));

    await driver.clearPlans();

    expect(sent().at(-1)).toBe('PUT /ISAPI/AccessControl/ClearPlansCfg');
    const body = JSON.parse(new TextDecoder().decode(fake.journal.at(-1)!.body));
    expect(body).toEqual({ ClearPlansCfg: { ClearFlags: { userRightWeekPlan: true, userRightTemplate: true } } });
    expect(fake.accessRights.user('7')).toBeDefined();
    expect(fake.accessRights.cardHolder('5550007')).toBe('7');
    expect(fake.accessRights.weekPlan(3)).toEqual([]);
    for (const no of [1, 2, 3]) expect(fake.accessRights.template(no)).toMatchObject({ enable: false, weekPlanNo: 0 });
  });
});

describe('список людей на терминале', () => {
  test('постранично по размеру страницы устройства; наружу — только номера', async () => {
    const { fake, driver } = setup();
    for (let no = 1; no <= 35; no++) fake.accessRights.addUser(String(no), { password: PIN });

    const first = await driver.listUsers('deep-1', 0);
    const second = await driver.listUsers('deep-1', first.users.length);

    expect(first).toMatchObject({ totalMatches: 35, more: true });
    expect(first.users).toHaveLength(30);
    expect(second).toEqual({
      users: ['31', '32', '33', '34', '35'].map((no) => ({ employeeNo: no, name: `Stranger ${no}` })),
      totalMatches: 35,
      more: false,
    });
    // The answer had every pin in plain text; the page has none of it.
    expect(JSON.stringify([first, second]).includes(PIN)).toBe(false);
  });

  test('пустой терминал — NO MATCH, пустая страница', async () => {
    const { driver } = setup();
    expect(await driver.listUsers('deep-2', 0)).toEqual({ users: [], totalMatches: 0, more: false });
  });
});

describe('разбор ответов', () => {
  test('DeleteProcess: processing / success / failed, percent — если терминал его дал', () => {
    expect(parseDeleteProcess({ UserInfoDetailDeleteProcess: { status: 'processing' } })).toEqual({ status: 'processing', percent: null });
    expect(parseDeleteProcess({ UserInfoDetailDeleteProcess: { status: 'processing', percent: 40 } })).toEqual({
      status: 'processing',
      percent: 40,
    });
    expect(parseDeleteProcess({ UserInfoDetailDeleteProcess: { status: 'success', percent: '100' } })).toEqual({
      status: 'success',
      percent: 100,
    });
    expect(parseDeleteProcess({ UserInfoDetailDeleteProcess: { status: 'failed', percent: 250 } })).toEqual({ status: 'failed', percent: null });
  });

  test('DeleteProcess: незнакомый статус — не ответ, а не бесконечный опрос', () => {
    expect(parseDeleteProcess({ UserInfoDetailDeleteProcess: { status: 'waiting' } })).toBeNull();
    expect(parseDeleteProcess({ statusCode: 1 })).toBeNull();
    expect(parseDeleteProcess(null)).toBeNull();
  });

  test('UserInfoSearch: человек без employeeNo — весь ответ негоден, чужого не пропустить', () => {
    const page = (people: unknown[]) => ({ UserInfoSearch: { responseStatusStrg: 'OK', totalMatches: people.length, UserInfo: people } });
    expect(parseUserSearchPage(page([{ employeeNo: '1' }, { name: 'x' }]))).toBeNull();
    expect(parseUserSearchPage(page([{ employeeNo: 7 }]))).toBeNull();
    expect(parseUserSearchPage({ UserInfoSearch: { responseStatusStrg: 'SOMETHING' } })).toBeNull();
    expect(parseUserSearchPage({ UserInfoSearch: { responseStatusStrg: 'MORE', UserInfo: [{ employeeNo: 'A1' }] } })).toEqual({
      users: [{ employeeNo: 'A1', name: '' }],
      totalMatches: 1,
      more: true,
    });
  });
});

describe('карты', () => {
  const CARD_SET_UP = '/ISAPI/AccessControl/CardInfo/SetUp';
  const CARD_SEARCH = '/ISAPI/AccessControl/CardInfo/Search';

  async function withPeople(...terminalNos: number[]) {
    const context = setup();
    for (const terminalNo of terminalNos) await context.driver.setUpUser(buildTerminalUser(person(terminalNo), PROFILE), null);
    return context;
  }

  test('номер уходит как хранится: ведущие нули и 20 цифр — та же строка на терминале (В9)', async () => {
    const { fake, driver } = await withPeople(17);
    await driver.setUpCard(buildCardInfo('17', '0012345678'));
    await driver.setUpCard(buildCardInfo('17', '98765432109876543210'));
    // Idempotent (recon `card-setup-twice`): a repeat after an unknown outcome is harmless.
    await driver.setUpCard(buildCardInfo('17', '0012345678'));
    expect(fake.accessRights.cardsOf('17')).toEqual(['0012345678', '98765432109876543210']);
  });

  test('номер не в хранимом виде не собирается: 21 цифра, пробелы, буквы — ошибка программы, а не запрос', () => {
    expect(() => buildCardInfo('17', '1'.repeat(21))).toThrow(RangeError);
    expect(() => buildCardInfo('17', '0012 345 678')).toThrow(RangeError);
    expect(() => buildCardInfo('17', 'AB12CD34')).toThrow(RangeError);
  });

  test('снятие по employeeNo: уходят все карты человека, чужие остаются; у человека без карт — не ошибка', async () => {
    const { fake, driver } = await withPeople(17, 18);
    await driver.setUpCard(buildCardInfo('17', '0000000001'));
    await driver.setUpCard(buildCardInfo('17', '0000000002'));
    await driver.setUpCard(buildCardInfo('18', '0000000003'));

    await driver.deleteCards('17');
    await driver.deleteCards('17');

    expect(fake.accessRights.cardsOf('17')).toEqual([]);
    expect(fake.accessRights.cardsOf('18')).toEqual(['0000000003']);
  });

  test('удаление человека уносит его карты: освободившуюся карту получает другой', async () => {
    const { fake, driver } = await withPeople(17, 18);
    await driver.setUpCard(buildCardInfo('17', '0000000001'));
    await driver.deleteUsers(['17']);
    await driver.setUpCard(buildCardInfo('18', '0000000001'));
    expect(fake.accessRights.cardHolder('0000000001')).toBe('18');
  });

  test('карта занята другим — конфликт (класс b): голый badJsonContent различён поиском по номеру', async () => {
    const { fake, driver, sent } = await withPeople(17, 18);
    await driver.setUpCard(buildCardInfo('17', '0000000777'));

    const error = await expectIsapiError(() => driver.setUpCard(buildCardInfo('18', '0000000777')));

    expect(error).toMatchObject({ errorClass: 'conflict', subStatusCode: 'cardNoAlreadyExist', path: CARD_SET_UP });
    expect(sent().slice(-2)).toEqual([`PUT ${CARD_SET_UP}`, `POST ${CARD_SEARCH}`]);
    expect(fake.accessRights.cardHolder('0000000777')).toBe('17');
  });

  test('отказ без держателя карты остаётся ошибкой данных (класс a); в ошибке нет ни номера, ни тела', async () => {
    const { driver } = await withPeople(17);
    // A card for somebody the terminal does not hold — the fake's bare refusal.
    const error = await expectIsapiError(() => driver.setUpCard(buildCardInfo('404', '0000000888')));
    expect(error).toMatchObject({ errorClass: 'data', subStatusCode: 'badJsonContent' });
    expect(error.message).not.toContain('0000000888');
    expect(error.message).not.toContain('404');
  });

  test('поиск держателя не удался временно — временная ошибка: раунд повторит запись целиком', async () => {
    const { fake, driver } = await withPeople(17, 18);
    await driver.setUpCard(buildCardInfo('17', '0000000777'));
    fake.inject({ kind: 'busy' }, { method: 'POST', path: CARD_SEARCH, times: 1 });

    const error = await expectIsapiError(() => driver.setUpCard(buildCardInfo('18', '0000000777')));

    expect(error.errorClass).toBe('transient');
  });

  test('поиск держателя не поддержан — остаётся исходный отказ (класс a)', async () => {
    const { fake, driver } = await withPeople(17, 18);
    await driver.setUpCard(buildCardInfo('17', '0000000777'));
    fake.route('POST', CARD_SEARCH, () => notSupportResponse());

    const error = await expectIsapiError(() => driver.setUpCard(buildCardInfo('18', '0000000777')));

    expect(error).toMatchObject({ errorClass: 'data', subStatusCode: 'badJsonContent', path: CARD_SET_UP });
  });

  test('недопустимый employeeNo не уходит на терминал', async () => {
    const { driver, sent } = setup();
    const before = sent().length;
    await expectRejects(() => driver.deleteCards('17-1'));
    await expectRejects(() => driver.setUpCard(buildCardInfo('17-1', '0000000001')));
    expect(sent().length).toBe(before);
  });

  test('CardInfoSearch: номер → держатель по образцу разведки; NO MATCH — пусто; мусор — не ответ', () => {
    const sample = JSON.parse(readFileSync(join(RECON_DIR, 'cards/search.json'), 'utf8'));
    expect(parseCardHolders(sample)!.get('0555084040')).toBe('mps12zosy3123ffg7b00mbw2b');
    expect(parseCardHolders({ CardInfoSearch: { responseStatusStrg: 'NO MATCH', totalMatches: 0 } })).toEqual(new Map());
    expect(parseCardHolders({ CardInfoSearch: { responseStatusStrg: 'OK', CardInfo: [{ cardNo: 1 }] } })).toBeNull();
    expect(parseCardHolders({ statusCode: 1 })).toBeNull();
  });
});

describe('лица', () => {
  const FACE_SET_UP = '/ISAPI/Intelligent/FDLib/FDSetUp';
  const FACE_LIBRARIES = '/ISAPI/Intelligent/FDLib';
  const FACE_DELETE = '/ISAPI/Intelligent/FDLib/FDSearch/Delete';
  /** A picture the fake accepts: the JPEG signature and bytes of its own. */
  const jpeg = (seed: number) => Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, seed, seed + 1, 0xff, 0xd9]);

  async function withPeople(...terminalNos: number[]) {
    const context = setup();
    for (const terminalNo of terminalNos) await context.driver.setUpUser(buildTerminalUser(person(terminalNo), PROFILE), null);
    return context;
  }

  const requestTo = (fake: FakeIsapiDevice, path: string) =>
    fake.journal.find((record) => record.auth === 'ok' && record.path.startsWith(path))!;

  test('лицо — multipart FDSetUp в библиотеку видимого света (FDID 1, В10); библиотека ищется один раз на драйвер', async () => {
    const { fake, driver, sent } = await withPeople(17, 18);
    await driver.setUpFace('17', jpeg(1));
    await driver.setUpFace('18', jpeg(2));

    expect(fake.accessRights.faceOf('17')).toEqual(jpeg(1));
    expect(fake.accessRights.faceOf('18')).toEqual(jpeg(2));
    expect(sent().filter((call) => call.endsWith(FACE_LIBRARIES))).toEqual([`GET ${FACE_LIBRARIES}`]);
    const upload = requestTo(fake, FACE_SET_UP);
    expect(upload.path).toBe(`${FACE_SET_UP}?format=json`);
    expect(Buffer.from(upload.body).toString('latin1')).toContain('{"faceLibType":"blackFD","FDID":"1","FPID":"17"}');
  });

  test('новое лицо того же человека заменяет прежнее; удаление по FPID снимает его, человек остаётся', async () => {
    const { fake, driver, sent } = await withPeople(17);
    await driver.setUpFace('17', jpeg(1));
    await driver.setUpFace('17', jpeg(3));
    expect(fake.accessRights.faceOf('17')).toEqual(jpeg(3));

    await driver.deleteFace('17');
    expect(fake.accessRights.faceOf('17')).toBeUndefined();
    expect(fake.accessRights.user('17')).toBeDefined();
    const deletion = requestTo(fake, FACE_DELETE);
    expect(deletion.path).toBe(`${FACE_DELETE}?format=json&FDID=1&faceLibType=blackFD`);
    expect(JSON.parse(Buffer.from(deletion.body).toString())).toEqual({ FPID: [{ value: '17' }] });
    // No face — no error: the delete is by condition.
    await driver.deleteFace('17');
    expect(sent().at(-1)).toBe(`PUT ${FACE_DELETE}`);
  });

  test('лицо уходит вместе с человеком', async () => {
    const { fake, driver } = await withPeople(17);
    await driver.setUpFace('17', jpeg(1));
    await driver.deleteUsers(['17']);
    expect(fake.accessRights.faceOf('17')).toBeUndefined();
  });

  test('библиотеки видимого света нет — создаётся и используется (FDID — из списка после создания)', async () => {
    const { fake, driver, sent } = await withPeople(17);
    fake.accessRights.removeFaceLibraries();

    await driver.setUpFace('17', jpeg(1));

    expect(sent().filter((call) => call.endsWith(FACE_LIBRARIES))).toEqual([
      `GET ${FACE_LIBRARIES}`,
      `POST ${FACE_LIBRARIES}`,
      `GET ${FACE_LIBRARIES}`,
    ]);
    expect(fake.accessRights.faceLibraryList).toEqual([{ FDID: '1', faceLibType: 'blackFD', name: 'reflex' }]);
    expect(fake.accessRights.faceOf('17')).toEqual(jpeg(1));
  });

  test('то же лицо у другого — конфликт alreadyExistThisFace (класс b); не лицо — SubpicAnalysisModelingError (класс a)', async () => {
    const { fake, driver } = await withPeople(17, 18);
    await driver.setUpFace('17', jpeg(1));

    const duplicate = await expectIsapiError(() => driver.setUpFace('18', jpeg(1)));
    expect(duplicate).toMatchObject({ errorClass: 'conflict', subStatusCode: 'alreadyExistThisFace', path: FACE_SET_UP });

    fake.accessRights.markNotAFace(jpeg(5));
    const notAFace = await expectIsapiError(() => driver.setUpFace('18', jpeg(5)));
    expect(notAFace).toMatchObject({ errorClass: 'data', subStatusCode: 'SubpicAnalysisModelingError' });
    expect(fake.accessRights.faceOf('18')).toBeUndefined();
  });

  test('в ошибке нет ни тела, ни картинки: метод, путь без запроса и коды устройства', async () => {
    const { fake, driver } = await withPeople(17);
    fake.accessRights.markNotAFace(jpeg(7));
    const error = await expectIsapiError(() => driver.setUpFace('17', jpeg(7)));
    expect(error.path).toBe(FACE_SET_UP);
    expect(error.message).not.toContain('FaceDataRecord');
    expect(error.message).not.toContain('FPID');
  });

  test('ответы со списком библиотек: как у разведки, пустой, чужой', () => {
    const sample = JSON.parse(readFileSync(join(RECON_DIR, 'faces/fdlib.json'), 'utf8'));
    expect(parseFaceLibraries(sample)).toEqual([
      { fdid: '1', faceLibType: 'blackFD' },
      { fdid: '2', faceLibType: 'infraredFD' },
    ]);
    expect(parseFaceLibraries({ statusCode: 1, statusString: 'OK' })).toEqual([]);
    expect(parseFaceLibraries({ FDLib: [{ FDID: 'x', faceLibType: 'blackFD' }] })).toBeNull();
    expect(parseFaceLibraries({ FDLib: {} })).toBeNull();
    expect(parseFaceLibraries('<xml/>')).toBeNull();
  });
});

describe('IsapiDriver — канал звука TwoWayAudio (шаг 176)', () => {
  const OPEN = '/ISAPI/System/TwoWayAudio/channels/1/open';
  const session = (body: string) => () => new Response(body, { headers: { 'content-type': 'application/xml' } });

  test('open → sessionId из TwoWayAudioSession; второй open — invalidOperation; close с ним и без него', async () => {
    const { fake, driver, sent } = setup();
    const { sessionId } = await driver.openTalk();
    expect(sessionId).toBe(fake.talkSession);
    const busy = await expectIsapiError(() => driver.openTalk());
    expect(busy.subStatusCode).toBe('invalidOperation');
    await driver.closeTalk(sessionId);
    expect(fake.talkSession).toBeNull();
    fake.holdTalkChannel();
    await driver.closeTalk(null);
    expect(fake.talkCalls).toEqual(['open', 'open busy', `close ${sessionId}`, 'close -']);
    expect(sent().filter((line) => line.includes('TwoWayAudio'))).toHaveLength(4);
  });

  test('без sessionId — null; sessionId не вида терминала — badResponse (он ушёл бы в адрес запроса)', async () => {
    const { fake, driver } = setup();
    fake.route('PUT', OPEN, session('<TwoWayAudioSession><sessionId> </sessionId></TwoWayAudioSession>'));
    expect(await driver.openTalk()).toEqual({ sessionId: null });
    fake.route('PUT', OPEN, session('<TwoWayAudioSession><sessionId>a&amp;b=c</sessionId></TwoWayAudioSession>'));
    expect((await expectIsapiError(() => driver.openTalk())).kind).toBe('badResponse');
  });

  test('драйвер без лимитов — только разговор: сверка с ним — ошибка разработчика', async () => {
    const fake = startFakeIsapiDevice();
    devices.push(fake);
    const driver = new IsapiDriver(new IsapiClient(fake.endpoint, fake.credentials, { label: 'talk' }), null);
    expect((await driver.openTalk()).sessionId).toBe(fake.talkSession);
    const error = await expectRejects(() => driver.deleteUsers(['1']));
    expect((error as Error).message).toBe('IsapiDriver built without device limits cannot sync');
  });
});
