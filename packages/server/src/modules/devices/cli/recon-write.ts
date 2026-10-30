/**
 * Write checks of the reconnaissance CLI (step 85): templates, persons, cards,
 * faces, deletion, time, door parameters, network. Run ONLY against a test
 * terminal — `wipe` deletes every person on it.
 *
 * Every test object uses the `recon-` employeeNo prefix and template/week plan
 * numbers at the top of the range; `write` removes them in `finally`.
 * Pins and request bodies are never printed or saved; readbacks of secret
 * fields are reported as categories ("same as sent", "empty", "other").
 */
import { readFileSync } from 'node:fs';

import { client, json, kind, type Recorder, sleep, status } from './recon-common';
import { DigestContext, ReconClient, type ReconResponse } from './recon-http';

const ctx = new DigestContext();

/** employeeNo of the capability maximum (32 chars) — В8. */
// No hyphen: the terminal rejects '-' in employeeNo (misleading badJsonContent).
const EMP_A = 'recona'.padEnd(32, '0');
const EMP_B = 'reconb';
const TEST_WEEK_PLAN = 128;
const TEST_TEMPLATE = 1024;
const TEST_PIN_A = '4821';
const ISAPI_NS = 'xmlns="http://www.isapi.org/ver20/XMLSchema"';

async function call(
  rec: Recorder,
  name: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<ReconResponse> {
  const isXml = typeof body === 'string';
  const res = await client.request(method, path, {
    context: ctx,
    body: body === undefined ? undefined : isXml ? body : json(body),
    contentType: body === undefined ? undefined : isXml ? 'application/xml' : 'application/json',
  });
  rec.save(`write/${name}`, res);
  rec.log(`- ${name}: \`${method} ${path.replace(/\?.*$/, '')}\` → ${kind(res)} ${status(res)}`);
  return res;
}

function parse<T>(res: ReconResponse): T | null {
  try {
    return JSON.parse(res.text) as T;
  } catch {
    return null;
  }
}

const bytes = (s: string) => new TextEncoder().encode(s).length;

type UserInfo = {
  employeeNo: string;
  name?: string;
  password?: string;
  Valid?: { beginTime?: string; endTime?: string };
  RightPlan?: Array<{ planTemplateNo?: string }>;
};

async function readUser(employeeNo: string): Promise<UserInfo | null> {
  const res = await client.request('POST', '/ISAPI/AccessControl/UserInfo/Search?format=json', {
    context: ctx,
    contentType: 'application/json',
    body: json({
      UserInfoSearchCond: {
        searchID: `w-${Date.now()}`,
        searchResultPosition: 0,
        maxResults: 1,
        EmployeeNoList: [{ employeeNo }],
      },
    }),
  });
  return parse<{ UserInfoSearch?: { UserInfo?: UserInfo[] } }>(res)?.UserInfoSearch?.UserInfo?.[0] ?? null;
}

function userBody(employeeNo: string, name: string, extra: Record<string, unknown> = {}) {
  return {
    UserInfo: {
      employeeNo,
      name,
      userType: 'normal',
      Valid: {
        enable: true,
        beginTime: '2026-01-01T00:00:00',
        endTime: '2026-12-31T23:59:59',
        timeType: 'local',
      },
      doorRight: '1',
      RightPlan: [{ doorNo: 1, planTemplateNo: String(TEST_TEMPLATE) }],
      ...extra,
    },
  };
}

function pinCategory(sent: string | undefined, read: string | undefined): string {
  if (read === undefined) return 'field absent';
  if (read === '') return 'empty';
  if (sent !== undefined && read === sent) return 'same as sent (plain text)';
  return `other value (${read.length} chars — masked or encrypted)`;
}

async function deleteUsers(rec: Recorder, label: string, cond: Record<string, unknown>): Promise<void> {
  const started = performance.now();
  await call(rec, `${label}-delete`, 'PUT', '/ISAPI/AccessControl/UserInfoDetail/Delete?format=json', {
    UserInfoDetail: cond,
  });
  for (let i = 0; i < 120; i++) {
    const res = await client.request('GET', '/ISAPI/AccessControl/UserInfoDetail/DeleteProcess?format=json', {
      context: ctx,
    });
    const state = parse<{ UserInfoDetailDeleteProcess?: { status?: string } }>(res)?.UserInfoDetailDeleteProcess?.status;
    if (i === 0) rec.save(`write/${label}-deleteProcess-first`, res);
    if (state !== 'processing') {
      rec.save(`write/${label}-deleteProcess-last`, res);
      rec.log(`  - DeleteProcess: \`${state ?? res.text.slice(0, 80)}\` after ${i + 1} polls, ${Math.round(performance.now() - started)} ms`);
      return;
    }
    await sleep(500);
  }
  rec.log('  - DeleteProcess: still processing after 60 s');
}

function weekPlan(segments: Record<string, Array<[string, string]>>, allDays: boolean) {
  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const list: unknown[] = [];
  for (const week of days) {
    const daySegments = segments[week] ?? [];
    if (!allDays && daySegments.length === 0) continue;
    const slots = allDays ? 8 : daySegments.length;
    for (let id = 1; id <= slots; id++) {
      const seg = daySegments[id - 1];
      list.push({
        week,
        id,
        enable: seg !== undefined,
        TimeSegment: { beginTime: seg?.[0] ?? '00:00:00', endTime: seg?.[1] ?? '00:00:00' },
      });
    }
  }
  return { UserRightWeekPlanCfg: { enable: true, WeekPlanCfg: list } };
}

type WeekPlanRead = {
  UserRightWeekPlanCfg?: { WeekPlanCfg?: Array<{ week: string; id: number; enable: boolean; TimeSegment: { beginTime: string; endTime: string } }> };
};

function describePlan(res: ReconResponse, days: string[]): string {
  const plan = parse<WeekPlanRead>(res)?.UserRightWeekPlanCfg?.WeekPlanCfg ?? [];
  return days
    .map((d) => {
      const segs = plan.filter((s) => s.week === d && s.enable).map((s) => `${s.TimeSegment.beginTime}-${s.TimeSegment.endTime}`);
      return `${d.slice(0, 3)} [${segs.join(', ')}]`;
    })
    .join('; ');
}

// ---------------------------------------------------------------- write

export async function commandWrite(rec: Recorder, files: FaceFiles | undefined): Promise<void> {
  rec.log('# write');
  rec.log('\nTest objects: employeeNo `recon…` (no hyphen), week plan 128, template 1024. Pins are never shown.\n');
  try {
    await templates(rec);
    await persons(rec);
    await cards(rec);
    if (files) await faces(rec, files, 'with-existing-people');
    rec.log('\n## В11: delete by employeeNo with progress\n');
    await deleteUsers(rec, 'delete-b', { mode: 'byEmployeeNo', EmployeeNoList: [{ employeeNo: EMP_B }] });
    rec.log(`  - person B after delete: ${(await readUser(EMP_B)) ? 'still present' : 'gone'}`);
    const cardsLeft = await client.request('POST', '/ISAPI/AccessControl/CardInfo/Search?format=json', {
      context: ctx,
      contentType: 'application/json',
      body: json({ CardInfoSearchCond: { searchID: `c-${Date.now()}`, searchResultPosition: 0, maxResults: 30, EmployeeNoList: [{ employeeNo: EMP_B }] } }),
    });
    rec.log(`  - cards of B after delete: ${parse<{ CardInfoSearch?: { totalMatches?: number } }>(cardsLeft)?.CardInfoSearch?.totalMatches ?? '?'}`);
  } finally {
    rec.log('\n## Cleanup\n');
    await deleteUsers(rec, 'cleanup', {
      mode: 'byEmployeeNo',
      EmployeeNoList: [{ employeeNo: EMP_A }, { employeeNo: EMP_B }],
    });
    await call(rec, 'cleanup-template', 'PUT', `/ISAPI/AccessControl/UserRightPlanTemplate/${TEST_TEMPLATE}?format=json`, {
      UserRightPlanTemplate: { enable: false, templateName: '', weekPlanNo: TEST_WEEK_PLAN, holidayGroupNo: '' },
    });
    await call(rec, 'cleanup-weekPlan', 'PUT', `/ISAPI/AccessControl/UserRightWeekPlanCfg/${TEST_WEEK_PLAN}?format=json`, weekPlan({}, true));
    rec.flush('write');
  }
}

async function templates(rec: Recorder): Promise<void> {
  rec.log('\n## В7: week plans and templates\n');
  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday'];
  // Full 56-slot plan: touching segments, 24:00:00, 8 segments on Tuesday.
  const full = weekPlan(
    {
      Monday: [
        ['08:00:00', '12:00:00'],
        ['12:00:00', '18:00:00'],
        ['18:00:00', '24:00:00'],
      ],
      Tuesday: Array.from({ length: 8 }, (_, i) => [
        `${String(i * 3).padStart(2, '0')}:00:00`,
        `${String(i * 3 + 2).padStart(2, '0')}:00:00`,
      ] as [string, string]),
      Wednesday: [['00:00:00', '24:00:00']],
      Thursday: [['09:00:00', '17:30:30']],
    },
    true,
  );
  await call(rec, 'weekPlan-128-full', 'PUT', `/ISAPI/AccessControl/UserRightWeekPlanCfg/${TEST_WEEK_PLAN}?format=json`, full);
  const back = await call(rec, 'weekPlan-128-readback', 'GET', `/ISAPI/AccessControl/UserRightWeekPlanCfg/${TEST_WEEK_PLAN}?format=json`);
  rec.log(`  - readback: ${describePlan(back, days)}`);

  // Partial list: only Friday — are the other days kept or reset?
  await call(rec, 'weekPlan-128-partial', 'PUT', `/ISAPI/AccessControl/UserRightWeekPlanCfg/${TEST_WEEK_PLAN}?format=json`, weekPlan({ Friday: [['10:00:00', '11:00:00']] }, false));
  const partial = await call(rec, 'weekPlan-128-partial-readback', 'GET', `/ISAPI/AccessControl/UserRightWeekPlanCfg/${TEST_WEEK_PLAN}?format=json`);
  rec.log(`  - after partial PUT (Friday only): ${describePlan(partial, [...days, 'Friday'])}`);

  // Overlapping segments and 23:59:59 end.
  await call(rec, 'weekPlan-128-overlap', 'PUT', `/ISAPI/AccessControl/UserRightWeekPlanCfg/${TEST_WEEK_PLAN}?format=json`, weekPlan({ Monday: [['08:00:00', '12:00:00'], ['11:00:00', '23:59:59']] }, true));
  // Restore the plan the tests below use: whole Monday..Sunday.
  const always = Object.fromEntries(
    ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((d) => [d, [['00:00:00', '24:00:00'] as [string, string]]]),
  );
  await call(rec, 'weekPlan-128-always', 'PUT', `/ISAPI/AccessControl/UserRightWeekPlanCfg/${TEST_WEEK_PLAN}?format=json`, weekPlan(always, true));
  await call(rec, 'weekPlan-129-out-of-range', 'PUT', '/ISAPI/AccessControl/UserRightWeekPlanCfg/129?format=json', weekPlan(always, true));

  // Template name limit is 32 — bytes or characters?
  const name32cyr = 'Ш'.repeat(32);
  await call(rec, 'template-1024-cyr32', 'PUT', `/ISAPI/AccessControl/UserRightPlanTemplate/${TEST_TEMPLATE}?format=json`, {
    UserRightPlanTemplate: { enable: true, templateName: name32cyr, weekPlanNo: TEST_WEEK_PLAN, holidayGroupNo: '' },
  });
  const t = await call(rec, 'template-1024-readback', 'GET', `/ISAPI/AccessControl/UserRightPlanTemplate/${TEST_TEMPLATE}?format=json`);
  const readName = parse<{ UserRightPlanTemplate?: { templateName?: string } }>(t)?.UserRightPlanTemplate?.templateName ?? '';
  rec.log(`  - template name sent 32 Cyrillic chars (64 bytes), read back ${[...readName].length} chars / ${bytes(readName)} bytes`);
  await call(rec, 'template-1024-short', 'PUT', `/ISAPI/AccessControl/UserRightPlanTemplate/${TEST_TEMPLATE}?format=json`, {
    UserRightPlanTemplate: { enable: true, templateName: 'recon', weekPlanNo: TEST_WEEK_PLAN, holidayGroupNo: '' },
  });
  await call(rec, 'template-1025-out-of-range', 'PUT', '/ISAPI/AccessControl/UserRightPlanTemplate/1025?format=json', {
    UserRightPlanTemplate: { enable: true, templateName: 'recon', weekPlanNo: TEST_WEEK_PLAN, holidayGroupNo: '' },
  });

  // Is template №1 writable? Write back exactly what is there.
  const t1 = await client.request('GET', '/ISAPI/AccessControl/UserRightPlanTemplate/1?format=json', { context: ctx });
  const w1 = await client.request('GET', '/ISAPI/AccessControl/UserRightWeekPlanCfg/1?format=json', { context: ctx });
  await call(rec, 'template-1-same', 'PUT', '/ISAPI/AccessControl/UserRightPlanTemplate/1?format=json', JSON.parse(t1.text));
  await call(rec, 'weekPlan-1-same', 'PUT', '/ISAPI/AccessControl/UserRightWeekPlanCfg/1?format=json', JSON.parse(w1.text));
  // Template 1 pointing to another week plan, then back.
  const t1Body = JSON.parse(t1.text) as { UserRightPlanTemplate: Record<string, unknown> };
  await call(rec, 'template-1-other-plan', 'PUT', '/ISAPI/AccessControl/UserRightPlanTemplate/1?format=json', {
    UserRightPlanTemplate: { ...t1Body.UserRightPlanTemplate, weekPlanNo: TEST_WEEK_PLAN },
  });
  const t1Back = await call(rec, 'template-1-other-plan-readback', 'GET', '/ISAPI/AccessControl/UserRightPlanTemplate/1?format=json');
  rec.log(`  - template 1 weekPlanNo after change: ${parse<{ UserRightPlanTemplate?: { weekPlanNo?: number } }>(t1Back)?.UserRightPlanTemplate?.weekPlanNo}`);
  await call(rec, 'template-1-restore', 'PUT', '/ISAPI/AccessControl/UserRightPlanTemplate/1?format=json', JSON.parse(t1.text));
}

async function persons(rec: Recorder): Promise<void> {
  rec.log('\n## В8: UserInfo\n');
  const check = async (label: string, employeeNo: string, name: string, extra: Record<string, unknown> = {}) => {
    const res = await call(rec, `user-${label}`, 'PUT', '/ISAPI/AccessControl/UserInfo/SetUp?format=json', userBody(employeeNo, name, extra));
    if (res.status === 200) {
      const back = await readUser(employeeNo);
      const got = back?.name ?? '';
      rec.log(`  - sent ${[...name].length} chars / ${bytes(name)} bytes; read back ${[...got].length} chars / ${bytes(got)} bytes; identical: ${got === name}${got !== name ? `; read back: \`${got}\`` : ''}`);
    }
    return res;
  };
  await check('name-cyr64', EMP_A, 'Т'.repeat(64));
  await check('name-cyr65', EMP_A, 'Т'.repeat(65));
  await check('name-lat128', EMP_A, 'T'.repeat(128));
  await check('name-lat129', EMP_A, 'T'.repeat(129));
  await check('name-forbidden', EMP_A, 'Тест ?:/\\"\'*|~^$%&#! Тест');
  await check('name-yo-dash', EMP_A, 'Ёлкина-Щукина Анна-Мария');
  await check('employeeNo-33', `${EMP_A}x`, 'Тест');
  await check('employeeNo-cyrillic', 'reconтест', 'Тест');
  await check('employeeNo-hyphen', 'recon-x', 'Тест');
  await check('employeeNo-underscore', 'recon_x', 'Тест');
  await check('employeeNo-upper', 'RECONX', 'Тест');
  await check('employeeNo-digits', '4294967296', 'Тест');
  await deleteUsers(rec, 'employeeNo-cleanup', {
    mode: 'byEmployeeNo',
    EmployeeNoList: [{ employeeNo: 'reconтест' }, { employeeNo: '4294967296' }, { employeeNo: 'recon_x' }, { employeeNo: 'RECONX' }],
  });

  // Valid with an offset / Z in beginTime.
  await call(rec, 'user-valid-offset', 'PUT', '/ISAPI/AccessControl/UserInfo/SetUp?format=json', {
    UserInfo: { ...userBody(EMP_A, 'Тест').UserInfo, Valid: { enable: true, beginTime: '2026-01-01T00:00:00+03:00', endTime: '2026-12-31T23:59:59+03:00', timeType: 'local' } },
  });
  await call(rec, 'user-valid-2037', 'PUT', '/ISAPI/AccessControl/UserInfo/SetUp?format=json', {
    UserInfo: { ...userBody(EMP_A, 'Тест').UserInfo, Valid: { enable: true, beginTime: '2000-01-01T00:00:00', endTime: '2037-12-31T23:59:59', timeType: 'local' } },
  });
  const valid = await readUser(EMP_A);
  rec.log(`  - Valid read back: ${valid?.Valid?.beginTime} … ${valid?.Valid?.endTime}; RightPlan ${valid?.RightPlan?.map((p) => p.planTemplateNo).join(',')}`);

  rec.log('\n### Pin (plain `password` field)\n');
  await call(rec, 'pin-set-a', 'PUT', '/ISAPI/AccessControl/UserInfo/SetUp?format=json', userBody(EMP_A, 'Тест А', { password: TEST_PIN_A }));
  rec.log(`  - readback of A: ${pinCategory(TEST_PIN_A, (await readUser(EMP_A))?.password)}`);
  await call(rec, 'pin-duplicate-b', 'PUT', '/ISAPI/AccessControl/UserInfo/SetUp?format=json', userBody(EMP_B, 'Тест Б', { password: TEST_PIN_A }));
  rec.log(`  - readback of B: ${pinCategory(TEST_PIN_A, (await readUser(EMP_B))?.password)}`);
  await call(rec, 'pin-omitted-a', 'PUT', '/ISAPI/AccessControl/UserInfo/SetUp?format=json', userBody(EMP_A, 'Тест А'));
  rec.log(`  - A after SetUp without password field: ${pinCategory(TEST_PIN_A, (await readUser(EMP_A))?.password)}`);
  await call(rec, 'pin-empty-a', 'PUT', '/ISAPI/AccessControl/UserInfo/SetUp?format=json', userBody(EMP_A, 'Тест А', { password: '' }));
  rec.log(`  - A after SetUp with password "": ${pinCategory(TEST_PIN_A, (await readUser(EMP_A))?.password)}`);
  await call(rec, 'pin-too-short', 'PUT', '/ISAPI/AccessControl/UserInfo/SetUp?format=json', userBody(EMP_A, 'Тест А', { password: '123' }));
  await call(rec, 'pin-too-long', 'PUT', '/ISAPI/AccessControl/UserInfo/SetUp?format=json', userBody(EMP_A, 'Тест А', { password: '123456789' }));
  await call(rec, 'pin-set-a-again', 'PUT', '/ISAPI/AccessControl/UserInfo/SetUp?format=json', userBody(EMP_A, 'Тест А', { password: TEST_PIN_A }));
  // Keep B without a pin for the card tests below.
  await call(rec, 'user-b-no-pin', 'PUT', '/ISAPI/AccessControl/UserInfo/SetUp?format=json', userBody(EMP_B, 'Тест Б', { password: '' }));
  // SetUp is idempotent?
  await call(rec, 'user-a-setup-twice', 'PUT', '/ISAPI/AccessControl/UserInfo/SetUp?format=json', userBody(EMP_A, 'Тест А', { password: TEST_PIN_A }));
  // Template that does not exist on the terminal.
  await call(rec, 'user-missing-template', 'PUT', '/ISAPI/AccessControl/UserInfo/SetUp?format=json', {
    UserInfo: { ...userBody(EMP_B, 'Тест Б').UserInfo, RightPlan: [{ doorNo: 1, planTemplateNo: '1000' }] },
  });
  await call(rec, 'user-b-restore', 'PUT', '/ISAPI/AccessControl/UserInfo/SetUp?format=json', userBody(EMP_B, 'Тест Б', { password: '' }));
}

async function cards(rec: Recorder): Promise<void> {
  rec.log('\n## В9: cards\n');
  const cardsOf = async (employeeNo: string) => {
    const res = await client.request('POST', '/ISAPI/AccessControl/CardInfo/Search?format=json', {
      context: ctx,
      contentType: 'application/json',
      body: json({ CardInfoSearchCond: { searchID: `c-${Date.now()}`, searchResultPosition: 0, maxResults: 30, EmployeeNoList: [{ employeeNo }] } }),
    });
    return (parse<{ CardInfoSearch?: { CardInfo?: Array<{ cardNo: string }> } }>(res)?.CardInfoSearch?.CardInfo ?? []).map((c) => c.cardNo);
  };
  const setCard = (label: string, employeeNo: string, cardNo: string) =>
    call(rec, `card-${label}`, 'PUT', '/ISAPI/AccessControl/CardInfo/SetUp?format=json', {
      CardInfo: { employeeNo, cardNo, cardType: 'normalCard' },
    });
  await setCard('leading-zeros', EMP_A, '0012345678');
  await setCard('20-digits', EMP_A, '98765432109876543210');
  await setCard('21-digits', EMP_A, '987654321098765432101');
  await setCard('hex-letters', EMP_A, 'AB12CD34');
  rec.log(`  - cards of A read back: ${(await cardsOf(EMP_A)).join(', ')}`);
  await setCard('taken-by-a', EMP_B, '0012345678');
  rec.log(`  - cards of B after trying A's card: ${(await cardsOf(EMP_B)).join(', ') || 'none'}`);
  await setCard('setup-twice', EMP_A, '0012345678');
  await call(rec, 'card-delete-by-employee', 'PUT', '/ISAPI/AccessControl/CardInfo/Delete?format=json', {
    CardInfoDelCond: { EmployeeNoList: [{ employeeNo: EMP_A }] },
  });
  rec.log(`  - cards of A after delete by employeeNo: ${(await cardsOf(EMP_A)).join(', ') || 'none'}`);
  await setCard('b-card', EMP_B, '0012345678');
  rec.log(`  - B takes the freed card: ${(await cardsOf(EMP_B)).join(', ') || 'none'}`);
}

export type FaceFiles = { face: string; smallFace?: string; notFace?: string };

export async function faces(rec: Recorder, files: FaceFiles, label: string): Promise<void> {
  rec.log(`\n## В10: face upload (${label})\n`);
  const image = readFileSync(files.face);
  rec.log(`- image: ${image.length} bytes JPEG`);
  const upload = async (name: string, employeeNo: string, img: Uint8Array) => {
    const boundary = `recon${Date.now()}`;
    const enc = new TextEncoder();
    const head = enc.encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="FaceDataRecord"\r\nContent-Type: application/json\r\n\r\n` +
        `${json({ faceLibType: 'blackFD', FDID: '1', FPID: employeeNo })}\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="img"; filename="face.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
    );
    const tail = enc.encode(`\r\n--${boundary}--\r\n`);
    const body = new Uint8Array(head.length + img.length + tail.length);
    body.set(head);
    body.set(img, head.length);
    body.set(tail, head.length + img.length);
    const startedAt = performance.now();
    const res = await client
      .request('PUT', '/ISAPI/Intelligent/FDLib/FDSetUp?format=json', {
        context: ctx,
        body,
        contentType: `multipart/form-data; boundary=${boundary}`,
        timeoutMs: 30_000,
      })
      .catch((e: Error) => e);
    if (res instanceof Error) {
      // A 381 KB photo made the terminal drop the connection instead of answering.
      rec.log(`- ${name}: \`PUT /ISAPI/Intelligent/FDLib/FDSetUp\` multipart (${img.length} bytes) → connection error \`${res.message.slice(0, 80)}\` after ${Math.round(performance.now() - startedAt)} ms`);
      return null;
    }
    rec.save(`write/${label}-${name}`, res);
    rec.log(`- ${name}: \`PUT /ISAPI/Intelligent/FDLib/FDSetUp\` multipart → ${kind(res)} ${status(res)}, ${res.elapsedMs} ms`);
    return res;
  };
  await upload('face-a', EMP_A, image);
  await upload('face-a-again', EMP_A, image);
  await upload('face-b-same-photo', EMP_B, image);
  if (files.notFace) await upload('face-not-a-face', EMP_A, readFileSync(files.notFace));
  if (files.smallFace) {
    const small = readFileSync(files.smallFace);
    rec.log(`- small image: ${small.length} bytes`);
    await upload('face-a-small', EMP_A, small);
  }
  const count = await client.request('GET', '/ISAPI/Intelligent/FDLib/Count?format=json', { context: ctx });
  rec.save(`write/${label}-fdlib-count`, count);
  const search = await client.request('POST', '/ISAPI/Intelligent/FDLib/FDSearch?format=json', {
    context: ctx,
    contentType: 'application/json',
    body: json({ searchResultPosition: 0, maxResults: 30, faceLibType: 'blackFD', FDID: '1', FPID: EMP_A }),
  });
  rec.save(`write/${label}-fdsearch-a`, search);
  rec.log(`- FDSearch by FPID of A: ${status(search)}, numOfMatches ${/"numOfMatches"\s*:\s*(\d+)/.exec(search.text)?.[1] ?? '?'}`);
  const faceUrl = /"faceURL"\s*:\s*"([^"]+)"/.exec(search.text)?.[1];
  if (faceUrl) {
    // Only the shape of the URL and the size of what it returns — never the picture.
    const url = new URL(faceUrl);
    rec.log(`- faceURL shape: \`${url.protocol}//<device>${url.pathname.replace(/[0-9a-f]{16,}/gi, '<hex>')}${url.search ? '?…' : ''}\``);
    const pic = await client.request('GET', url.pathname + url.search, { context: ctx });
    rec.log(`- GET faceURL: ${pic.status}, ${pic.headers.get('content-type')}, ${pic.body.length} bytes`);
  }
}

