#!/usr/bin/env bun
/**
 * ISAPI reconnaissance of a live terminal (step 85, [GATE]).
 *
 * Answers the questions В1–В17 of docs/plan/stage2-devices.md («Что мы не знаем
 * о терминале») and records masked samples to docs/iflow/recon/<model>-<firmware>/.
 * Developer tool, not part of the server: nothing imports it.
 *
 *   bun packages/server/src/modules/devices/cli/isapi-recon.ts <command> [options]
 *
 * Commands:
 *   read                     capabilities, counters, configs (GET/POST search only)
 *   behavior                 digest vs curl, nonce, parallel requests, serialNo growth,
 *                            AcsEvent paging/filters/time formats, HTTPS certificate
 *   nonce-lifetime [--minutes N]      reuse one nonce until the terminal refuses it
 *   stream [--seconds N] [--mode alert|subscribe]   record the event stream
 *   long-stream [--minutes N]         keep alertStream open, measure gaps (В6)
 *     stream options: --save-cap-pic (the «linkage» snapshot — NOT the pass
 *                     picture: that is uploadVerificationPic, step 102, ADR-0017),
 *                     --open-door-at N (remote door open N s after start)
 *
 * Write commands — ONLY on a test terminal (recon-write.ts):
 *   write [--face f.jpg --face-small s.jpg --not-face g.jpg]
 *                            templates, persons, pins, cards, faces, delete;
 *                            removes its `recon…` objects in `finally`
 *   wipe [--face …]          deletes EVERY person, clears user-right plans,
 *                            then face upload on an empty terminal
 *   settings                 time zone / time formats, full and partial Door/param
 *                            PUT; restores the original values
 *   capture-face [--out-image path-outside-repo]   someone at the terminal
 *   capture-card                                   someone at the terminal
 *   network --new-ip A.B.C.D change the IP and back (В15)
 *
 * Pictures of people (faces, pass frames) are never written to the samples.
 * Every command stops at the first refused login (AuthRefusedError): on
 * 2026-09-27 a burst of refusals locked the recon IP out of the terminal.
 *
 * Connection comes from the local .env (never from the command line):
 *   DEVICE_RECON_HOST, DEVICE_RECON_LOGIN, DEVICE_RECON_PASSWORD,
 *   optional DEVICE_RECON_SCHEME (http|https); the port is the standard one of the scheme.
 *
 * Never prints or writes the password, the Authorization header, pins or
 * request bodies with secrets; person data in samples is pseudonymised
 * (recon-sanitize.ts); pictures are never written, only their size.
 */
import { X509Certificate } from 'node:crypto';
import { connect } from 'node:tls';

import { client, json, kind, option, type Recorder, recorder, sleep, status } from './recon-common';
import { AuthRefusedError, DigestContext, ReconClient, type ReconResponse } from './recon-http';
import {
  commandCapture,
  commandNetwork,
  commandSettings,
  commandWipe,
  commandWrite,
  type FaceFiles,
} from './recon-write';


// ---------------------------------------------------------------- read

type ReadItem = { name: string; path: string; method?: 'GET' | 'POST'; body?: unknown; both?: boolean };

/**
 * Everything the plan needs to know about limits and formats. `both` — also
 * request the other representation (with/without ?format=json) for В1.
 */
