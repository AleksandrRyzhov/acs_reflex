/**
 * Phone book reconnaissance (step 210, С9): the terminal's PhoneNumberRecords —
 * edit, unusual room numbers, duplicates, 4 and 5 phones, POST time with
 * thousands of records, search paging and the RoomNoList filter.
 *
 *   phonebook-probe [--bulk 2000]
 *
 * Touches only its own records: ids present before the run are kept, every
 * other record is deleted in `finally`, then the count is read back.
 */
import { client, json, kind, option, recorder, status } from './recon-common';
import { DigestContext, type ReconResponse } from './recon-http';

const BASE = '/ISAPI/VideoIntercom/PhoneNumberRecords';

type PhoneRecord = { id?: number | string; roomNo?: string; phoneNumbers?: Array<{ phoneNumber?: string }> };
type Page = { res: ReconResponse; records: PhoneRecord[]; total: number; numOfMatches: number; statusStrg: string };

const context = new DigestContext();

async function search(position: number, maxResults: number, roomNoList?: string[]): Promise<Page> {
  const res = await client.request('POST', `${BASE}/phoneSearch?format=json`, {
    context,
    contentType: 'application/json',
    body: json({
      PhoneSearchDescription: {
        searchID: `recon${Date.now()}`,
        maxResults,
        searchResultPosition: position,
        ...(roomNoList ? { RoomNoList: roomNoList } : {}),
      },
    }),
  });
  const r = (JSON.parse(res.text) as {
    PhoneSearchResult?: { PhoneNumberRecords?: PhoneRecord[]; totalMatches?: number; numOfMatches?: number; responseStatusStrg?: string };
  }).PhoneSearchResult;
  return { res, records: r?.PhoneNumberRecords ?? [], total: r?.totalMatches ?? 0, numOfMatches: r?.numOfMatches ?? 0, statusStrg: r?.responseStatusStrg ?? '-' };
}

async function all(): Promise<{ records: PhoneRecord[]; pages: number; ms: number }> {
  const records: PhoneRecord[] = [];
  const started = performance.now();
  let pages = 0;
  for (;;) {
    const page = await search(records.length, 30);
    pages += 1;
    records.push(...page.records);
    if (page.records.length === 0 || page.statusStrg !== 'MORE') break;
  }
  return { records, pages, ms: Math.round(performance.now() - started) };
}

const add = (roomNo: string, phones: string[]) =>
  client.request('POST', `${BASE}?format=json`, {
    context,
    contentType: 'application/json',
    body: json({ PhoneNumberRecord: { roomNo, PhoneNumbers: phones.map((phoneNumber) => ({ phoneNumber })) } }),
  });

const describe = (r: PhoneRecord | undefined) =>
  r ? `id ${r.id}, roomNo \`${r.roomNo}\`, phones ${(r.phoneNumbers ?? []).map((p) => p.phoneNumber).join(', ')}` : 'not found';

const percentile = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((s.length * p) / 100))] ?? 0;
};