// ---------------------------------------------------------------- wipe

export async function commandWipe(rec: Recorder, files: FaceFiles | undefined): Promise<void> {
  rec.log('# wipe (delete everyone, clear user-right plans) — В11');
  const count = async () =>
    parse<{ UserInfoCount?: { userNumber?: number } }>(
      await client.request('GET', '/ISAPI/AccessControl/UserInfo/Count?format=json', { context: ctx }),
    )?.UserInfoCount?.userNumber;
  rec.log(`- persons before: ${await count()}`);
  await deleteUsers(rec, 'wipe-all', { mode: 'all' });
  rec.log(`- persons after: ${await count()}`);
  for (const [name, path] of [
    ['cards', '/ISAPI/AccessControl/CardInfo/Count?format=json'],
    ['faces', '/ISAPI/Intelligent/FDLib/Count?format=json'],
  ] as const) {
    const res = await client.request('GET', path, { context: ctx });
    rec.save(`write/wipe-${name}-count-after`, res);
    rec.log(`- ${name} after: \`${res.text.replace(/\s+/g, ' ').slice(0, 160)}\``);
  }
  await call(rec, 'wipe-clearPlans', 'PUT', '/ISAPI/AccessControl/ClearPlansCfg?format=json', {
    ClearPlansCfg: { ClearFlags: { userRightWeekPlan: true, userRightTemplate: true } },
  });
  for (const no of [1, 2, 3]) {
    const t = await call(rec, `wipe-template-${no}-after`, 'GET', `/ISAPI/AccessControl/UserRightPlanTemplate/${no}?format=json`);
    rec.log(`  - template ${no}: \`${t.text.replace(/\s+/g, ' ').slice(0, 200)}\``);
  }
  const w1 = await call(rec, 'wipe-weekPlan-1-after', 'GET', '/ISAPI/AccessControl/UserRightWeekPlanCfg/1?format=json');
  rec.log(`  - week plan 1: ${describePlan(w1, ['Monday', 'Sunday'])}`);

  if (files) {
    // With nobody else on the terminal the face duplicate check can't interfere.
    await call(rec, 'wipe-weekPlan-128', 'PUT', `/ISAPI/AccessControl/UserRightWeekPlanCfg/${TEST_WEEK_PLAN}?format=json`, weekPlan(
      Object.fromEntries(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((d) => [d, [['00:00:00', '24:00:00'] as [string, string]]])),
      true,
    ));
    await call(rec, 'wipe-template-1024', 'PUT', `/ISAPI/AccessControl/UserRightPlanTemplate/${TEST_TEMPLATE}?format=json`, {
      UserRightPlanTemplate: { enable: true, templateName: 'recon', weekPlanNo: TEST_WEEK_PLAN, holidayGroupNo: '' },
    });
    await call(rec, 'wipe-user-a', 'PUT', '/ISAPI/AccessControl/UserInfo/SetUp?format=json', userBody(EMP_A, 'Тест А'));
    await call(rec, 'wipe-user-b', 'PUT', '/ISAPI/AccessControl/UserInfo/SetUp?format=json', userBody(EMP_B, 'Тест Б'));
    await faces(rec, files, 'empty-terminal');
    await deleteUsers(rec, 'wipe-final', { mode: 'all' });
    await call(rec, 'wipe-final-clearPlans', 'PUT', '/ISAPI/AccessControl/ClearPlansCfg?format=json', {
      ClearPlansCfg: { ClearFlags: { userRightWeekPlan: true, userRightTemplate: true } },
    });
  }
  rec.flush('wipe');
}