const READS: ReadItem[] = [
  { name: 'system/deviceInfo', path: '/ISAPI/System/deviceInfo', both: true },
  { name: 'system/capabilities', path: '/ISAPI/System/capabilities', both: true },
  { name: 'system/time', path: '/ISAPI/System/time', both: true },
  { name: 'system/time-capabilities', path: '/ISAPI/System/time/capabilities', both: true },
  { name: 'system/time-ntpServers', path: '/ISAPI/System/time/ntpServers' },
  { name: 'system/network-interfaces', path: '/ISAPI/System/Network/interfaces', both: true },
  { name: 'system/network-interface1-ipAddress', path: '/ISAPI/System/Network/interfaces/1/ipAddress', both: true },
  { name: 'system/network-interface1-ipAddress-capabilities', path: '/ISAPI/System/Network/interfaces/1/ipAddress/capabilities' },
  { name: 'system/network-capabilities', path: '/ISAPI/System/Network/capabilities' },
  { name: 'system/security-capabilities', path: '/ISAPI/Security/capabilities' },
  { name: 'system/deviceLanguage', path: '/ISAPI/System/DeviceLanguage', both: true },
  { name: 'system/deviceLanguage-capabilities', path: '/ISAPI/System/DeviceLanguage/capabilities', both: true },
  { name: 'acs/capabilities', path: '/ISAPI/AccessControl/capabilities', both: true },
  { name: 'acs/acsCfg', path: '/ISAPI/AccessControl/AcsCfg?format=json', both: true },
  { name: 'acs/acsCfg-capabilities', path: '/ISAPI/AccessControl/AcsCfg/capabilities?format=json', both: true },
  { name: 'acs/acsWorkStatus', path: '/ISAPI/AccessControl/AcsWorkStatus?format=json', both: true },
  { name: 'acs/deployInfo', path: '/ISAPI/AccessControl/DeployInfo', both: true },
  { name: 'acs/deployInfo-capabilities', path: '/ISAPI/AccessControl/DeployInfo/capabilities', both: true },
  { name: 'users/capabilities', path: '/ISAPI/AccessControl/UserInfo/capabilities?format=json', both: true },
  { name: 'users/count', path: '/ISAPI/AccessControl/UserInfo/Count?format=json', both: true },
  {
    name: 'users/search',
    path: '/ISAPI/AccessControl/UserInfo/Search?format=json',
    method: 'POST',
    body: { UserInfoSearchCond: { searchID: 'recon', searchResultPosition: 0, maxResults: 100 } },
  },
  { name: 'users/delete-capabilities', path: '/ISAPI/AccessControl/UserInfoDetail/Delete/capabilities?format=json', both: true },
  { name: 'users/clearPlansCfg-capabilities', path: '/ISAPI/AccessControl/ClearPlansCfg/capabilities?format=json', both: true },
  { name: 'cards/capabilities', path: '/ISAPI/AccessControl/CardInfo/capabilities?format=json', both: true },
  { name: 'cards/count', path: '/ISAPI/AccessControl/CardInfo/Count?format=json' },
  {
    name: 'cards/search',
    path: '/ISAPI/AccessControl/CardInfo/Search?format=json',
    method: 'POST',
    body: { CardInfoSearchCond: { searchID: 'recon', searchResultPosition: 0, maxResults: 100 } },
  },
  { name: 'cards/captureCardInfo-capabilities', path: '/ISAPI/AccessControl/CaptureCardInfo/capabilities?format=json', both: true },
  // Типы карт считывателя — постоянные настройки (шаг 139, FIXED_TERMINAL_SETTINGS.cards).
  { name: 'cards/rfCardCfg', path: '/ISAPI/AccessControl/Configuration/RFCardCfg?format=json' },
  { name: 'cards/rfCardCfg-capabilities', path: '/ISAPI/AccessControl/Configuration/RFCardCfg/capabilities?format=json' },
  { name: 'cards/m1CardEncryptCfg', path: '/ISAPI/AccessControl/M1CardEncryptCfg' },
  { name: 'cards/m1CardEncryptCfg-capabilities', path: '/ISAPI/AccessControl/M1CardEncryptCfg/capabilities' },
  { name: 'cards/nfcCfg', path: '/ISAPI/AccessControl/Configuration/NFCCfg?format=json' },
  { name: 'cards/nfcCfg-capabilities', path: '/ISAPI/AccessControl/Configuration/NFCCfg/capabilities?format=json' },
  { name: 'cards/nfcEncryptionParams', path: '/ISAPI/AccessControl/NFCMgr/NFCEncryptionParams?format=json' },
  {
    name: 'cards/nfcEncryptionParams-capabilities',
    path: '/ISAPI/AccessControl/NFCMgr/NFCEncryptionParams/capabilities?format=json',
  },
  { name: 'faces/fdlib', path: '/ISAPI/Intelligent/FDLib?format=json', both: true },
  { name: 'faces/fdlib-capabilities', path: '/ISAPI/Intelligent/FDLib/capabilities?format=json', both: true },
  { name: 'faces/fdlib-count', path: '/ISAPI/Intelligent/FDLib/Count?format=json' },
  {
    name: 'faces/fdsearch',
    path: '/ISAPI/Intelligent/FDLib/FDSearch?format=json',
    method: 'POST',
    body: { searchResultPosition: 0, maxResults: 30, faceLibType: 'blackFD', FDID: '1' },
  },
  { name: 'faces/faceRecognizeMode', path: '/ISAPI/AccessControl/FaceRecognizeMode?format=json', both: true },
  { name: 'faces/faceRecognizeMode-capabilities', path: '/ISAPI/AccessControl/FaceRecognizeMode/capabilities?format=json', both: true },
  { name: 'faces/captureFaceData-capabilities', path: '/ISAPI/AccessControl/CaptureFaceData/capabilities', both: true },
  { name: 'plans/weekPlan-capabilities', path: '/ISAPI/AccessControl/UserRightWeekPlanCfg/capabilities?format=json', both: true },
  { name: 'plans/template-capabilities', path: '/ISAPI/AccessControl/UserRightPlanTemplate/capabilities?format=json', both: true },
  { name: 'plans/weekPlan-1', path: '/ISAPI/AccessControl/UserRightWeekPlanCfg/1?format=json', both: true },
  { name: 'plans/template-1', path: '/ISAPI/AccessControl/UserRightPlanTemplate/1?format=json', both: true },
  { name: 'plans/weekPlan-2', path: '/ISAPI/AccessControl/UserRightWeekPlanCfg/2?format=json' },
  { name: 'plans/template-2', path: '/ISAPI/AccessControl/UserRightPlanTemplate/2?format=json' },
  { name: 'plans/holidayGroup-capabilities', path: '/ISAPI/AccessControl/UserRightHolidayGroupCfg/capabilities?format=json' },
  { name: 'events/acsEvent-capabilities', path: '/ISAPI/AccessControl/AcsEvent/capabilities?format=json', both: true },
  { name: 'events/acsEventTotalNum-capabilities', path: '/ISAPI/AccessControl/AcsEventTotalNum/capabilities?format=json' },
  {
    name: 'events/acsEventTotalNum',
    path: '/ISAPI/AccessControl/AcsEventTotalNum?format=json',
    method: 'POST',
    body: { AcsEventTotalNumCond: { major: 0, minor: 0 } },
  },
  { name: 'events/storageCfg', path: '/ISAPI/AccessControl/AcsEvent/StorageCfg?format=json', both: true },
  { name: 'events/storageCfg-capabilities', path: '/ISAPI/AccessControl/AcsEvent/StorageCfg/capabilities?format=json', both: true },
  { name: 'events/eventOptimizationCfg', path: '/ISAPI/AccessControl/EventOptimizationCfg?format=json' },
  { name: 'events/subscribeEventCap', path: '/ISAPI/Event/notification/subscribeEventCap', both: true },
  { name: 'events/httpHosts-capabilities', path: '/ISAPI/Event/notification/httpHosts/capabilities' },
  { name: 'door/param-1', path: '/ISAPI/AccessControl/Door/param/1', both: true },
  { name: 'door/param-1-capabilities', path: '/ISAPI/AccessControl/Door/param/1/capabilities', both: true },
  { name: 'door/remoteControl-capabilities', path: '/ISAPI/AccessControl/RemoteControl/door/capabilities', both: true },
  { name: 'door/cardReaderCfg-1', path: '/ISAPI/AccessControl/CardReaderCfg/1?format=json' },
  { name: 'door/cardReaderCfg-capabilities', path: '/ISAPI/AccessControl/CardReaderCfg/capabilities?format=json' },
  { name: 'door/lockType', path: '/ISAPI/AccessControl/Configuration/lockType?format=json' },
  { name: 'door/verifyWeekPlan-1', path: '/ISAPI/AccessControl/VerifyWeekPlanCfg/1?format=json' },
  { name: 'door/verifyPlanTemplate-1', path: '/ISAPI/AccessControl/VerifyPlanTemplate/1?format=json' },
  { name: 'door/cardReaderPlan-1', path: '/ISAPI/AccessControl/CardReaderPlan/1?format=json' },
  { name: 'system/mutexFunction-capabilities', path: '/ISAPI/System/mutexFunction/capabilities?format=json' },
];

function otherRepresentation(path: string): string {
  if (path.includes('?format=json')) return path.replace(/[?&]format=json/, '');
  return `${path}${path.includes('?') ? '&' : '?'}format=json`;
}