export async function commandPhonebookProbe(): Promise<void> {
  const rec = await recorder();
  const bulk = Number(option('bulk', '2000'));
  rec.log(`# phonebook-probe (С9; bulk ${bulk})`);
  rec.log('');
  const before = await all();
  const keep = new Set(before.records.map((r) => String(r.id)));
  rec.log(`- before: ${before.records.length} records (${before.pages} pages, ${before.ms} ms)`);
  // By value, not by text: `05` may come back as `5`.
  const find = async (roomNo: string) =>
    (await all()).records.filter((r) => Number(r.roomNo) === Number(roomNo) && !keep.has(String(r.id)));
  const step = async (label: string, res: ReconResponse, roomNo: string) => {
    const found = await find(roomNo);
    rec.log(`- ${label}: ${kind(res)} ${status(res)}, ${res.elapsedMs} ms → ${found.length ? found.map(describe).join('; ') : 'no record'}`);
    return found;
  };
  try {
    const [first] = await step('POST roomNo `9001` → 9001', await add('9001', ['9001']), '9001');
    rec.save('intercom/phonebook/add-9001', await search(0, 30, ['9001']).then((p) => p.res));
    if (first?.id !== undefined) {
      const get = await client.request('GET', `${BASE}/${first.id}?format=json`, { context });
      rec.save('intercom/phonebook/get-9001', get);
      rec.log(`- GET \`${BASE}/<id>\`: ${kind(get)} ${status(get)}`);
      const put = await client.request('PUT', `${BASE}/${first.id}?format=json`, {
        context,
        contentType: 'application/json',
        body: json({ PhoneNumberRecord: { roomNo: '9001', PhoneNumbers: [{ phoneNumber: '9001' }, { phoneNumber: '9002' }] } }),
      });
      rec.save('intercom/phonebook/put-9001', put);
      await step('PUT the record: phones 9001, 9002', put, '9001');
    }
    await step('POST roomNo `9001` again → 9003 (repeat)', await add('9001', ['9003']), '9001');
    await step('POST roomNo `05` → 05', await add('05', ['05']), '05');
    await step('POST roomNo `5` → 5 (after `05`)', await add('5', ['5']), '5');
    await step('POST roomNo `0` → 0', await add('0', ['0']), '0');
    await step('POST roomNo `9004` → 4 phones', await add('9004', ['90041', '90042', '90043', '90044']), '9004');
    const fivePhones = await add('9005', ['90051', '90052', '90053', '90054', '90055']);
    rec.save('intercom/phonebook/add-5-phones', fivePhones);
    await step('POST roomNo `9005` → 5 phones', fivePhones, '9005');
    const long = await add('90061', ['9006']);
    rec.save('intercom/phonebook/add-roomNo-5-chars', long);
    rec.log(`- POST roomNo \`90061\` (5 chars): ${kind(long)} ${status(long)}`);
    const filtered = await search(0, 30, ['9001']);
    rec.log(`- search RoomNoList [\`9001\`]: ${kind(filtered.res)}, numOfMatches ${filtered.numOfMatches}, totalMatches ${filtered.total}`);
    const wide = await search(0, 100);
    rec.log(`- search maxResults 100: ${kind(wide.res)} ${status(wide.res)}, numOfMatches ${wide.numOfMatches}, ${wide.statusStrg}`);

    if (bulk > 0) {
      const times: number[] = [];
      for (let i = 0; i < bulk; i++) {
        const res = await add(String(5000 + i), [String(5000 + i)]);
        times.push(res.elapsedMs);
        if (res.status !== 200) {
          rec.log(`- bulk POST #${i + 1}: ${kind(res)} ${status(res)} — stopped`);
          break;
        }
        if ((i + 1) % 250 === 0) console.log(`  bulk ${i + 1}/${bulk}, last ${res.elapsedMs} ms`);
      }
      rec.log(`- bulk POST ${times.length}: median ${percentile(times, 50)} ms, p95 ${percentile(times, 95)} ms, max ${Math.max(...times)} ms; first 10 avg ${Math.round(times.slice(0, 10).reduce((a, b) => a + b, 0) / Math.min(10, times.length))} ms, last 10 avg ${Math.round(times.slice(-10).reduce((a, b) => a + b, 0) / Math.min(10, times.length))} ms`);
      const at: number[] = [];
      for (let k = 0; k < 5; k++) at.push((await add(String(9990 + k), [String(9990 + k)])).elapsedMs);
      rec.log(`- POST with ~${before.records.length + times.length + 8} records: ${at.join(', ')} ms`);
      const pageOne = await search(0, 30);
      rec.log(`- search page 1 at full book: totalMatches ${pageOne.total}, ${pageOne.res.elapsedMs} ms`);
      const deep = await search(Math.max(0, pageOne.total - 30), 30);
      rec.log(`- search last page (position ${Math.max(0, pageOne.total - 30)}): ${deep.res.elapsedMs} ms, ${deep.records.length} records`);
      const one = await search(0, 30, ['5999']);
      rec.log(`- search RoomNoList [\`5999\`] at full book: numOfMatches ${one.numOfMatches}, ${one.res.elapsedMs} ms`);
    }
  } finally {
    const now = await all();
    rec.log(`- read all before cleanup: ${now.records.length} records, ${now.pages} pages of 30, ${now.ms} ms`);
    const own = now.records.filter((r) => r.id !== undefined && !keep.has(String(r.id)));
    const times: number[] = [];
    let failed = 0;
    for (const r of own) {
      const del = await client.request('DELETE', `${BASE}/${r.id}?format=json`, { context });
      times.push(del.elapsedMs);
      if (del.status !== 200) failed += 1;
      if (times.length % 250 === 0) console.log(`  deleted ${times.length}/${own.length}`);
    }
    rec.log(`- DELETE own ${own.length}: failed ${failed}; median ${percentile(times, 50)} ms, max ${times.length ? Math.max(...times) : 0} ms`);
    const after = await all();
    rec.log(`- check: ${after.records.length} records (before the run: ${before.records.length}); ids as before: ${after.records.every((r) => keep.has(String(r.id)))}`);
  }
  rec.flush('intercom/phonebook-probe');
}