// ---------------------------------------------------------------- time, door

export async function commandSettings(rec: Recorder): Promise<void> {
  rec.log('# settings: time (В12) and door parameters (В14)');
  const timeRes = await client.request('GET', '/ISAPI/System/time', { context: ctx });
  const originalZone = /<timeZone>([^<]*)</.exec(timeRes.text)?.[1] ?? 'CST-3:00:00';
  const deviceTime = /<localTime>([^<]*)</.exec(timeRes.text)?.[1];
  rec.log(`\n## Time\n\n- device ${deviceTime}, server ${new Date().toISOString()}, zone \`${originalZone}\``);

  const put = (name: string, localTime: string, timeZone: string) =>
    call(rec, name, 'PUT', '/ISAPI/System/time', `<?xml version="1.0" encoding="UTF-8"?>
<Time version="2.0" ${ISAPI_NS}>
<timeMode>manual</timeMode>
<localTime>${localTime}</localTime>
<timeZone>${timeZone}</timeZone>
</Time>`);
  const readTime = async () => {
    const r = await client.request('GET', '/ISAPI/System/time', { context: ctx });
    return `${/<localTime>([^<]*)</.exec(r.text)?.[1]} ${/<timeZone>([^<]*)</.exec(r.text)?.[1]}`;
  };
  const local = (offsetHours: number, withOffset: 'offset' | 'none' | 'Z') => {
    const d = new Date(Date.now() + offsetHours * 3600_000);
    const base = d.toISOString().slice(0, 19);
    const sign = offsetHours >= 0 ? '+' : '-';
    const hh = String(Math.abs(offsetHours)).padStart(2, '0');
    if (withOffset === 'Z') return `${new Date().toISOString().slice(0, 19)}Z`;
    return withOffset === 'offset' ? `${base}${sign}${hh}:00` : base;
  };
  await put('time-set-offset', local(3, 'offset'), 'CST-3:00:00');
  rec.log(`  - read back: ${await readTime()}`);
  await put('time-set-no-offset', local(3, 'none'), 'CST-3:00:00');
  rec.log(`  - read back: ${await readTime()}`);
  await put('time-set-Z', local(0, 'Z'), 'CST-3:00:00');
  rec.log(`  - read back (sent UTC with Z): ${await readTime()}`);
  await put('time-zone-plus2', local(2, 'offset'), 'CST-2:00:00');
  rec.log(`  - read back after CST-2:00:00: ${await readTime()}`);
  await put('time-zone-minus5', local(-5, 'offset'), 'CST+5:00:00');
  rec.log(`  - read back after CST+5:00:00: ${await readTime()}`);
  const ev = await client.request('POST', '/ISAPI/AccessControl/AcsEvent?format=json', {
    context: ctx,
    contentType: 'application/json',
    body: json({ AcsEventCond: { searchID: `t-${Date.now()}`, searchResultPosition: 0, maxResults: 3, major: 0, minor: 0, timeReverseOrder: true } }),
  });
  rec.log(`  - event times while in CST+5: ${[...ev.text.matchAll(/"time"\s*:\s*"([^"]+)"/g)].map((m) => m[1]).join(', ')}`);
  await put('time-restore', local(3, 'offset'), originalZone);
  rec.log(`  - restored: ${await readTime()} (server ${new Date().toISOString()})`);

  rec.log('\n## Door parameters\n');
  const door = await client.request('GET', '/ISAPI/AccessControl/Door/param/1', { context: ctx });
  const original = door.text;
  const duration = /<openDuration>(\d+)</.exec(original)?.[1] ?? '3';
  await call(rec, 'door-full-same', 'PUT', '/ISAPI/AccessControl/Door/param/1', original);
  await call(rec, 'door-partial', 'PUT', '/ISAPI/AccessControl/Door/param/1', `<?xml version="1.0" encoding="UTF-8"?>
<DoorParam version="2.0" ${ISAPI_NS}>
<openDuration>${Number(duration) + 1}</openDuration>
</DoorParam>`);
  const after = await client.request('GET', '/ISAPI/AccessControl/Door/param/1', { context: ctx });
  rec.save('write/door-after-partial', after);
  const fields = (xml: string) => new Map([...xml.matchAll(/<(\w+)>([^<]*)<\/\1>/g)].map((m) => [m[1]!, m[2]!]));
  const before = fields(original);
  const changed = [...fields(after.text)].filter(([k, v]) => before.get(k) !== v).map(([k]) => k);
  rec.log(`  - fields changed by partial PUT: ${changed.join(', ') || 'none'}`);
  await call(rec, 'door-restore', 'PUT', '/ISAPI/AccessControl/Door/param/1', original);
  const restored = await client.request('GET', '/ISAPI/AccessControl/Door/param/1', { context: ctx });
  rec.log(`  - restored identical: ${restored.text === original}`);
  rec.flush('settings');
}

