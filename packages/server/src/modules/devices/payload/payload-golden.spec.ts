import { createHash } from 'node:crypto';
import { describe, expect, it } from 'bun:test';
import { buildCardInfo, buildFaceDataRecord, TERMINAL_FACE_PROFILE } from './card-face';
import type { TerminalPayloadProfile } from './payload-profile';
import { FACE_PROFILE_VERSION, PAYLOAD_VERSION } from './payload-versions';
import { buildTerminalUser, userInfoSetUpBody, type TerminalUserInput } from './user-info';
import { buildPlanTemplate, buildWeekPlan } from './week-plan';

/**
 * Golden tests (stage2 plan, «Сверка в SQL»): fixed inputs → the exact bytes
 * that go to a terminal, pinned to the payload versions.
 *
 * Why: the reconciliation hashes the persona's data, not the body. Change a
 * builder and forget the version — the terminals already in sync never get the
 * new body (payload-versions.ts).
 *
 * When a digest test fails:
 * 1. the change of output is intended → raise the version in payload-versions.ts
 *    and ADD a line for the new version below; old lines stay, they are the
 *    history of what has shipped;
 * 2. it is not → the builder change is a bug.
 * Never edit the digest of a version that exists: that is exactly the silent
 * change these tests are here to stop.
 */

/** Every PAYLOAD_VERSION with the digest of `payloadSamples()` it produced. */
const PAYLOAD_GOLDEN: Readonly<Record<number, string>> = {
  1: '229d009fdf46e512c81cae1247bd89f4a7f7af625eb75d127fb70aa035f6990c',
  2: '229d009fdf46e512c81cae1247bd89f4a7f7af625eb75d127fb70aa035f6990c',
};

/**
 * Versions raised without a change of the builders' output — for what goes
 * into them, not how it is laid out. The only lines whose digest may repeat
 * the previous version's; each with its reason.
 */
const RAISED_WITHOUT_OUTPUT_CHANGE: Readonly<Record<string, Readonly<Record<number, string>>>> = {
  PAYLOAD_VERSION: {
    2: 'step 115: the executor gives the builder the decrypted pin instead of none (payload-versions.ts)',
  },
};

/** Every FACE_PROFILE_VERSION with the digest of `faceSamples()`. */
const FACE_GOLDEN: Readonly<Record<number, string>> = {
  1: 'da955a655c8327b2813485631c232f0bc9d5ee15d29dfa3ec56820b54c735bd7',
  2: '864d66ffcf8f15d71986ffe5bb2de9b4bf348c745f0e3020b089079bba41181d',
};

const F_KD_3323PMC: TerminalPayloadProfile = { employeeNoMaxLength: 32, nameMaxBytes: 128, validMin: '2000-01-01', validMax: '2037-12-31' };
const NARROW: TerminalPayloadProfile = { employeeNoMaxLength: 10, nameMaxBytes: 20, validMin: '2010-01-01', validMax: '2030-12-31' };

// Test values, not real pins.
const PIN_A = '1234';
const PIN_B = '87654321';

const PEOPLE: ReadonlyArray<{ input: TerminalUserInput; pin: string | null }> = [
  {
    input: { terminalNo: 1, lastName: 'Иванов', firstName: 'Иван', middleName: 'Иванович', validFrom: null, validUntil: null, templateNo: 3, hasPin: true },
    pin: PIN_A,
  },
  {
    input: { terminalNo: 2, lastName: 'Смит', firstName: 'Анна-Мария', middleName: null, validFrom: '2026-01-15', validUntil: '2026-12-31', templateNo: 128, hasPin: false },
    pin: null,
  },
  {
    // Name over the limit — «Фамилия И.О.», then cut; pin not decryptable (step 115).
    input: { terminalNo: 2_147_483_647, lastName: 'Щ'.repeat(70), firstName: 'Ёлкин', middleName: 'О’Нил', validFrom: '1999-05-01', validUntil: '2040-01-01', templateNo: 4, hasPin: true },
    pin: null,
  },
  {
    input: { terminalNo: 77, lastName: 'Д’Артаньян', firstName: 'Шарль', middleName: 'Ogier', validFrom: null, validUntil: '2026-06-30', templateNo: 1024, hasPin: true },
    pin: PIN_B,
  },
];

const SCHEDULES = [
  [],
  [
    { weekday: 1, startMinute: 480, endMinute: 720 },
    { weekday: 1, startMinute: 720, endMinute: 1080 },
    { weekday: 5, startMinute: 0, endMinute: 1440 },
    { weekday: 7, startMinute: 1380, endMinute: 1440 },
  ],
  Array.from({ length: 8 }, (_, i) => ({ weekday: 3, startMinute: i * 180, endMinute: i * 180 + 90 })),
];

const CARDS = ['0012345678', '1', '98765432109876543210'];

function payloadSamples(): string[] {
  const samples: string[] = [];
  for (const profile of [F_KD_3323PMC, NARROW]) {
    for (const { input, pin } of PEOPLE) {
      if (String(input.terminalNo).length > profile.employeeNoMaxLength) continue;
      samples.push(userInfoSetUpBody(buildTerminalUser(input, profile), pin));
    }
  }
  for (const schedule of SCHEDULES) samples.push(JSON.stringify(buildWeekPlan(schedule)));
  for (const templateNo of [3, 128, 1024]) samples.push(JSON.stringify(buildPlanTemplate(templateNo)));
  for (const cardNo of CARDS) samples.push(JSON.stringify(buildCardInfo('77', cardNo)));
  return samples;
}