async function commandRead(): Promise<void> {
  const rec = await recorder();
  rec.log('# read');
  rec.log('');
  rec.log('| Sample | Request | Result | ResponseStatus |');
  rec.log('|---|---|---|---|');
  const context = new DigestContext();
  for (const item of READS) {
    const variants = item.both ? [item.path, otherRepresentation(item.path)] : [item.path];
    for (const [i, path] of variants.entries()) {
      const method = item.method ?? 'GET';
      const res = await client.request(method, path, {
        context,
        body: item.body === undefined ? undefined : json(item.body),
        contentType: item.body === undefined ? undefined : 'application/json',
      });
      const name = i === 0 ? item.name : `${item.name}.alt`;
      rec.save(name, res);
      rec.log(`| ${name} | \`${method} ${path}\` | ${kind(res)} | ${status(res)} |`);
    }
  }
  rec.flush('read');
}

// ---------------------------------------------------------------- behavior

/** curl --digest as the reference implementation; password goes via stdin config, not argv. */
async function curlStatus(method: string, path: string, body?: string): Promise<string> {
  const t = client.target;
  const config = [
    `user = "${t.login}:${t.password}"`,
    'digest',
    'silent',
    'output = "/dev/null"',
    'write-out = "%{http_code}"',
    'max-time = 15',
    `request = "${method}"`,
    ...(body ? [`data = ${JSON.stringify(body)}`, 'header = "Content-Type: application/json"'] : []),
    `url = "${client.origin}${path}"`,
  ].join('\n');
  const proc = Bun.spawn(['curl', '--config', '-'], { stdin: new TextEncoder().encode(config), stdout: 'pipe', stderr: 'pipe' });
  const out = await new Response(proc.stdout).text();
  await proc.exited;
  return out.trim() || `exit ${proc.exitCode}`;
}

/** Maximum of beginSerialNo/endSerialNo in AcsEvent capabilities. */
const MAX_SERIAL = 3_000_000_000;

type AcsEventItem = { serialNo?: number; major?: number; minor?: number; time?: string };

async function acsSearch(
  cond: Record<string, unknown>,
  context: DigestContext,
): Promise<{ res: ReconResponse; list: AcsEventItem[]; total?: number; numOfMatches?: number; statusStrg?: string }> {
  const res = await client.request('POST', '/ISAPI/AccessControl/AcsEvent?format=json', {
    context,
    body: json({ AcsEventCond: { searchID: `recon-${Date.now()}`, searchResultPosition: 0, maxResults: 30, ...cond } }),
    contentType: 'application/json',
  });
  try {
    const parsed = JSON.parse(res.text) as {
      AcsEvent?: { InfoList?: AcsEventItem[]; totalMatches?: number; numOfMatches?: number; responseStatusStrg?: string };
    };
    return {
      res,
      list: parsed.AcsEvent?.InfoList ?? [],
      total: parsed.AcsEvent?.totalMatches,
      numOfMatches: parsed.AcsEvent?.numOfMatches,
      statusStrg: parsed.AcsEvent?.responseStatusStrg,
    };
  } catch {
    return { res, list: [] };
  }
}

async function maxSerial(context: DigestContext): Promise<number> {
  // timeReverseOrder sorts by time, not by serialNo (events of one second come
  // out of order) — take the max over a page.
  const { list } = await acsSearch({ major: 0, minor: 0, timeReverseOrder: true, maxResults: 30 }, context);
  return Math.max(0, ...list.map((e) => e.serialNo ?? 0));
}