// ---------------------------------------------------------------- capture

/**
 * CaptureFaceData (В16) / CaptureCardInfo (В9). Someone must stand at the
 * terminal. The captured picture goes to `--out-image` (outside the repo) and
 * is never written to the samples.
 */
export async function commandCapture(rec: Recorder, what: 'face' | 'card', outImage: string | undefined): Promise<void> {
  rec.log(`# capture-${what}`);
  const started = performance.now();
  if (what === 'card') {
    const res = await client.request('GET', '/ISAPI/AccessControl/CaptureCardInfo?format=json', { context: ctx, timeoutMs: 90_000 });
    rec.save('capture/card', res);
    const cardNo = /"cardNo"\s*:\s*"([^"]*)"/.exec(res.text)?.[1];
    rec.log(`- \`GET /ISAPI/AccessControl/CaptureCardInfo\` → ${kind(res)} ${status(res)} after ${Math.round(performance.now() - started)} ms`);
    if (cardNo !== undefined) {
      rec.log(`- cardNo: ${cardNo.length} chars, digits only: ${/^\d+$/.test(cardNo)}, leading zero: ${cardNo.startsWith('0')}, masked \`${rec.sanitizer.pseudonym('cardNo', cardNo)}\``);
    }
    rec.flush('capture-card');
    return;
  }
  const res = await client.request('POST', '/ISAPI/AccessControl/CaptureFaceData', {
    context: ctx,
    timeoutMs: 90_000,
    contentType: 'application/xml',
    body: `<?xml version="1.0" encoding="UTF-8"?>
<CaptureFaceDataCond version="2.0" ${ISAPI_NS}>
<captureInfrared>false</captureInfrared>
<dataType>binary</dataType>
</CaptureFaceDataCond>`,
  });
  const ct = res.headers.get('content-type') ?? '';
  rec.log(`- \`POST /ISAPI/AccessControl/CaptureFaceData\` (binary) → HTTP ${res.status}, \`${ct}\`, ${res.body.length} bytes after ${Math.round(performance.now() - started)} ms`);
  const boundary = /boundary=("?)([^";]+)\1/i.exec(ct)?.[2];
  if (boundary) {
    // Parts: XML/JSON status + JPEG. Log headers and sizes only.
    const raw = new TextDecoder('latin1').decode(res.body);
    const parts = raw.split(`--${boundary}`).filter((p) => p.trim() !== '' && p.trim() !== '--');
    for (const [i, part] of parts.entries()) {
      const headerEnd = part.indexOf('\r\n\r\n');
      const headers = part.slice(0, headerEnd).trim().replace(/\r?\n/g, '; ');
      const bodyLength = part.length - headerEnd - 4 - 2;
      rec.log(`  - part ${i + 1}: \`${headers}\`, ${bodyLength} bytes`);
      if (/xml|json/i.test(headers)) {
        rec.save(`capture/face-part-${i + 1}`, { text: part.slice(headerEnd + 4), contentType: headers });
      } else if (outImage && /image/i.test(headers)) {
        // latin1 maps bytes 1:1 to chars, so string offsets are byte offsets.
        const start = raw.indexOf(part) + headerEnd + 4;
        await Bun.write(outImage, res.body.slice(start, start + bodyLength));
        rec.log(`  - picture written outside the repo (${bodyLength} bytes)`);
      }
    }
  } else {
    rec.save('capture/face-response', res);
    rec.log(`  - ${status(res)}; captureProgress ${/<captureProgress>(\d+)</.exec(res.text)?.[1] ?? '?'}`);
    // Progress-polling firmwares answer immediately and expose the result later.
    for (let i = 0; i < 30 && res.status === 200; i++) {
      await sleep(1000);
      const p = await client.request('GET', '/ISAPI/AccessControl/CaptureFaceData/Progress', { context: ctx });
      const progress = /<captureProgress>(\d+)</.exec(p.text)?.[1];
      rec.log(`  - progress poll ${i + 1}: HTTP ${p.status} ${status(p)} captureProgress=${progress ?? '?'}`);
      if (progress === '100' || p.status !== 200) {
        rec.save('capture/face-progress-last', p);
        break;
      }
    }
  }
  rec.flush('capture-face');
}