function faceSamples(): string[] {
  return [
    JSON.stringify(buildFaceDataRecord('1', '1')),
    JSON.stringify(buildFaceDataRecord('2147483647', '3')),
    // Since version 2 (step 114): the JPEG the terminal gets is part of the face profile.
    JSON.stringify(TERMINAL_FACE_PROFILE),
  ];
}

function digest(samples: readonly string[]): string {
  const hash = createHash('sha256');
  // Length-prefixed: moving a character from one sample to the next is a change too.
  for (const sample of samples) hash.update(`${sample.length}:${sample}\n`);
  return hash.digest('hex');
}

function expectGolden(name: string, golden: Readonly<Record<number, string>>, version: number, actual: string): void {
  const expected = golden[version];
  if (actual === expected) return;
  throw new Error(
    expected === undefined
      ? `${name} = ${version} has no golden digest: add \`${version}: '${actual}'\` to the table`
      : `The ${name} builders' output changed (digest ${actual}, pinned ${expected}). ` +
          `If intended, raise ${name} to ${version + 1} and add \`${version + 1}: '${actual}'\`; keep the old lines.`,
  );
}

describe('golden: вывод сборщиков привязан к версиям', () => {
  it('UserInfo, CardInfo, недельный план и шаблон — PAYLOAD_VERSION', () => {
    expectGolden('PAYLOAD_VERSION', PAYLOAD_GOLDEN, PAYLOAD_VERSION, digest(payloadSamples()));
  });

  it('FaceDataRecord — FACE_PROFILE_VERSION', () => {
    expectGolden('FACE_PROFILE_VERSION', FACE_GOLDEN, FACE_PROFILE_VERSION, digest(faceSamples()));
  });

  it('текущая версия — последняя в таблице, дайджесты версий не повторяются', () => {
    for (const [name, table, version] of [
      ['PAYLOAD_VERSION', PAYLOAD_GOLDEN, PAYLOAD_VERSION],
      ['FACE_PROFILE_VERSION', FACE_GOLDEN, FACE_PROFILE_VERSION],
    ] as const) {
      const versions = Object.keys(table).map(Number);
      expect(Math.max(...versions)).toBe(version);
      const exempt = RAISED_WITHOUT_OUTPUT_CHANGE[name] ?? {};
      for (const exemptVersion of Object.keys(exempt).map(Number)) {
        // Exempt means «the same output as the version before», nothing else.
        expect(table[exemptVersion]).toBe(table[exemptVersion - 1]!);
      }
      const changed = versions.filter((v) => exempt[v] === undefined);
      expect(new Set(changed.map((v) => table[v])).size).toBe(changed.length);
    }
  });
});

// Readable golden: the wire format as it is, for review. The digests above
// cover it too — these fail with a diff instead of a hash.
describe('golden: формат тел', () => {
  it('UserInfo/SetUp', () => {
    const [ivanov] = PEOPLE;
    expect(userInfoSetUpBody(buildTerminalUser(ivanov!.input, F_KD_3323PMC), ivanov!.pin)).toBe(
      '{"UserInfo":{"employeeNo":"1","name":"Иванов Иван Иванович","userType":"normal",' +
        '"Valid":{"enable":true,"beginTime":"2000-01-01T00:00:00","endTime":"2037-12-31T23:59:59","timeType":"local"},' +
        `"doorRight":"1","RightPlan":[{"doorNo":1,"planTemplateNo":"3"}],"password":"${PIN_A}"}}`,
    );
  });

  it('сокращение, обрезка и прижатый срок на узком профиле', () => {
    const body = JSON.parse(userInfoSetUpBody(buildTerminalUser(PEOPLE[2]!.input, F_KD_3323PMC), null)) as {
      UserInfo: { name: string; Valid: { beginTime: string; endTime: string }; password: string };
    };
    expect(body.UserInfo.name).toBe('Щ'.repeat(64));
    expect(body.UserInfo.Valid.beginTime).toBe('2000-01-01T00:00:00');
    expect(body.UserInfo.Valid.endTime).toBe('2037-12-31T23:59:59');
    expect(body.UserInfo.password).toBe('');

    const narrow = JSON.parse(userInfoSetUpBody(buildTerminalUser(PEOPLE[0]!.input, NARROW), PIN_A)) as { UserInfo: { name: string } };
    expect(narrow.UserInfo.name).toBe('Иванов И.И.');
  });

  it('недельный план — слот и конец суток', () => {
    const plan = buildWeekPlan(SCHEDULES[1]!);
    expect(JSON.stringify(plan.UserRightWeekPlanCfg.WeekPlanCfg[0])).toBe(
      '{"week":"Monday","id":1,"enable":true,"TimeSegment":{"beginTime":"08:00:00","endTime":"18:00:00"}}',
    );
    expect(plan.UserRightWeekPlanCfg.WeekPlanCfg.find((slot) => slot.week === 'Sunday' && slot.enable)?.TimeSegment).toEqual({
      beginTime: '23:00:00',
      endTime: '24:00:00',
    });
  });

  it('шаблон, карта, запись лица', () => {
    expect(JSON.stringify(buildPlanTemplate(3))).toBe(
      '{"UserRightPlanTemplate":{"enable":true,"templateName":"reflex-3","weekPlanNo":3,"holidayGroupNo":""}}',
    );
    expect(JSON.stringify(buildCardInfo('77', '0012345678'))).toBe(
      '{"CardInfo":{"employeeNo":"77","cardNo":"0012345678","cardType":"normalCard"}}',
    );
    expect(JSON.stringify(buildFaceDataRecord('77', '1'))).toBe('{"faceLibType":"blackFD","FDID":"1","FPID":"77"}');
  });
});