async function commandBehavior(): Promise<void> {
  const rec = await recorder();
  const log = rec.log.bind(rec);
  log('# behavior');

  // --- digest vs curl
  log('\n## Digest: own client vs curl --digest\n');
  const probes: Array<[string, string, string?]> = [
    ['GET', '/ISAPI/System/deviceInfo'],
    ['GET', '/ISAPI/AccessControl/UserInfo/Count?format=json'],
    ['POST', '/ISAPI/AccessControl/AcsEvent?format=json', json({ AcsEventCond: { searchID: 'c', searchResultPosition: 0, maxResults: 1, major: 0, minor: 0 } })],
  ];
  for (const [method, path, body] of probes) {
    const own = await client.request(method, path, { body, contentType: body ? 'application/json' : undefined });
    const curl = await curlStatus(method, path, body);
    log(`- \`${method} ${path}\`: own ${own.status} (401 round trips: ${own.challenges}), curl ${curl}`);
  }
  const shapes = new DigestContext();
  await client.request('GET', '/ISAPI/System/deviceInfo', { context: shapes });
  // The challenge is public (sent to anyone); the response hash is NOT recorded:
  // with a weak password it allows offline guessing.
  log(`- challenge: \`${shapes.seen[0]?.raw.replace(/nonce="[^"]*"/, 'nonce="…"')}\``);
  log(`- nonce sample (decoded base64): \`${Buffer.from(shapes.seen[0]?.nonce ?? '', 'base64').toString('latin1').replace(/[^\x20-\x7e]/g, '?')}\``);

  // --- nonce reuse
  log('\n## Nonce reuse (pre-emptive auth with a cached challenge)\n');
  const ctx = new DigestContext();
  for (let i = 0; i < 5; i++) {
    const r = await client.request('GET', '/ISAPI/System/deviceInfo', { context: ctx });
    log(`- request ${i + 1}: ${r.status}, 401 round trips ${r.challenges}, nc=${ctx.nc}, ${r.elapsedMs} ms`);
  }
  // nc replay: send the same nc again.
  ctx.nc -= 1;
  const replay = await client.request('GET', '/ISAPI/System/deviceInfo', { context: ctx });
  log(`- nc replay (same nc as previous request): ${replay.status}, 401 round trips ${replay.challenges}`);
  // nc going backwards by a lot.
  ctx.nc = 0;
  const back = await client.request('GET', '/ISAPI/System/deviceInfo', { context: ctx });
  log(`- nc reset to 1 on the same nonce: ${back.status}, 401 round trips ${back.challenges}`);
  const staleHeaders = ctx.seen.slice(1).map((c) => `stale=${c.stale}`);
  log(`- challenges after the first: ${staleHeaders.join(', ') || 'none'}`);

  // --- two contexts sharing nothing vs sharing one nonce
  log('\n## Parallel requests\n');
  // Parallel handshakes with separate nonces: the first run gave one 401 out of
  // 5 (see the ADR). Each such refusal may count toward the ~5-failures IP lock,
  // so the 5-way variant runs only on request.
  const widths = process.argv.includes('--parallel-handshakes') ? [2, 5] : [2];
  for (const n of widths) {
    const fresh = await Promise.all(
      Array.from({ length: n }, () => client.request('GET', '/ISAPI/System/deviceInfo', { context: new DigestContext() })),
    );
    log(`- ${n} parallel, separate contexts: ${fresh.map((r) => `${r.status}/${r.elapsedMs}ms`).join(', ')}`);
  }
  const shared = new DigestContext();
  await client.request('GET', '/ISAPI/System/deviceInfo', { context: shared });
  const sharedResults = await Promise.all(
    Array.from({ length: 5 }, () => client.request('GET', '/ISAPI/System/deviceInfo', { context: shared })),
  );
  log(`- 5 parallel sharing one nonce (nc 2..6, sent concurrently): ${sharedResults.map((r) => `${r.status}(401×${r.challenges})`).join(', ')}`);
  const slow = client.request('POST', '/ISAPI/AccessControl/AcsEvent?format=json', {
    context: new DigestContext(),
    body: json({ AcsEventCond: { searchID: 'slow', searchResultPosition: 0, maxResults: 30, major: 0, minor: 0 } }),
    contentType: 'application/json',
  });
  const quick = client.request('GET', '/ISAPI/System/time', { context: new DigestContext() });
  const [s, q] = await Promise.all([slow, quick]);
  log(`- AcsEvent page + GET time in parallel: ${s.status}/${s.elapsedMs}ms, ${q.status}/${q.elapsedMs}ms`);
  log(`- keep-alive: \`Connection: ${q.headers.get('connection') ?? '(absent)'}\``);
  log(`- Date header vs server clock: \`${q.headers.get('date')}\` / server UTC ${new Date().toUTCString()}`);

  // --- В3: serialNo growth per request
  log('\n## В3: does every request write a journal event?\n');
  const ev = new DigestContext();
  const before = await maxSerial(ev);
  const remoteBefore = await acsSearch({ major: 3, minor: 0, timeReverseOrder: true, maxResults: 30 }, ev);
  rec.save('behavior/acsEvent-major3-before', remoteBefore.res);
  // A burst of fresh handshakes locked the IP out on the first run (see
  // README, В2) — the fresh-handshake variant runs only on request, and
  // never while another context holds a nonce it is about to reuse.
  let afterFresh: number | string = 'skipped';
  if (process.argv.includes('--fresh-handshakes')) {
    for (let i = 0; i < 20; i++) {
      await client.request('GET', '/ISAPI/System/deviceInfo', { context: new DigestContext() });
    }
    await sleep(2000);
    afterFresh = await maxSerial(new DigestContext());
  }
  for (let i = 0; i < 20; i++) await client.request('GET', '/ISAPI/System/deviceInfo', { context: ev });
  await sleep(2000);
  const afterReuse = await maxSerial(ev);
  const remoteAfter = await acsSearch({ major: 3, minor: 0, timeReverseOrder: true, maxResults: 30 }, ev);
  rec.save('behavior/acsEvent-major3-after', remoteAfter.res);
  log(`- max serialNo: before ${before}, after 20 GET with fresh digest ${afterFresh}, after 20 GET reusing nonce ${afterReuse}`);
  log(`- major=3 (operation) events: totalMatches before ${remoteBefore.total ?? '?'} (${remoteBefore.res.status} ${status(remoteBefore.res)}), after ${remoteAfter.total ?? '?'}`);
  const minors = new Map<string, number>();
  for (const e of remoteAfter.list) minors.set(`${e.major}/0x${(e.minor ?? 0).toString(16)}`, (minors.get(`${e.major}/0x${(e.minor ?? 0).toString(16)}`) ?? 0) + 1);
  log(`- latest major=3 codes: ${[...minors].map(([k, v]) => `${k}×${v}`).join(', ') || 'none'}`);

  // --- В4: AcsEvent
  log('\n## В4: AcsEvent search\n');
  const top = await maxSerial(ev);
  const begin = Math.max(1, top - 40);
  const bySerial = await acsSearch({ major: 0, minor: 0, beginSerialNo: begin, maxResults: 30 }, ev);
  rec.save('behavior/acsEvent-beginSerialNo', bySerial.res);
  const serials = bySerial.list.map((e) => e.serialNo);
  log(`- beginSerialNo=${begin}: ${bySerial.res.status} ${status(bySerial.res)}, total ${bySerial.total}, got ${serials.length}: first ${serials[0]}, last ${serials.at(-1)}, sorted ascending: ${serials.every((v, i, a) => i === 0 || (v ?? 0) > (a[i - 1] ?? 0))}`);
  const open = await acsSearch({ major: 0, minor: 0, beginSerialNo: begin, endSerialNo: MAX_SERIAL, maxResults: 30 }, ev);
  rec.save('behavior/acsEvent-beginSerialNo-endMax', open.res);
  const openSerials = open.list.map((e) => e.serialNo);
  log(`- beginSerialNo=${begin} endSerialNo=${MAX_SERIAL}: total ${open.total}, got ${openSerials.length}, ${open.statusStrg}: ${openSerials[0]}…${openSerials.at(-1)}, ascending: ${openSerials.every((v, i, a) => i === 0 || (v ?? 0) > (a[i - 1] ?? 0))}`);
  const past = await acsSearch({ major: 0, minor: 0, beginSerialNo: top + 1, endSerialNo: MAX_SERIAL, maxResults: 30 }, ev);
  log(`- beginSerialNo=top+1 (nothing new): HTTP ${past.res.status} ${status(past.res)} total ${past.total} ${past.statusStrg}`);
  const major5 = await acsSearch({ major: 5, minor: 0, beginSerialNo: begin, endSerialNo: MAX_SERIAL, maxResults: 30 }, ev);
  log(`- major:5 with serial range: total ${major5.total} (serials not contiguous with a filter: ${major5.list.map((e) => e.serialNo).join(',')})`);
  const range = await acsSearch({ major: 0, minor: 0, beginSerialNo: begin, endSerialNo: begin + 4, maxResults: 30 }, ev);
  log(`- beginSerialNo=${begin} endSerialNo=${begin + 4}: total ${range.total}, serials ${range.list.map((e) => e.serialNo).join(',')}`);
  const noFilter = await acsSearch({ maxResults: 1 }, ev);
  log(`- no major/minor at all: ${noFilter.res.status} ${status(noFilter.res)}, total ${noFilter.total}`);
  const all = await acsSearch({ major: 0, minor: 0, maxResults: 1 }, ev);
  log(`- major:0 minor:0: total ${all.total}`);
  for (const maxResults of [30, 50, 100, 1000]) {
    const page = await acsSearch({ major: 0, minor: 0, beginSerialNo: 1, endSerialNo: MAX_SERIAL, maxResults }, ev);
    log(`- maxResults=${maxResults}: numOfMatches ${page.numOfMatches}, responseStatusStrg ${page.statusStrg}, ${page.res.elapsedMs} ms, ${page.res.body.length} bytes`);
  }
  // Paging semantics: second page with the same searchID.
  const searchID = `recon-page-${Date.now()}`;
  const p1 = await client.request('POST', '/ISAPI/AccessControl/AcsEvent?format=json', {
    context: ev,
    contentType: 'application/json',
    body: json({ AcsEventCond: { searchID, searchResultPosition: 0, maxResults: 10, major: 0, minor: 0, beginSerialNo: 1, endSerialNo: MAX_SERIAL } }),
  });
  const p2 = await client.request('POST', '/ISAPI/AccessControl/AcsEvent?format=json', {
    context: ev,
    contentType: 'application/json',
    body: json({ AcsEventCond: { searchID, searchResultPosition: 10, maxResults: 10, major: 0, minor: 0, beginSerialNo: 1, endSerialNo: MAX_SERIAL } }),
  });
  const serialsOf = (r: ReconResponse) =>
    ((JSON.parse(r.text) as { AcsEvent?: { InfoList?: AcsEventItem[] } }).AcsEvent?.InfoList ?? []).map((e) => e.serialNo).join(',');
  log(`- paging (searchID kept, position 0 then 10): [${serialsOf(p1)}] then [${serialsOf(p2)}]`);
  rec.save('behavior/acsEvent-page1', p1);

  // Time formats in the condition.
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  for (const [label, startTime, endTime] of [
    ['offset +03:00', `${day}T00:00:00+03:00`, `${day}T23:59:59+03:00`],
    ['Z', `${day}T00:00:00Z`, `${day}T23:59:59Z`],
    ['no offset', `${day}T00:00:00`, `${day}T23:59:59`],
  ] as const) {
    const r = await acsSearch({ major: 0, minor: 0, startTime, endTime, maxResults: 1 }, ev);
    log(`- startTime/endTime ${label}: ${r.res.status} ${status(r.res)}, total ${r.total}`);
  }
  const reverse = await acsSearch({ major: 0, minor: 0, timeReverseOrder: true, maxResults: 10 }, ev);
  log(`- timeReverseOrder: serials in returned order ${reverse.list.map((e) => e.serialNo).join(',')}`);
  const times = new Set(reverse.list.map((e) => e.time?.replace(/^.*T[\d:]+/, '') ?? ''));
  log(`- time suffixes in events: ${[...times].join(', ')}`);

  // --- В13: HTTPS
  log('\n## В13: HTTPS certificate\n');
  await httpsCheck(log);


  log('\n## Refusals (401 after sending credentials)\n');
  for (const r of client.refusals) {
    log(`- \`${r.path}\` credentials sent: ${r.hadCredentials}; challenge: ${r.challenge ? 'present' : 'absent'}; body: \`${r.body.replace(/\s+/g, ' ').slice(0, 300)}\``);
  }
  if (client.refusals.length === 0) log('- none');
  rec.flush('behavior');
}