/**
 * В22 (step 219): can a capture be cancelled? Nobody at the terminal. While a
 * face capture waits: every way of sending `cancelFlag` the capabilities
 * offer, and `/Progress`. Then: does closing our connection free the terminal
 * (a new capture right after), how long it stays busy, and how the card
 * capture ends when nobody presents a card.
 */
export async function commandCaptureCancel(rec: Recorder): Promise<void> {
  rec.log('# capture-cancel');
  const FACE = '/ISAPI/AccessControl/CaptureFaceData';
  const CARD = '/ISAPI/AccessControl/CaptureCardInfo?format=json';
  const startBody = `<CaptureFaceDataCond version="2.0" ${ISAPI_NS}><captureInfrared>false</captureInfrared><dataType>binary</dataType></CaptureFaceDataCond>`;
  const cancelCond = `<CaptureFaceDataCond version="2.0" ${ISAPI_NS}><captureInfrared>false</captureInfrared><dataType>binary</dataType><cancelFlag>true</cancelFlag></CaptureFaceDataCond>`;
  const cancelRoot = `<CaptureFaceData version="2.0" ${ISAPI_NS}><cancelFlag>true</cancelFlag></CaptureFaceData>`;
  // Every capture in its own digest context: they run side by side.
  const face = (signal?: AbortSignal) =>
    client.request('POST', FACE, { body: startBody, contentType: 'application/xml', timeoutMs: 60_000, context: new DigestContext(), signal });
  const card = (signal?: AbortSignal) => client.request('GET', CARD, { timeoutMs: 60_000, context: new DigestContext(), signal });
  const ended = async (label: string, started: number, pending: Promise<ReconResponse>) => {
    const res = await pending.catch((error: Error) => error);
    const outcome = res instanceof Error ? `failed (${res.name})` : `${kind(res)} ${status(res)}`;
    rec.log(`  - ${label} ended after ${Math.round(performance.now() - started)} ms: ${outcome}`);
    return res;
  };
  // A refusal as busy comes at once; the attempt that is not refused is the accepted one.
  const busyFor = async (start: () => Promise<ReconResponse>, since: number, label: string): Promise<void> => {
    for (let i = 0; i < 80; i++) {
      const attempt = performance.now();
      const res = await start();
      if (!/deviceBusy/.test(res.text)) {
        rec.log(
          `  - ${label}: busy until ${Math.round(attempt - since)} ms; the next capture then lasted ${Math.round(performance.now() - attempt)} ms: ${kind(res)} ${status(res)}`,
        );
        return;
      }
      if (i === 0) rec.save('capture/busy', res);
      await sleep(500);
    }
    rec.log(`  - ${label}: still busy after 80 tries`);
  };

  const attempts: [string, string, string | undefined][] = [
    ['POST', FACE, cancelCond],
    ['POST', FACE, cancelRoot],
    ['PUT', FACE, cancelRoot],
    ['GET', `${FACE}/Progress`, undefined],
    ['PUT', `${FACE}/Progress`, cancelRoot],
    ['PUT', `${FACE}/cancel`, undefined],
  ];
  for (const [index, [method, path, body]] of attempts.entries()) {
    const started = performance.now();
    const pending = face();
    await sleep(3000);
    const res = await client.request(method, path, { body, contentType: body ? 'application/xml' : undefined, context: new DigestContext() });
    rec.save(`capture/cancel-${index + 1}`, res);
    rec.log(`- capture waiting; \`${method} ${path}\`${body?.includes('cancelFlag') ? ' with cancelFlag' : ''} → ${kind(res)} ${status(res)}`);
    const res2 = await ended('the waiting capture', started, pending);
    // The terminal stays busy a moment after it answered: measured, then waited out.
    if (!(res2 instanceof Error)) await busyFor(face, performance.now(), 'after its answer');
    // busyFor ended on an answer too: its busy tail is waited out with room to spare.
    await sleep(6000);
  }

  for (const [what, start] of [['face', face], ['card', card]] as const) {
    const started = performance.now();
    const abort = new AbortController();
    const pending = start(abort.signal);
    await sleep(3000);
    abort.abort();
    await pending.catch(() => undefined);
    rec.log(`- ${what}: our connection closed 3 s into the capture`);
    await busyFor(() => start(), started, 'since the first began');
    await sleep(6000);
  }

  const started = performance.now();
  const res = await ended('card capture, nobody presents a card', started, card());
  if (!(res instanceof Error)) {
    rec.save('capture/card-window', res);
    await busyFor(card, performance.now(), 'after its answer');
  }
  rec.flush('capture-cancel');
}

