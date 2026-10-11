import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifyLicense } from '../license.format';
import { generateLicenseId } from './license-id';
import { startVendorServer } from './vendor-server';

const HWID = '10000000abcd1234|dc:a6:32:11:22:33|035344534c33324780a1b2c3d400e1f2';
const TOKEN = 'line7-token-0123456789';

/** Сервер выпуска ключей (аудит 2026-10): без токена участка ключ не выдаётся. */
describe('vendor-server', () => {
  const vendor = generateKeyPairSync('ed25519');
  let dir: string;
  let registryPath: string;
  let server: ReturnType<typeof startVendorServer>;
  let issueUrl: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'vendor-server-'));
    registryPath = join(dir, 'registry.jsonl');
    server = startVendorServer({ port: 0, hostname: '127.0.0.1', privateKey: vendor.privateKey, token: TOKEN, registryPath });
    issueUrl = `http://127.0.0.1:${server.port}/issue`;
  });

  afterAll(async () => {
    await server?.stop(true);
    await rm(dir, { recursive: true, force: true });
  });

  const issue = (authorization?: string) =>
    fetch(issueUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) },
      body: JSON.stringify({ hwid: HWID, customer: 'ООО Ромашка', note: 'счёт 142' }),
    });

  it('без токена и с чужим токеном — 401, реестр не пополняется', async () => {
    expect((await issue()).status).toBe(401);
    expect((await issue('Bearer someone-else')).status).toBe(401);
    expect((await issue(TOKEN)).status).toBe(401);
    expect(await readFile(registryPath, 'utf8').catch(() => '')).toBe('');
  });

  it('с токеном — ключ на это оборудование, подписанный вендором, и строка в реестре', async () => {
    const res = await issue(`Bearer ${TOKEN}`);
    expect(res.status).toBe(200);
    const { key, id } = (await res.json()) as { key: string; id: string };

    const payload = verifyLicense(key, vendor.publicKey);
    expect(payload.id).toBe(id);
    expect(payload.hwid).toEqual({ cpuSerial: '10000000abcd1234', mac: 'dc:a6:32:11:22:33', sdCid: '035344534c33324780a1b2c3d400e1f2' });

    const [line] = (await readFile(registryPath, 'utf8')).trim().split('\n');
    expect(JSON.parse(line!)).toMatchObject({ id, hwid: HWID, customer: 'ООО Ромашка', note: 'счёт 142', replacesId: null });
  });
});

describe('generateLicenseId', () => {
  it('LIC-год-8 шестнадцатеричных знаков, без повторов на тысячах выпусков', () => {
    const ids = Array.from({ length: 5000 }, () => generateLicenseId(new Date('2026-10-11T00:00:00Z')));
    for (const id of ids.slice(0, 10)) expect(id).toMatch(/^LIC-2026-[0-9A-F]{8}$/);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