async function httpsCheck(log: (line: string) => void): Promise<void> {
  const host = client.target.host;
  const peer = await new Promise<{ raw?: Buffer; protocol?: string | null; cipher?: string; error?: string }>((done) => {
    const socket = connect({ host, port: 443, rejectUnauthorized: false, servername: undefined, timeout: 5000 }, () => {
      const cert = socket.getPeerCertificate(true);
      done({ raw: cert.raw, protocol: socket.getProtocol(), cipher: socket.getCipher()?.name });
      socket.end();
    });
    socket.on('error', (e) => done({ error: e.message }));
    socket.on('timeout', () => {
      socket.destroy();
      done({ error: 'timeout' });
    });
  });
  if (!peer.raw) {
    log(`- TLS on :443: ${peer.error ?? 'no certificate'}`);
    return;
  }
  const x509 = new X509Certificate(peer.raw);
  const key = x509.publicKey;
  const details = key.asymmetricKeyDetails;
  const sigAlg = (x509 as unknown as { signatureAlgorithm?: string }).signatureAlgorithm;
  log(`- protocol ${peer.protocol}, cipher ${peer.cipher}`);
  log(`- subject: \`${x509.subject.replace(/\n/g, ', ')}\``);
  log(`- issuer: \`${x509.issuer.replace(/\n/g, ', ')}\` (self-signed: ${x509.subject === x509.issuer})`);
  log(`- valid ${x509.validFrom} … ${x509.validTo}`);
  log(`- key ${key.asymmetricKeyType} ${details?.modulusLength ?? details?.namedCurve ?? ''}, signature ${sigAlg ?? '(not exposed by runtime)'}`);
  log(`- SAN: ${x509.subjectAltName ?? 'none'}; CA flag: ${x509.ca}`);
  const pem = x509.toString();

  const origin = `https://${host}`;
  const plain = await fetch(`${origin}/ISAPI/System/deviceInfo`, { signal: AbortSignal.timeout(10_000) })
    .then((r) => `HTTP ${r.status}`)
    .catch((e: Error) => `error: ${e.message}`);
  log(`- fetch with default verification: ${plain}`);
  const pinned = await fetch(`${origin}/ISAPI/System/deviceInfo`, {
    signal: AbortSignal.timeout(10_000),
    tls: { ca: [pem], checkServerIdentity: () => undefined },
  } as RequestInit)
    .then((r) => `HTTP ${r.status} (401 expected: no auth)`)
    .catch((e: Error) => `error: ${e.message}`);
  log(`- fetch with tls.ca = pinned PEM + checkServerIdentity skipped: ${pinned}`);
  const foreign = await foreignPem();
  const wrongPin = foreign
    ? await fetch(`${origin}/ISAPI/System/deviceInfo`, {
        signal: AbortSignal.timeout(10_000),
        tls: { ca: [foreign], checkServerIdentity: () => undefined },
      } as RequestInit)
        .then((r) => `HTTP ${r.status} — PINNING DOES NOT WORK`)
        .catch((e: Error) => `rejected (${e.message})`)
    : 'skipped: openssl not available';
  log(`- fetch pinned to a foreign certificate: ${wrongPin}`);
  const httpsClient = new ReconClient({ ...client.target, scheme: 'https', tls: { ca: [pem], checkServerIdentity: () => undefined } });
  const authed = await httpsClient.request('GET', '/ISAPI/System/deviceInfo').catch((e: Error) => e);
  log(`- digest over pinned HTTPS: ${authed instanceof Error ? `error: ${authed.message}` : `HTTP ${authed.status}`}`);
}