// ---------------------------------------------------------------- network

/** В15: change the IP and back. The new address must be free in the same subnet. */
export async function commandNetwork(rec: Recorder, newIp: string): Promise<void> {
  rec.log(`# network: change IP to ${newIp} and back`);
  const path = '/ISAPI/System/Network/interfaces/1/ipAddress';
  const original = await client.request('GET', path, { context: ctx });
  const oldIp = /<IPAddress[^>]*>[\s\S]*?<ipAddress>([^<]+)</.exec(original.text)?.[1];
  if (!oldIp) throw new Error('cannot read the current ipAddress');
  const probe = await fetch(`http://${newIp}/`, { signal: AbortSignal.timeout(3000) }).then(
    () => true,
    () => false,
  );
  if (probe) {
    rec.log(`- ${newIp} already answers — refusing (plan: conflict check before PUT)`);
    rec.flush('network');
    return;
  }
  rec.log(`- conflict check: nobody answers on ${newIp}`);
  const replaced = original.text.replace(`<ipAddress>${oldIp}</ipAddress>`, `<ipAddress>${newIp}</ipAddress>`);
  const started = Date.now();
  const res = await client
    .request('PUT', path, { context: ctx, body: replaced, contentType: 'application/xml', timeoutMs: 15_000 })
    .catch((e: Error) => e);
  if (res instanceof Error) rec.log(`- PUT new address: no answer (${res.message}) — outcome unknown`);
  else {
    rec.save('network/put-new-ip', res);
    rec.log(`- PUT new address → ${kind(res)} ${status(res)} ${/<statusString>([^<]*)</.exec(res.text)?.[1] ?? ''}`);
  }
  const moved = new ReconClient({ ...client.target, host: newIp });
  const waitFor = async (c: typeof moved, label: string) => {
    for (let i = 0; i < 90; i++) {
      const r = await c.request('GET', '/ISAPI/System/deviceInfo', { timeoutMs: 2000 }).catch(() => null);
      if (r?.status === 200) {
        rec.log(`- ${label} answers after ${Math.round((Date.now() - started) / 1000)} s`);
        return true;
      }
      await sleep(2000);
    }
    rec.log(`- ${label} did not answer within 3 min`);
    return false;
  };
  const oldStill = await client.request('GET', '/ISAPI/System/deviceInfo', { timeoutMs: 2000 }).then((r) => r.status, () => 'no answer');
  rec.log(`- old address right after PUT: ${oldStill}`);
  if (!(await waitFor(moved, `new address ${newIp}`))) {
    rec.flush('network');
    return;
  }
  const back = await moved.request('PUT', path, { body: original.text, contentType: 'application/xml', timeoutMs: 15_000 }).catch((e: Error) => e);
  rec.log(`- PUT old address back → ${back instanceof Error ? back.message : `${kind(back)} ${status(back)}`}`);
  await waitFor(client, `old address ${oldIp}`);
  rec.flush('network');
}