/**
 * Any self-signed certificate that is not the terminal's — to prove pinning
 * rejects. Generated on the fly with the system openssl (developer tool, like curl).
 */
async function foreignPem(): Promise<string | null> {
  const proc = Bun.spawn(
    ['openssl', 'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes',
      '-keyout', '-', '-subj', '/CN=recon-foreign', '-days', '1'],
    { stdout: 'pipe', stderr: 'pipe' },
  );
  const out = await new Response(proc.stdout).text();
  await proc.exited;
  return /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/.exec(out)?.[0] ?? null;
}

// ---------------------------------------------------------------- nonce lifetime

async function commandNonceLifetime(): Promise<void> {
  const rec = await recorder();
  const minutes = Number(option('minutes', '15'));
  rec.log(`# nonce-lifetime (up to ${minutes} min, one request every 15 s on the same nonce)`);
  client.maxNonceAgeMs = Number.POSITIVE_INFINITY;
  const ctx = new DigestContext();
  await client.request('GET', '/ISAPI/System/time', { context: ctx });
  const firstNonce = ctx.challenge?.nonce;
  const started = Date.now();
  while (Date.now() - started < minutes * 60_000) {
    await sleep(15_000);
    const r = await client.request('GET', '/ISAPI/System/time', { context: ctx });
    const age = Math.round((Date.now() - started) / 1000);
    if (r.challenges > 0) {
      const last = ctx.seen.at(-1);
      rec.log(`- nonce refused after ${age} s (nc=${ctx.nc}); new challenge stale=${last?.stale}; retry status ${r.status}`);
      rec.log(`- same nonce value re-issued: ${last?.nonce === firstNonce}`);
      rec.flush('nonce-lifetime');
      return;
    }
    process.stdout.write(`${age}s ok  `);
  }
  rec.log(`- nonce still accepted after ${minutes} min`);
  rec.flush('nonce-lifetime');
}

// ---------------------------------------------------------------- streams

type Part = { at: number; headers: string; size: number; text?: string };

/**
 * Deliberately naive multipart splitter (buffers everything): enough to *see*
 * the stream for a few minutes. The real incremental parser is step 88.
 */
class NaiveMultipart {
  private buffer = new Uint8Array(0);
  readonly parts: Part[] = [];
  readonly boundary: Uint8Array;

  constructor(boundary: string, private readonly started: number) {
    this.boundary = new TextEncoder().encode(`--${boundary}`);
  }

  push(chunk: Uint8Array): Part[] {
    const merged = new Uint8Array(this.buffer.length + chunk.length);
    merged.set(this.buffer);
    merged.set(chunk, this.buffer.length);
    this.buffer = merged;
    const found: Part[] = [];
    for (;;) {
      const first = indexOf(this.buffer, this.boundary, 0);
      if (first < 0) break;
      const second = indexOf(this.buffer, this.boundary, first + this.boundary.length);
      if (second < 0) break;
      const raw = this.buffer.slice(first + this.boundary.length, second);
      this.buffer = this.buffer.slice(second);
      const headerEnd = indexOf(raw, new TextEncoder().encode('\r\n\r\n'), 0);
      const headers = new TextDecoder().decode(raw.slice(0, headerEnd < 0 ? raw.length : headerEnd)).trim();
      const body = headerEnd < 0 ? new Uint8Array(0) : raw.slice(headerEnd + 4);
      const textual = /json|xml|text/i.test(headers);
      const part: Part = {
        at: Math.round((performance.now() - this.started) / 100) / 10,
        headers,
        size: body.length,
        ...(textual ? { text: new TextDecoder().decode(body) } : {}),
      };
      this.parts.push(part);
      found.push(part);
    }
    return found;
  }
}

function indexOf(haystack: Uint8Array, needle: Uint8Array, from: number): number {
  outer: for (let i = from; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

function describePart(part: Part): string {
  if (part.text === undefined) return `binary ${part.size} B`;
  const type =
    /"eventType"\s*:\s*"([^"]+)"/.exec(part.text)?.[1] ?? /<eventType>([^<]+)</.exec(part.text)?.[1] ?? '?';
  const major = /"majorEventType"\s*:\s*(\d+)/.exec(part.text)?.[1];
  const minor = /"subEventType"\s*:\s*(\d+)/.exec(part.text)?.[1];
  const serial = /"serialNo"\s*:\s*(\d+)/.exec(part.text)?.[1];
  return `${type}${major ? ` ${major}/0x${Number(minor).toString(16)}` : ''}${serial ? ` serialNo=${serial}` : ''} (${part.size} B)`;
}

async function openEventStream(mode: string, signal: AbortSignal, rec: Recorder): Promise<Response | null> {
  const ctx = new DigestContext();
  // subscribeEvent answers with the stream itself on the same connection
  // (ISAPI "persistent connection" mode), so both modes are opened as streams.
  const { res, challenges } =
    mode === 'subscribe'
      ? await client.openStream('POST', '/ISAPI/Event/notification/subscribeEvent', ctx, signal, {
          data: SUBSCRIBE_BODY,
          contentType: 'application/xml',
        })
      : await client.openStream('GET', '/ISAPI/Event/notification/alertStream', ctx, signal);
  rec.log(`- ${mode}: HTTP ${res.status}, 401 round trips ${challenges}, content-type \`${res.headers.get('content-type')}\``);
  if (!/multipart/i.test(res.headers.get('content-type') ?? '')) {
    const text = await res.text();
    rec.save(`stream/${mode}-response`, { text, contentType: res.headers.get('content-type') ?? '' });
    rec.log(`- not a stream: ${text.slice(0, 300).replace(/\s+/g, ' ')}`);
    return null;
  }
  return res;
}

// The first try (eventMode=list with one Event, no channelMode) got 400
// MessageParametersLack; subscribeEventCap lists channelMode/eventMode all|list.
const SUBSCRIBE_BODY = `<?xml version="1.0" encoding="UTF-8"?>
<SubscribeEvent version="2.0" xmlns="http://www.isapi.org/ver20/XMLSchema">
<heartbeat>${option('heartbeat', '10')}</heartbeat>
<channelMode>all</channelMode>
<eventMode>all</eventMode>
</SubscribeEvent>`;

async function consumeStream(
  res: Response,
  seconds: number,
  abort: AbortController,
  onPart: (part: Part) => void,
): Promise<{ parts: Part[]; ended: string }> {
  const boundary = /boundary=("?)([^";]+)\1/i.exec(res.headers.get('content-type') ?? '')?.[2] ?? 'boundary';
  const parser = new NaiveMultipart(boundary, performance.now());
  const timer = setTimeout(() => abort.abort(), seconds * 1000);
  let ended = 'timer';
  try {
    const reader = res.body!.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) {
        ended = 'server closed the stream';
        break;
      }
      for (const part of parser.push(value)) onPart(part);
    }
  } catch (e) {
    if (!abort.signal.aborted) ended = `error: ${(e as Error).message}`;
  } finally {
    clearTimeout(timer);
  }
  return { parts: parser.parts, ended };
}

async function commandStream(): Promise<void> {
  const rec = await recorder();
  const seconds = Number(option('seconds', '120'));
  const mode = option('mode', 'alert');
  rec.log(`# stream (${mode}, ${seconds} s)`);
  const startedAt = new Date();
  if (process.argv.includes('--save-cap-pic')) {
    // В17, step 85's guess: saveCapPic gives no pictureURL. Pass pictures come
    // only in the stream with uploadVerificationPic (stream-pictures.log.md).
    const cfg = await client.request('GET', '/ISAPI/AccessControl/AcsCfg?format=json');
    const body = JSON.parse(cfg.text) as { AcsCfg: Record<string, unknown> };
    const put = await client.request('PUT', '/ISAPI/AccessControl/AcsCfg?format=json', {
      body: json({ AcsCfg: { ...body.AcsCfg, saveCapPic: true } }),
      contentType: 'application/json',
    });
    rec.save('stream/acsCfg-saveCapPic-put', put);
    rec.log(`- AcsCfg saveCapPic=true (full object PUT) → ${kind(put)} ${status(put)}`);
  }
  const abort = new AbortController();
  const res = await openEventStream(mode, abort.signal, rec);
  if (!res) {
    rec.flush(`stream-${mode}`);
    return;
  }
  // DeployInfo while the stream is open: how many subscription slots it takes.
  const deploy = await client.request('GET', '/ISAPI/AccessControl/DeployInfo');
  rec.save('stream/deployInfo-while-streaming', deploy);
  console.log('>>> stream is open: walk past the terminal, show a face/card, press the exit button, open the door');
  const doorAt = Number(option('open-door-at', '0'));
  const doorTimer =
    doorAt > 0
      ? setTimeout(() => {
          void client
            .request('PUT', '/ISAPI/AccessControl/RemoteControl/door/1', {
              contentType: 'application/xml',
              body: '<?xml version="1.0" encoding="UTF-8"?><RemoteControlDoor version="2.0" xmlns="http://www.isapi.org/ver20/XMLSchema"><cmd>open</cmd></RemoteControlDoor>',
            })
            .then((r) => {
              rec.save('stream/remoteControl-open', r);
              rec.log(`- +${doorAt}s remote door open → ${kind(r)} ${status(r)}`);
              console.log(`  >>> remote door open: HTTP ${r.status}`);
            });
        }, doorAt * 1000)
      : undefined;
  const { parts, ended } = await consumeStream(res, seconds, abort, (part) => {
    console.log(`  +${part.at}s ${describePart(part)}`);
  });
  rec.log(`- ended: ${ended}`);
  rec.log(`- boundary: \`${res.headers.get('content-type')}\``);
  rec.log('');
  rec.log('| t, s | part headers | content |');
  rec.log('|---|---|---|');
  let index = 0;
  const heartbeatTimes: number[] = [];
  for (const part of parts) {
    // Heartbeats: the first two go to the table and samples, the rest are counted.
    const heartbeat = /heartbeat/i.test(part.text ?? '');
    if (heartbeat) heartbeatTimes.push(part.at);
    if (heartbeat && heartbeatTimes.length > 2) continue;
    rec.log(`| ${part.at} | ${part.headers.replace(/\r?\n/g, '; ')} | ${describePart(part)} |`);
    if (part.text !== undefined) {
      index += 1;
      rec.save(`stream/${mode}-part-${String(index).padStart(3, '0')}`, {
        text: part.text,
        contentType: /xml/i.test(part.headers) ? 'application/xml' : 'application/json',
      });
    }
  }
  const gaps = heartbeatTimes.slice(1).map((t, i) => Math.round((t - heartbeatTimes[i]!) * 10) / 10);
  rec.log('');
  rec.log(`- heartbeats: ${heartbeatTimes.length}, intervals min ${Math.min(...gaps)} s / max ${Math.max(...gaps)} s`);
  clearTimeout(doorTimer);
  await journalAfterStream(rec, startedAt);
  rec.flush(`stream-${mode}`);
}

/**
 * What the journal recorded during the stream: compares serials with the
 * stream (does the stream carry serialNo? is the journal behind?) and checks
 * pictureURL of the passes (В17). Pictures: size only.
 */
async function journalAfterStream(rec: Recorder, since: Date): Promise<void> {
  rec.log('\n## Journal for the same period\n');
  const ctx = new DigestContext();
  const fmt = (d: Date) => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 19) + '+03:00';
  const { res, list } = await acsSearch(
    { major: 0, minor: 0, startTime: fmt(new Date(since.getTime() - 5000)), endTime: fmt(new Date(Date.now() + 60_000)), maxResults: 30 },
    ctx,
  );
  rec.save('stream/journal-same-period', res);
  for (const e of list as Array<AcsEventItem & { pictureURL?: string; currentVerifyMode?: string; cardNo?: string }>) {
    rec.log(`- serial ${e.serialNo} ${e.major}/0x${(e.minor ?? 0).toString(16)} ${e.time}${e.currentVerifyMode ? ` ${e.currentVerifyMode}` : ''}${e.cardNo ? ' card' : ''}${e.pictureURL ? ' pictureURL' : ''}`);
  }
  const withPicture = (list as Array<{ pictureURL?: string }>).find((e) => e.pictureURL);
  if (withPicture?.pictureURL) {
    const url = new URL(withPicture.pictureURL);
    rec.log(`- pictureURL shape: \`${url.protocol}//<device>${url.pathname.replace(/[0-9a-f]{16,}/gi, '<hex>')}${url.search ? '?…' : ''}\``);
    const pic = await client.request('GET', url.pathname + url.search, { context: ctx });
    rec.log(`- GET pictureURL: ${pic.status}, ${pic.headers.get('content-type')}, ${pic.body.length} bytes (not stored)`);
  }
  const withPic = await acsSearch({ major: 0, minor: 0, picEnable: true, timeReverseOrder: true, maxResults: 5 }, ctx);
  rec.save('stream/journal-picEnable', withPic.res);
}

async function commandLongStream(): Promise<void> {
  const rec = await recorder();
  const minutes = Number(option('minutes', '35'));
  const mode = option('mode', 'subscribe');
  rec.log(`# long-stream (${mode} kept open for ${minutes} min, В6)`);
  const abort = new AbortController();
  const started = Date.now();
  const res = await openEventStream(mode, abort.signal, rec);
  if (!res) return;
  let last = performance.now();
  let maxGap = 0;
  let count = 0;
  const { ended } = await consumeStream(res, minutes * 60, abort, (part) => {
    const now = performance.now();
    maxGap = Math.max(maxGap, now - last);
    last = now;
    count += 1;
    if (count <= 5 || count % 20 === 0) console.log(`  +${part.at}s ${describePart(part)}`);
  });
  rec.log(`- ended: ${ended} after ${Math.round((Date.now() - started) / 1000)} s`);
  rec.log(`- parts received: ${count}, max gap between parts ${Math.round(maxGap / 1000)} s`);
  rec.flush('long-stream');
}

// ---------------------------------------------------------------- rate limit

/**
 * The terminal's rate limiter answers 401 (not 429) when requests come too
 * fast — by status alone indistinguishable from a wrong password. Measures the
 * threshold (sequential requests per second, reused nonce) and the recovery
 * time. Run on explicit request of the terminal owner: it provokes the limiter.
 */
async function commandRateLimit(): Promise<void> {
  const rec = await recorder();
  const rates = option('rates', '2,5,10,20,50').split(',').map(Number);
  const count = Number(option('count', '40'));
  rec.log(`# rate-limit (${count} sequential requests per rate, nonce reused)`);
  // This experiment expects a refusal; it stops by itself after the first one.
  client.stopOnRefusal = false;
  for (const rps of rates) {
    const ctx = new DigestContext();
    const started = performance.now();
    let refusedAt = -1;
    for (let i = 0; i < count; i++) {
      const wait = started + (i * 1000) / rps - performance.now();
      if (wait > 0) await sleep(wait);
      const r = await client.request('GET', '/ISAPI/System/time', { context: ctx });
      if (r.status === 401) {
        refusedAt = i + 1;
        rec.log(`- ${rps} req/s: refused at request ${refusedAt} (${Math.round(performance.now() - started)} ms); body: \`${r.text.replace(/\s+/g, ' ').slice(0, 200)}\``);
        break;
      }
    }
    if (refusedAt < 0) {
      rec.log(`- ${rps} req/s: ${count} requests OK in ${Math.round(performance.now() - started)} ms`);
      continue;
    }
    // Recovery: one request every 5 s (the probes themselves may prolong it).
    const blocked = Date.now();
    for (;;) {
      await sleep(5000);
      const r = await client.request('GET', '/ISAPI/System/time', { context: new DigestContext() });
      if (r.status === 200) {
        rec.log(`  - recovered after ${Math.round((Date.now() - blocked) / 1000)} s`);
        break;
      }
      if (Date.now() - blocked > 20 * 60_000) {
        rec.log('  - not recovered within 20 min');
        break;
      }
    }
    break;
  }
  rec.flush('rate-limit');
}

/**
 * Hypothesis after rate-limit: not the rate but the number of uses of one
 * nonce is limited. Slow pace, one nonce, log what every refusal carries.
 */
async function commandNonceUses(): Promise<void> {
  const rec = await recorder();
  const count = Number(option('count', '15'));
  const pace = Number(option('pace-ms', '1500'));
  rec.log(`# nonce-uses (${count} requests, one every ${pace} ms, pre-emptive auth)`);
  client.maxNonceAgeMs = Number.POSITIVE_INFINITY;
  client.stopOnRefusal = false;
  const ctx = new DigestContext();
  for (let i = 1; i <= count; i++) {
    const before = ctx.challenge?.nonce;
    const seenBefore = ctx.seen.length;
    const r = await client.request('GET', '/ISAPI/System/time', { context: ctx });
    const fresh = ctx.seen.slice(seenBefore);
    rec.log(
      `- request ${i}: HTTP ${r.status}, nc=${ctx.nc}, new challenges ${fresh.length}` +
        (fresh.length ? ` (stale=${fresh.map((c) => c.stale).join('/')}, same nonce as before: ${fresh.map((c) => c.nonce === before).join('/')})` : ''),
    );
    if (r.status === 401) {
      const clean = await client.request('GET', '/ISAPI/System/time', { context: new DigestContext() });
      rec.log(`  - immediately, brand-new context: HTTP ${clean.status}`);
      if (clean.status === 401) break;
    }
    await sleep(pace);
  }
  rec.flush('nonce-uses');
}

// ---------------------------------------------------------------- main

function faceFiles(): FaceFiles | undefined {
  const face = option('face', '');
  if (!face) return undefined;
  const smallFace = option('face-small', '') || undefined;
  const notFace = option('not-face', '') || undefined;
  return { face, smallFace, notFace };
}

const commands: Record<string, () => Promise<void>> = {
  read: commandRead,
  behavior: commandBehavior,
  'nonce-lifetime': commandNonceLifetime,
  stream: commandStream,
  'long-stream': commandLongStream,
  'rate-limit': commandRateLimit,
  'nonce-uses': commandNonceUses,
  write: async () => commandWrite(await recorder(), faceFiles()),
  wipe: async () => commandWipe(await recorder(), faceFiles()),
  settings: async () => commandSettings(await recorder()),
  'capture-face': async () => commandCapture(await recorder(), 'face', option('out-image', '') || undefined),
  'capture-card': async () => commandCapture(await recorder(), 'card', undefined),
  network: async () => commandNetwork(await recorder(), option('new-ip', '')),
};

const name = process.argv[2] ?? '';
const command = commands[name];
if (!command) {
  console.error(`usage: isapi-recon.ts <${Object.keys(commands).join('|')}> [options]`);
  process.exit(1);
}
try {
  await command();
} catch (error) {
  if (!(error instanceof AuthRefusedError)) throw error;
  console.error(`\nSTOPPED: ${error.message}`);
  // userCheck body: lock status / retry time, no secrets.
  console.error(error.refusal.body.replace(/\s+/g, ' ').slice(0, 400));
  process.exit(2);
}
