/**
 * Discovery, activation and overwrite reconnaissance (step 220, [GATE], ADR-0044).
 *
 *   sadp-search [--types inquiry,inquiry_v32] [--window 5000] [--join] [--unicast <ip>] [--compare]
 *   identify --host <ip> [--label name] [--journal]
 *   sadp-update --ip … --mask … --gateway … --variant plain|aes<128|256>-<b64|b64hex>[-prefix]
 *               [--mac <MAC> | --at <ip>] [--password env|file|wrong] [--secret-file path] [--reboot]
 *   sadp-activate [--mac <MAC> | --at <ip>] --variant … [--secret-file path] [--weak digits|short|lower]
 *   sadp-exchange [--mac <MAC> | --at <ip>]       key requests only, nothing changes
 *   isapi-activate --host <ip> [--secret-file path | --password env] [--weak …]
 *   factory-reset --yes-reset
 *   overwrite-probe          В32, someone at the terminal; only `recon…` persons, removed in `finally`
 *
 * One-time passwords (`Recon-<6 chars>`) live in `--secret-file` OUTSIDE the
 * repository and are never printed. SADP bodies are saved masked: serial and
 * MAC by shape, `Password` → REDACTED, `Code` / `EncryptString` → length only.
 * Faces captured for В32 stay in memory and are never written.
 */
import { createCipheriv, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import dgram from 'node:dgram';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { networkInterfaces } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { client, json, kind, option, type Recorder, recorderIn, sleep, status } from './recon-common';
import { DigestContext, ReconClient, type ReconResponse } from './recon-http';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../..');
const MODEL_DIR = 'F-KD-3323PMC-V4.48.40';
const SADP_GROUP = '239.255.255.250';
const SADP_PORT = 37020;
const ISAPI_NS = 'xmlns="http://www.isapi.org/ver20/XMLSchema"';

const flag = (name: string) => process.argv.includes(`--${name}`);

/** Random seed: pseudonyms are consistent within one run and cannot be brute-forced back. */
const discoveryRecorder = () => recorderIn(MODEL_DIR, randomBytes(16).toString('hex'));

// ---------------------------------------------------------------- SADP transport

type Iface = { name: string; address: string; netmask: string; broadcast: string };

function ipv4Interfaces(): Iface[] {
  const out: Iface[] = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      const ip = a.address.split('.').map(Number);
      const mask = a.netmask.split('.').map(Number);
      const broadcast = ip.map((o, i) => (o | (~mask[i]! & 255)) & 255).join('.');
      out.push({ name, address: a.address, netmask: a.netmask, broadcast });
    }
  }
  return out;
}

type SadpReply = { socket: string; from: string; at: number; text: string; fields: Map<string, string> };

function fieldsOf(text: string): Map<string, string> {
  const fields = new Map<string, string>();
  for (const m of text.matchAll(/<([A-Za-z][\w.-]*)(?:\s[^>]*)?>([^<]*)<\/\1>/g)) {
    if (!fields.has(m[1]!)) fields.set(m[1]!, m[2]!);
  }
  return fields;
}

/** Secrets of the exchange are not findings — their length is. */
function maskSadp(text: string): string {
  return text.replace(/<(Code|EncryptString|Password|Salt)((?:\s[^>]*)?)>([^<]*)<\/\1>/g, (_w, tag: string, attrs: string, inner: string) =>
    tag === 'Password' ? `<${tag}${attrs}>${inner ? 'REDACTED' : ''}</${tag}>` : `<${tag}${attrs}>&lt;${inner.length} chars&gt;</${tag}>`,
  );
}

class SadpChannel {
  readonly replies: SadpReply[] = [];
  ownEchoes = 0;
  private readonly sockets: Array<{ label: string; socket: dgram.Socket; iface?: Iface }> = [];
  private started = performance.now();
  private waiters: Array<() => void> = [];

  static async open(join: boolean): Promise<SadpChannel> {
    const channel = new SadpChannel();
    const ifaces = ipv4Interfaces();
    const listener = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    await new Promise<void>((done, fail) => {
      listener.once('error', fail);
      listener.bind(SADP_PORT, () => done());
    });
    if (join) {
      for (const i of ifaces) {
        try {
          listener.addMembership(SADP_GROUP, i.address);
        } catch (e) {
          console.warn(`join ${SADP_GROUP} on ${i.address}: ${(e as Error).message}`);
        }
      }
    }
    channel.attach(`listener 0.0.0.0:${SADP_PORT}${join ? ' (joined)' : ''}`, listener);
    for (const i of ifaces) {
      const socket = dgram.createSocket({ type: 'udp4' });
      await new Promise<void>((done) => socket.bind(0, i.address, () => done()));
      socket.setBroadcast(true);
      socket.setMulticastInterface(i.address);
      socket.setMulticastTTL(1);
      channel.attach(`sender ${i.address}:${socket.address().port}`, socket, i);
    }
    return channel;
  }

  private attach(label: string, socket: dgram.Socket, iface?: Iface): void {
    this.sockets.push({ label, socket, iface });
    socket.on('message', (msg, info) => {
      const text = msg.toString('utf8');
      if (!text.includes('<ProbeMatch')) {
        if (text.includes('<Probe')) this.ownEchoes += 1;
        return;
      }
      this.replies.push({
        socket: label,
        from: `${info.address}:${info.port}`,
        at: Math.round(performance.now() - this.started),
        text,
        fields: fieldsOf(text),
      });
      for (const w of this.waiters.splice(0)) w();
    });
    socket.on('error', (e) => console.warn(`${label}: ${e.message}`));
  }

  get senders(): string[] {
    return this.sockets.filter((s) => s.iface).map((s) => s.label);
  }

  /** Multicast, the general broadcast and every subnet broadcast — from each interface. */
  send(xml: string, unicast?: string): void {
    this.started = performance.now();
    const data = Buffer.from(xml, 'utf8');
    for (const s of this.sockets) {
      if (!s.iface) continue;
      const targets = unicast ? [unicast] : [SADP_GROUP, '255.255.255.255', s.iface.broadcast];
      for (const t of targets) s.socket.send(data, SADP_PORT, t);
    }
  }

  async collect(ms: number): Promise<void> {
    await sleep(ms);
  }

  /** First ProbeMatch with this Uuid, or null after `ms`. */
  async waitFor(uuid: string, ms: number): Promise<SadpReply | null> {
    const deadline = Date.now() + ms;
    for (;;) {
      const hit = this.replies.find((r) => r.fields.get('Uuid')?.toUpperCase() === uuid.toUpperCase());
      if (hit) return hit;
      const left = deadline - Date.now();
      if (left <= 0) return null;
      await Promise.race([sleep(left), new Promise<void>((done) => this.waiters.push(done))]);
    }
  }

  close(): void {
    for (const s of this.sockets) s.socket.close();
  }
}

const uuid = () => randomUUID().toUpperCase();
const probe = (id: string, inner: string) =>
  `<?xml version="1.0" encoding="utf-8"?><Probe><Uuid>${id}</Uuid>${inner}</Probe>`;

const BRIEF = [
  'DeviceType', 'DeviceDescription', 'DeviceSN', 'MAC', 'IPv4Address', 'IPv4SubnetMask', 'IPv4Gateway', 'DHCP',
  'HttpPort', 'CommandPort', 'SDKOverTLSPort', 'SoftwareVersion', 'Activated', 'PasswordResetAbility', 'SupportMailBox',
  'Result', 'DeviceLock', 'RetryLoginTime', 'SurplusLockTime',
];

function brief(rec: Recorder, r: SadpReply): string {
  const parts: string[] = [];
  for (const k of BRIEF) {
    const v = r.fields.get(k);
    if (v === undefined) continue;
    const shown = k === 'DeviceSN' ? rec.sanitizer.pseudonym('devicesn', v) : k === 'MAC' ? rec.sanitizer.pseudonym('mac', v) : v;
    parts.push(`${k}=${shown}`);
  }
  return parts.join(', ');
}

/**
 * `--mac` as given, or (no `--mac`) the MAC of the terminal answering from
 * `--at` (default DEVICE_RECON_HOST) — so the real MAC never has to be typed.
 */
async function targetMac(channel: SadpChannel): Promise<string> {
  const given = option('mac', '');
  if (given) return given;
  const at = option('at', process.env.DEVICE_RECON_HOST ?? '');
  const id = uuid();
  channel.send(probe(id, '<Types>inquiry</Types>'));
  await channel.collect(3000);
  const hit = channel.replies.find((r) => r.fields.get('IPv4Address') === at);
  if (!hit?.fields.get('MAC')) throw new Error(`no SADP reply from ${at}: pass --at <ip> or --mac`);
  return hit.fields.get('MAC')!;
}

/** Finds the terminal by MAC with one `inquiry` (case and separators ignored). */
async function inquireByMac(channel: SadpChannel, mac: string): Promise<SadpReply | null> {
  const norm = (m: string) => m.replace(/[^0-9a-f]/gi, '').toLowerCase();
  const id = uuid();
  channel.send(probe(id, '<Types>inquiry</Types>'));
  await channel.collect(3000);
  return channel.replies.filter((r) => norm(r.fields.get('MAC') ?? '') === norm(mac)).at(-1) ?? null;
}

// ---------------------------------------------------------------- crypto (ISAPI §3.2)

type RsaPair = { n: bigint; d: bigint; bytes: number; modulusHex: string; pkcs1: Buffer };

function rsaPair(bits = 1024): RsaPair {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: bits, publicExponent: 0x10001 });
  const jwk = privateKey.export({ format: 'jwk' }) as { n: string; d: string };
  let modulus = Buffer.from(jwk.n, 'base64url');
  if (modulus.length > bits / 8 && modulus[0] === 0) modulus = modulus.subarray(1);
  const big = (b: Buffer) => BigInt(`0x${b.toString('hex')}`);
  return {
    n: big(modulus),
    d: big(Buffer.from(jwk.d, 'base64url')),
    bytes: bits / 8,
    modulusHex: modulus.toString('hex'),
    pkcs1: publicKey.export({ format: 'der', type: 'pkcs1' }) as Buffer,
  };
}

/** ISAPI §3.2: Base64 of the hex string of the modulus — «bytesToHexstring, кодирует Base64». */
const isapiCodeOf = (pair: RsaPair) => Buffer.from(pair.modulusHex, 'ascii').toString('base64');
/** SADP `exchangecode`: Base64 of the PKCS#1 DER public key — the only form answered (step 220). */
const sadpCodeOf = (pair: RsaPair) => pair.pkcs1.toString('base64');

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  let b = base % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod;
    b = (b * b) % mod;
    e >>= 1n;
  }
  return result;
}

type Decrypted = { data: Buffer; shape: string };

/**
 * Raw RSA + manual PKCS#1 v1.5 unpadding: Bun/Node may refuse
 * RSA_PKCS1_PADDING in privateDecrypt.
 */
function rsaDecrypt(pair: RsaPair, cipher: Buffer): Decrypted {
  const m = Buffer.from(modPow(BigInt(`0x${cipher.toString('hex')}`), pair.d, pair.n).toString(16).padStart(pair.bytes * 2, '0'), 'hex');
  if (m[0] === 0 && (m[1] === 2 || m[1] === 1)) {
    const data = m.subarray(m.indexOf(0, 2) + 1);
    return { data, shape: `PKCS#1 type ${m[1]}, ${data.length} bytes${/^[0-9a-f]+$/i.test(data.toString('latin1')) ? ' of hex' : ' raw'}` };
  }
  return { data: m, shape: `no padding, ${m.length} bytes` };
}

/** ISAPI answer: Base64 → hex string → cipher; the plain text is 32 hex chars (the random string). */
function isapiDecrypt(pair: RsaPair, answer: string): { random: string; key: Buffer; shape: string } | null {
  const hex = Buffer.from(answer.trim(), 'base64').toString('ascii').trim();
  if (!/^[0-9a-f]+$/i.test(hex)) return null;
  const dec = rsaDecrypt(pair, Buffer.from(hex, 'hex'));
  const random = dec.data.toString('latin1');
  if (!/^[0-9a-f]{32}$/i.test(random)) return { random: '', key: Buffer.alloc(0), shape: dec.shape };
  return { random, key: Buffer.from(random, 'hex'), shape: dec.shape };
}

/** AES-ECB with zero padding (ISAPI §3.2); the key length picks AES-128 or AES-256. */
function aesEcbZero(key: Buffer, text: string): Buffer {
  const plain = Buffer.from(text, 'utf8');
  const padded = Buffer.alloc(Math.ceil(plain.length / 16) * 16);
  plain.copy(padded);
  const cipher = createCipheriv(key.length === 32 ? 'aes-256-ecb' : 'aes-128-ecb', key, null);
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(padded), cipher.final()]);
}

/** ISAPI §3.2: first 16 chars of the random string + password → AES-128 → hex → Base64. */
function isapiPassword(random: string, key: Buffer, password: string): string {
  return Buffer.from(aesEcbZero(key, random.slice(0, 16) + password).toString('hex'), 'ascii').toString('base64');
}

/**
 * SADP variants, `aes<128|256>-<b64|b64hex>[-prefix]`: the key from
 * `exchangecode` (32 raw bytes) whole or its first 16; the cipher as Base64 or
 * Base64 of hex; with or without the 16-char prefix of ISAPI §3.2.
 */
function sadpPasswordValue(variant: string, key32: Buffer, password: string): string | null {
  const m = /^aes(128|256)-(b64|b64hex)(-prefix)?$/.exec(variant);
  if (!m) return null;
  const key = m[1] === '256' ? key32 : key32.subarray(0, 16);
  const text = (m[3] ? key32.toString('hex').slice(0, 16) : '') + password;
  const out = aesEcbZero(key, text);
  return m[2] === 'b64' ? out.toString('base64') : Buffer.from(out.toString('hex'), 'ascii').toString('base64');
}

// ---------------------------------------------------------------- passwords

function secretFile(): string {
  const path = resolve(option('secret-file', ''));
  if (!option('secret-file', '')) throw new Error('--secret-file <path outside the repository> is required');
  if (path.toLowerCase().startsWith(REPO_ROOT.toLowerCase())) throw new Error('--secret-file must be outside the repository');
  return path;
}

/** Existing one-time password, or a new `Recon-xxxxxx` written to the file. */
function oneTimePassword(): string {
  const path = secretFile();
  if (existsSync(path)) return readFileSync(path, 'utf8').trim();
  const alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const tail = [...randomBytes(6)].map((b) => alphabet[b % alphabet.length]).join('');
  const password = `Recon-${tail}`;
  writeFileSync(path, password);
  return password;
}

const WEAK: Record<string, string> = { digits: '12345678', short: 'Ab1-', lower: 'abcdefgh', long17: 'Abcdefgh-12345678' };

function chosenPassword(defaultSource: 'env' | 'file'): { password: string; label: string } {
  const weak = option('weak', '');
  if (weak) {
    const value = WEAK[weak];
    if (!value) throw new Error(`--weak ${Object.keys(WEAK).join('|')}`);
    // Weak samples are not secrets: they are what the terminal must refuse.
    return { password: value, label: `weak \`${weak}\` (${value.length} chars)` };
  }
  const source = option('password', defaultSource);
  if (source === 'wrong') return { password: `Wrong-${randomBytes(4).toString('hex')}`, label: 'wrong (random)' };
  if (source === 'env') return { password: process.env.DEVICE_RECON_PASSWORD ?? '', label: 'from .env (REDACTED)' };
  return { password: oneTimePassword(), label: 'one-time from --secret-file (REDACTED)' };
}

// ---------------------------------------------------------------- sadp-search

export async function commandSadpSearch(): Promise<void> {
  const rec = discoveryRecorder();
  const types = option('types', 'inquiry,inquiry_v32').split(',');
  const windowMs = Number(option('window', '5000'));
  const join = flag('join');
  const unicast = option('unicast', '') || undefined;
  const channel = await SadpChannel.open(join);
  const name = `discovery/sadp-search${unicast ? '-unicast' : join ? '-join' : ''}`;
  rec.log(`# sadp-search (В23–В25): types ${types.join(', ')}, window ${windowMs} ms, join ${join}${unicast ? `, unicast ${unicast}` : ''}`);
  rec.log(`- interfaces: ${ipv4Interfaces().map((i) => `${i.name} ${i.address}/${i.netmask} bcast ${i.broadcast}`).join('; ')}`);
  rec.log(`- senders: ${channel.senders.join('; ')}`);
  try {
    for (const type of types) {
      const id = uuid();
      const before = channel.replies.length;
      channel.send(probe(id, `<Types>${type}</Types>`), unicast);
      await channel.collect(windowMs);
      const got = channel.replies.slice(before);
      rec.log(`\n## \`${type}\`: ${got.length} replies in ${windowMs} ms (own probes echoed: ${channel.ownEchoes})\n`);
      const perDevice = new Map<string, SadpReply[]>();
      for (const r of got) {
        const key = r.fields.get('MAC') ?? r.from;
        perDevice.set(key, [...(perDevice.get(key) ?? []), r]);
      }
      for (const [, list] of perDevice) {
        const first = list[0]!;
        rec.log(`- from ${first.from}: ${list.length} replies (${list.map((r) => `${r.at} ms → ${r.socket}`).join('; ')}); Uuid echoed: ${first.fields.get('Uuid')?.toUpperCase() === id}; Types=${first.fields.get('Types')}`);
        rec.log(`  - ${brief(rec, first)}`);
        rec.log(`  - fields: ${[...first.fields.keys()].join(', ')}; ${first.text.length} bytes`);
      }
      const target = got.find((r) => r.fields.get('IPv4Address') === process.env.DEVICE_RECON_HOST) ?? got[0];
      if (target) rec.save(`${name}-${type}`, { text: maskSadp(target.text), contentType: 'application/xml' });
      if (flag('compare') && target) await compareWithDeviceInfo(rec, target);
    }
  } finally {
    channel.close();
  }
  rec.flush(name);
}

/** В24: ProbeMatch vs deviceInfo of the same terminal (with the .env login). */
async function compareWithDeviceInfo(rec: Recorder, r: SadpReply): Promise<void> {
  const res = await client.request('GET', '/ISAPI/System/deviceInfo');
  if (res.status !== 200) {
    rec.log(`  - deviceInfo: HTTP ${res.status} — no comparison`);
    return;
  }
  const tag = (n: string) => new RegExp(`<${n}>([^<]*)</${n}>`).exec(res.text)?.[1] ?? '';
  const serial = tag('serialNumber');
  const sn = r.fields.get('DeviceSN') ?? '';
  const mac = tag('macAddress');
  rec.log('  - compared with deviceInfo:');
  rec.log(`    - model \`${tag('model')}\` vs DeviceDescription \`${r.fields.get('DeviceDescription')}\`: identical ${tag('model') === r.fields.get('DeviceDescription')}`);
  rec.log(`    - serialNumber (${serial.length} chars) vs DeviceSN (${sn.length} chars): identical ${serial === sn}, DeviceSN is a suffix ${serial.endsWith(sn)}, a prefix ${serial.startsWith(sn)}, contained ${serial.includes(sn)}`);
  rec.log(`    - macAddress \`${rec.sanitizer.pseudonym('macAddress', mac)}\` vs MAC \`${rec.sanitizer.pseudonym('mac', r.fields.get('MAC') ?? '')}\`: same digits ${mac.replace(/\W/g, '').toLowerCase() === (r.fields.get('MAC') ?? '').replace(/\W/g, '').toLowerCase()}`);
  rec.log(`    - firmwareVersion \`${tag('firmwareVersion')} ${tag('firmwareReleasedDate')}\` vs SoftwareVersion \`${r.fields.get('SoftwareVersion')}\`; deviceType \`${tag('deviceType')}\` vs DeviceType \`${r.fields.get('DeviceType')}\``);
}

// ---------------------------------------------------------------- identify

async function tcpTime(host: string, port: number, timeoutMs: number): Promise<string> {
  const started = performance.now();
  return new Promise((done) => {
    const socket = connect({ host, port });
    const finish = (result: string) => {
      socket.destroy();
      done(`${result} in ${Math.round(performance.now() - started)} ms`);
    };
    socket.setTimeout(timeoutMs, () => finish('timeout'));
    socket.once('connect', () => finish('open'));
    socket.once('error', (e: NodeJS.ErrnoException) => finish(e.code ?? e.message));
  });
}

type Anon = { status: number | string; ms: number; headers: Headers | null; text: string };

async function anonymous(url: string, timeoutMs = 2000): Promise<Anon> {
  const started = performance.now();
  try {
    const res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      tls: { rejectUnauthorized: false },
    } as RequestInit);
    const text = await res.text();
    return { status: res.status, ms: Math.round(performance.now() - started), headers: res.headers, text };
  } catch (e) {
    return { status: (e as Error).name, ms: Math.round(performance.now() - started), headers: null, text: '' };
  }
}

/** realm / qop / algorithm — the nonce only by length. */
function describeAuth(header: string | null | undefined): string {
  if (!header) return 'no WWW-Authenticate';
  return header
    .split(/,(?=\s*\w+=)/)
    .map((p) => p.trim().replace(/^(Digest\s+)?(nonce|opaque)="([^"]*)"/i, (_w, d: string | undefined, k: string, v: string) => `${d ?? ''}${k}=<${v.length} chars>`))
    .join(', ');
}

async function journalTotal(): Promise<number | string> {
  const res = await client.request('POST', '/ISAPI/AccessControl/AcsEvent?format=json', {
    contentType: 'application/json',
    body: json({ AcsEventCond: { searchID: `id${Date.now()}`, searchResultPosition: 0, maxResults: 1, major: 0, minor: 0 } }),
  });
  return /"totalMatches"\s*:\s*(\d+)/.exec(res.text)?.[1] ? Number(/"totalMatches"\s*:\s*(\d+)/.exec(res.text)![1]) : `HTTP ${res.status}`;
}

export async function commandIdentify(): Promise<void> {
  const host = option('host', '');
  if (!host) throw new Error('--host <ip>');
  const label = option('label', host.replace(/\./g, '-'));
  const rec = discoveryRecorder();
  rec.log(`# identify ${label} (В27, В31): no credentials`);
  const journal = flag('journal');
  const before = journal ? await journalTotal() : undefined;
  const started = performance.now();
  for (const port of [443, 80]) rec.log(`- TCP ${port}: ${await tcpTime(host, port, 1000)}`);
  for (const scheme of ['https', 'http']) {
    rec.log(`\n## ${scheme}\n`);
    for (const path of ['/SDK/activateStatus', '/ISAPI/System/deviceInfo', '/ISAPI/Security/extern/capabilities', '/SDK/language', '/']) {
      const r = await anonymous(`${scheme}://${host}${path}`);
      const server = r.headers?.get('server');
      const ct = r.headers?.get('content-type')?.split(';')[0];
      const title = /<title>([^<]*)<\/title>/i.exec(r.text)?.[1];
      const location = r.headers?.get('location');
      rec.log(`- \`GET ${path}\` → ${r.status} in ${r.ms} ms${ct ? `, ${ct}` : ''}, ${r.text.length} bytes${server ? `, Server \`${server}\`` : ''}${location ? `, Location \`${location}\`` : ''}${title !== undefined ? `, title \`${title}\`` : ''}`);
      if (r.status === 401) rec.log(`  - ${describeAuth(r.headers?.get('www-authenticate'))}`);
      if (path !== '/' && typeof r.status === 'number' && /^\s*</.test(r.text)) {
        rec.save(`discovery/identify-${label}-${scheme}${path.replace(/\//g, '-')}`, { text: r.text, contentType: 'application/xml' });
        if (r.status === 200) rec.log(`  - \`${rec.sanitizer.maskText(r.text).replace(/\s+/g, ' ').slice(0, 300)}\``);
      }
    }
  }
  rec.log(`\n- total: ${Math.round(performance.now() - started)} ms`);
  if (journal) {
    await sleep(2000);
    rec.log(`- terminal journal (AcsEvent total): before ${before}, after ${await journalTotal()}`);
  }
  rec.flush(`discovery/identify-${label}`);
}

// ---------------------------------------------------------------- SADP exchange, update, activate

type Exchange = { variant: string; xml: string };

/** `exchangecode`: our PKCS#1 key → the terminal's key, RSA-encrypted (32 raw bytes on V4.48.40). */
async function exchangeKey(rec: Recorder, channel: SadpChannel, mac: string, form: 'pkcs1' | 'isapi', bits = 1024): Promise<Buffer | null> {
  const pair = rsaPair(bits);
  const id = uuid();
  const code = form === 'pkcs1' ? sadpCodeOf(pair) : isapiCodeOf(pair);
  channel.send(probe(id, `<MAC>${mac}</MAC><Types>exchangecode</Types><Code>${code}</Code>`));
  const reply = await channel.waitFor(id, 3000);
  if (!reply) {
    rec.log(`- \`exchangecode\` (${form}, RSA-${bits}): no reply in 3 s`);
    return null;
  }
  rec.save(`discovery/sadp-exchangecode-reply`, { text: maskSadp(reply.text), contentType: 'application/xml' });
  const answer = reply.fields.get('Code') ?? '';
  const dec = rsaDecrypt(pair, Buffer.from(answer, 'base64'));
  rec.log(`- \`exchangecode\` (${form}, RSA-${bits}): reply in ${reply.at} ms, Result=${reply.fields.get('Result')}, Code ${answer.length} chars → ${dec.shape}`);
  return dec.data;
}

/** `<Password>` for the variant: `plain`, or an AES variant over the `exchangecode` key. */
async function sadpPassword(rec: Recorder, channel: SadpChannel, mac: string, variant: string, password: string): Promise<Exchange | null> {
  if (variant === 'plain') return { variant, xml: `<Password>${password}</Password>` };
  const key = await exchangeKey(rec, channel, mac, 'pkcs1');
  if (!key || key.length !== 32) return null;
  const value = sadpPasswordValue(variant, key, password);
  if (!value) throw new Error(`--variant plain | aes<128|256>-<b64|b64hex>[-prefix]`);
  return { variant, xml: `<Password bEncrypt="true">${value}</Password>` };
}

async function waitAddress(rec: Recorder, host: string, label: string, ms: number, startedAt: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const r = await anonymous(`http://${host}/SDK/activateStatus`, 1500);
    if (r.status === 200) {
      rec.log(`- ${label} ${host} answers after ${Math.round((Date.now() - startedAt) / 1000)} s`);
      return true;
    }
    await sleep(1000);
  }
  rec.log(`- ${label} ${host}: no answer within ${ms / 1000} s`);
  return false;
}

/**
 * Key requests, nothing changes: `exchangecode` in the forms tried (only
 * Base64 PKCS#1 DER is answered), and `getencryptstring*` — the constant
 * string for a password reset through the vendor, not a key.
 */
export async function commandSadpExchange(): Promise<void> {
  const rec = discoveryRecorder();
  const channel = await SadpChannel.open(true);
  const mac = await targetMac(channel);
  rec.log(`# sadp-exchange (В26, В28): what the terminal answers to key requests`);
  try {
    await exchangeKey(rec, channel, mac, 'isapi');
    await exchangeKey(rec, channel, mac, 'pkcs1');
    await exchangeKey(rec, channel, mac, 'pkcs1', 2048);
    const seen = new Map<string, string>();
    for (const type of ['getencryptstring', 'getencryptstring', 'getencryptstring_v31']) {
      const id = uuid();
      channel.send(probe(id, `<MAC>${mac}</MAC><Types>${type}</Types>`));
      const reply = await channel.waitFor(id, 3000);
      if (!reply) {
        rec.log(`- \`${type}\`: no reply in 3 s`);
        continue;
      }
      rec.save(`discovery/sadp-${type}-reply`, { text: maskSadp(reply.text), contentType: 'application/xml' });
      const answer = Buffer.from(reply.fields.get('EncryptString') ?? '', 'base64');
      // Only the header: a version tag / length, never the body.
      const head = answer.subarray(0, 4).toString('hex');
      const tag = /[a-z0-9_]{6,}/.exec(answer.subarray(0, 24).toString('latin1'))?.[0];
      rec.log(`- \`${type}\`: reply in ${reply.at} ms, Result=${reply.fields.get('Result')}, EncryptString ${answer.length} bytes, head \`${head}\`${tag ? `, tag \`${tag}\`` : ''}${seen.has(type) ? `, same as the previous request: ${seen.get(type) === answer.toString('hex')}` : ''}`);
      seen.set(type, answer.toString('hex'));
    }
  } finally {
    channel.close();
  }
  rec.flush('discovery/sadp-exchange');
}

export async function commandSadpUpdate(): Promise<void> {
  const ip = option('ip', '');
  const mask = option('mask', '255.255.255.0');
  const gateway = option('gateway', '');
  const variant = option('variant', 'aes256-b64');
  if (!ip || !gateway) throw new Error('--ip --gateway required');
  const { password, label } = chosenPassword('file');
  const rec = discoveryRecorder();
  const channel = await SadpChannel.open(true);
  const name = `discovery/sadp-update-${variant}${option('password', '') === 'wrong' ? '-wrong' : ''}`;
  rec.log(`# sadp-update (В26): variant ${variant}, password ${label}, → ${ip}/${mask} gw ${gateway}`);
  try {
    const mac = await targetMac(channel);
    const now = await inquireByMac(channel, mac);
    if (!now) {
      rec.log('- terminal not found by MAC — stop');
      return;
    }
    const oldIp = now.fields.get('IPv4Address') ?? '';
    rec.log(`- now: ${brief(rec, now)}`);
    const pw = await sadpPassword(rec, channel, mac, variant, password);
    if (!pw) {
      rec.log('- no key for the encrypted variant — not sent');
      return;
    }
    const id = uuid();
    const f = (k: string, fallback: string) => now.fields.get(k) ?? fallback;
    const body =
      `<MAC>${mac}</MAC><Types>update</Types><PWErrorParse>true</PWErrorParse>${pw.xml}` +
      `<IPv4Address>${ip}</IPv4Address><CommandPort>${f('CommandPort', '8000')}</CommandPort>` +
      `<IPv4SubnetMask>${mask}</IPv4SubnetMask><IPv4Gateway>${gateway}</IPv4Gateway>` +
      `<IPv6Address>${f('IPv6Address', '::')}</IPv6Address><IPv6Gateway>${f('IPv6Gateway', '::')}</IPv6Gateway>` +
      `<IPv6MaskLen>${f('IPv6MaskLen', '64')}</IPv6MaskLen><DHCP>false</DHCP><HttpPort>${f('HttpPort', '80')}</HttpPort>`;
    const sentAt = Date.now();
    channel.send(probe(id, body));
    const reply = await channel.waitFor(id, 8000);
    if (!reply) rec.log('- `update`: no reply in 8 s');
    else {
      rec.save(name, { text: maskSadp(reply.text), contentType: 'application/xml' });
      rec.log(`- \`update\`: reply in ${reply.at} ms; ${brief(rec, reply)}`);
      rec.log(`  - \`${maskSadp(rec.sanitizer.maskText(reply.text)).replace(/\s+/g, ' ').slice(0, 600)}\``);
    }
    if (ip !== oldIp && reply?.fields.get('Result') === 'success') {
      await waitAddress(rec, ip, 'new address', 120_000, sentAt);
      const old = await anonymous(`http://${oldIp}/SDK/activateStatus`, 1500);
      rec.log(`- old address ${oldIp}: ${old.status}`);
      const after = await inquireByMac(channel, mac);
      rec.log(`- SADP after: ${after ? brief(rec, after) : 'not found'}`);
      if (flag('reboot')) {
        const moved = new ReconClient({ ...client.target, host: ip, password });
        const r = await moved.request('PUT', '/ISAPI/System/reboot').catch((e: Error) => e);
        const rebootAt = Date.now();
        rec.log(`- reboot: ${r instanceof Error ? r.message : `${kind(r)} ${status(r)}`}`);
        await sleep(10_000);
        await waitAddress(rec, ip, 'after reboot', 240_000, rebootAt);
        const again = await inquireByMac(channel, mac);
        rec.log(`- SADP after reboot: ${again ? brief(rec, again) : 'not found'}`);
      }
    }
  } finally {
    channel.close();
    rec.flush(name);
  }
}

export async function commandSadpActivate(): Promise<void> {
  const variant = option('variant', 'aes256-b64');
  const { password, label } = chosenPassword('file');
  const rec = discoveryRecorder();
  const channel = await SadpChannel.open(true);
  const name = `discovery/sadp-activate-${variant}${option('weak', '') ? `-weak-${option('weak', '')}` : ''}`;
  rec.log(`# sadp-activate (В28): variant ${variant}, password ${label}`);
  try {
    const mac = await targetMac(channel);
    const now = await inquireByMac(channel, mac);
    rec.log(`- now: ${now ? brief(rec, now) : 'not found by MAC'}`);
    if (!now) return;
    const pw = await sadpPassword(rec, channel, mac, variant, password);
    if (!pw) {
      rec.log('- no key for the encrypted variant — not sent');
      return;
    }
    const id = uuid();
    channel.send(probe(id, `<MAC>${mac}</MAC><Types>activate</Types><PWErrorParse>true</PWErrorParse>${pw.xml}`));
    const reply = await channel.waitFor(id, 10_000);
    if (!reply) rec.log('- `activate`: no reply in 10 s');
    else {
      rec.save(name, { text: maskSadp(reply.text), contentType: 'application/xml' });
      rec.log(`- \`activate\`: reply in ${reply.at} ms; ${brief(rec, reply)}`);
      rec.log(`  - \`${maskSadp(rec.sanitizer.maskText(reply.text)).replace(/\s+/g, ' ').slice(0, 600)}\``);
    }
    await sleep(2000);
    const after = await inquireByMac(channel, mac);
    rec.log(`- SADP after: ${after ? brief(rec, after) : 'not found'}`);
  } finally {
    channel.close();
    rec.flush(name);
  }
}

// ---------------------------------------------------------------- ISAPI activation, reset

export async function commandIsapiActivate(): Promise<void> {
  const host = option('host', '');
  if (!host) throw new Error('--host <ip>');
  const { password, label } = chosenPassword('file');
  const rec = discoveryRecorder();
  const name = `discovery/isapi-activate${option('weak', '') ? `-weak-${option('weak', '')}` : ''}`;
  rec.log(`# isapi-activate (В29) ${host}: password ${label}`);
  const base = `http://${host}`;
  const plain = async (method: string, path: string, body?: string) => {
    const started = performance.now();
    const res = await fetch(base + path, {
      method,
      body,
      headers: body ? { 'Content-Type': 'application/xml' } : {},
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    return { status: res.status, text, ms: Math.round(performance.now() - started), www: res.headers.get('www-authenticate') };
  };
  const before = await plain('GET', '/SDK/activateStatus');
  rec.log(`- \`GET /SDK/activateStatus\` → ${before.status}: \`${before.text.replace(/\s+/g, ' ').slice(-80)}\``);
  const pair = rsaPair();
  const challenge = await plain(
    'POST',
    '/ISAPI/Security/challenge',
    `<?xml version="1.0" encoding="UTF-8"?><PublicKey ${ISAPI_NS} version="2.0"><key>${isapiCodeOf(pair)}</key></PublicKey>`,
  );
  rec.save('discovery/isapi-challenge', { text: maskSadp(challenge.text.replace(/<key>([^<]*)<\/key>/, '<Code>$1</Code>')), contentType: 'application/xml' });
  rec.log(`- \`POST /ISAPI/Security/challenge\` → ${challenge.status} in ${challenge.ms} ms${challenge.status === 401 ? ` (${describeAuth(challenge.www)})` : ''}`);
  const key = /<key>([^<]+)<\/key>/.exec(challenge.text)?.[1];
  if (!key) {
    rec.log(`  - no <key>: \`${challenge.text.replace(/\s+/g, ' ').slice(0, 300)}\``);
    rec.flush(name);
    return;
  }
  const dec = isapiDecrypt(pair, key);
  rec.log(`  - key ${key.length} chars → ${dec?.shape ?? 'not hex'}`);
  if (!dec || dec.key.length !== 16) {
    rec.flush(name);
    return;
  }
  const activate = await plain(
    'PUT',
    '/ISAPI/System/activate',
    `<?xml version="1.0" encoding="UTF-8"?><ActivateInfo ${ISAPI_NS} version="2.0"><password>${isapiPassword(dec.random, dec.key, password)}</password></ActivateInfo>`,
  );
  rec.save(name, { text: activate.text, contentType: 'application/xml' });
  rec.log(`- \`PUT /ISAPI/System/activate\` → ${activate.status} in ${activate.ms} ms: \`${activate.text.replace(/\s+/g, ' ').replace(/<\?xml[^>]*>/, '').slice(0, 400)}\``);
  const after = await plain('GET', '/SDK/activateStatus');
  rec.log(`- \`GET /SDK/activateStatus\` after → ${before.status}: \`${after.text.replace(/\s+/g, ' ').slice(-80)}\``);
  if (activate.status === 200) {
    const login = new ReconClient({ ...client.target, host, scheme: 'http', password });
    const info = await login.request('GET', '/ISAPI/System/deviceInfo');
    rec.log(`- deviceInfo with the new password: ${kind(info)}`);
  }
  rec.flush(name);
}

export async function commandFactoryReset(): Promise<void> {
  if (!flag('yes-reset')) throw new Error('factory-reset wipes the terminal: pass --yes-reset');
  const rec = discoveryRecorder();
  rec.log('# factory-reset (В27)');
  const res = await client.request('PUT', '/ISAPI/System/factoryReset?mode=full', { timeoutMs: 20_000 }).catch((e: Error) => e);
  rec.log(`- \`PUT /ISAPI/System/factoryReset?mode=full\` → ${res instanceof Error ? res.message : `${kind(res)} ${status(res)}`}`);
  if (!(res instanceof Error)) rec.save('discovery/factory-reset', res);
  rec.flush('discovery/factory-reset');
}

// ---------------------------------------------------------------- В32 overwrite

const ctx = new DigestContext();
const EMP = 'reconlive';
const CARD = '7700000001';
// One number for the pair, as the system writes them (ADR-0011, п. 14). A template
// number of 256+ is silently dropped from RightPlan (step 220) — keep it low.
const WEEK_PLAN = 100;
const TEMPLATE = 100;
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

async function call(rec: Recorder, name: string, method: string, path: string, body?: unknown): Promise<ReconResponse> {
  const res = await client.request(method, path, {
    context: ctx,
    body: body === undefined ? undefined : json(body),
    contentType: body === undefined ? undefined : 'application/json',
  });
  rec.save(`discovery/overwrite/${name}`, res);
  rec.log(`- ${name}: \`${method} ${path.replace(/\?.*$/, '')}\` → ${kind(res)} ${status(res)}`);
  return res;
}

const parse = <T>(res: ReconResponse): T | null => {
  try {
    return JSON.parse(res.text) as T;
  } catch {
    return null;
  }
};

async function writePlan(rec: Recorder, label: string): Promise<void> {
  const list = DAYS.flatMap((week) =>
    Array.from({ length: 8 }, (_, i) => ({
      week,
      id: i + 1,
      enable: i === 0,
      TimeSegment: { beginTime: '00:00:00', endTime: i === 0 ? '24:00:00' : '00:00:00' },
    })),
  );
  await call(rec, `${label}-weekPlan`, 'PUT', `/ISAPI/AccessControl/UserRightWeekPlanCfg/${WEEK_PLAN}?format=json`, {
    UserRightWeekPlanCfg: { enable: true, WeekPlanCfg: list },
  });
  await call(rec, `${label}-template`, 'PUT', `/ISAPI/AccessControl/UserRightPlanTemplate/${TEMPLATE}?format=json`, {
    UserRightPlanTemplate: { enable: true, templateName: 'recon', weekPlanNo: WEEK_PLAN, holidayGroupNo: '' },
  });
}

const user = (name: string) => ({
  UserInfo: {
    employeeNo: EMP,
    name,
    userType: 'normal',
    Valid: { enable: true, beginTime: '2026-01-01T00:00:00', endTime: '2030-12-31T23:59:59', timeType: 'local' },
    doorRight: '1',
    RightPlan: [{ doorNo: 1, planTemplateNo: String(TEMPLATE) }],
  },
});

async function state(rec: Recorder, label: string): Promise<void> {
  const search = (path: string, body: unknown) =>
    client.request('POST', path, { context: ctx, contentType: 'application/json', body: json(body) });
  const u = await search('/ISAPI/AccessControl/UserInfo/Search?format=json', {
    UserInfoSearchCond: { searchID: `s${Date.now()}`, searchResultPosition: 0, maxResults: 1, EmployeeNoList: [{ employeeNo: EMP }] },
  });
  const info = parse<{ UserInfoSearch?: { UserInfo?: Array<{ name?: string; RightPlan?: Array<{ planTemplateNo?: string }>; numOfCard?: number; numOfFace?: number }> } }>(u)
    ?.UserInfoSearch?.UserInfo?.[0];
  const c = await search('/ISAPI/AccessControl/CardInfo/Search?format=json', {
    CardInfoSearchCond: { searchID: `c${Date.now()}`, searchResultPosition: 0, maxResults: 30, EmployeeNoList: [{ employeeNo: EMP }] },
  });
  const cards = parse<{ CardInfoSearch?: { CardInfo?: Array<{ cardNo: string }> } }>(c)?.CardInfoSearch?.CardInfo ?? [];
  const f = await search('/ISAPI/Intelligent/FDLib/FDSearch?format=json', { searchResultPosition: 0, maxResults: 30, faceLibType: 'blackFD', FDID: '1', FPID: EMP });
  const faces = /"numOfMatches"\s*:\s*(\d+)/.exec(f.text)?.[1] ?? '?';
  const t = await client.request('GET', `/ISAPI/AccessControl/UserRightPlanTemplate/${TEMPLATE}?format=json`, { context: ctx });
  const tpl = parse<{ UserRightPlanTemplate?: { enable?: boolean; weekPlanNo?: number } }>(t)?.UserRightPlanTemplate;
  rec.log(
    `  - ${label}: person ${info ? `name \`${info.name}\`, RightPlan ${info.RightPlan?.map((p) => p.planTemplateNo).join(',') || '—'}, numOfCard ${info.numOfCard ?? '?'}, numOfFace ${info.numOfFace ?? '?'}` : 'absent'}; ` +
      `cards ${cards.length}${cards.length ? ` (same number: ${cards.every((x) => x.cardNo === CARD)})` : ''}; faces ${faces}; template ${TEMPLATE}: enable ${tpl?.enable}, weekPlanNo ${tpl?.weekPlanNo}`,
  );
}

/** JPEG from CaptureFaceData — memory only, never written. */
async function captureFace(rec: Recorder, label: string): Promise<Uint8Array | null> {
  console.log(`\n>>> ${label}: stand in front of the terminal for face capture (up to 15 s)`);
  const res = await client.request('POST', '/ISAPI/AccessControl/CaptureFaceData', {
    context: ctx,
    timeoutMs: 60_000,
    contentType: 'application/xml',
    body: `<?xml version="1.0" encoding="UTF-8"?><CaptureFaceDataCond version="2.0" ${ISAPI_NS}><captureInfrared>false</captureInfrared><dataType>binary</dataType></CaptureFaceDataCond>`,
  });
  const boundary = /boundary=("?)([^";]+)\1/i.exec(res.headers.get('content-type') ?? '')?.[2];
  if (res.status !== 200 || !boundary) {
    rec.log(`- capture ${label}: ${kind(res)} ${status(res)}`);
    return null;
  }
  const raw = new TextDecoder('latin1').decode(res.body);
  for (const part of raw.split(`--${boundary}`)) {
    const headerEnd = part.indexOf('\r\n\r\n');
    if (headerEnd < 0 || !/image/i.test(part.slice(0, headerEnd))) continue;
    const start = raw.indexOf(part) + headerEnd + 4;
    const end = raw.indexOf(part) + part.length - 2;
    rec.log(`- capture ${label}: ${end - start} bytes JPEG (memory only)`);
    return res.body.slice(start, end);
  }
  rec.log(`- capture ${label}: no image part`);
  return null;
}

async function uploadFace(rec: Recorder, name: string, img: Uint8Array): Promise<void> {
  const boundary = `recon${Date.now()}`;
  const enc = new TextEncoder();
  const head = enc.encode(
    `--${boundary}\r\nContent-Disposition: form-data; name="FaceDataRecord"\r\nContent-Type: application/json\r\n\r\n` +
      `${json({ faceLibType: 'blackFD', FDID: '1', FPID: EMP })}\r\n` +
      `--${boundary}\r\nContent-Disposition: form-data; name="img"; filename="face.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
  );
  const tail = enc.encode(`\r\n--${boundary}--\r\n`);
  const body = new Uint8Array(head.length + img.length + tail.length);
  body.set(head);
  body.set(img, head.length);
  body.set(tail, head.length + img.length);
  const res = await client.request('PUT', '/ISAPI/Intelligent/FDLib/FDSetUp?format=json', {
    context: ctx,
    body,
    contentType: `multipart/form-data; boundary=${boundary}`,
    timeoutMs: 30_000,
  });
  rec.save(`discovery/overwrite/${name}`, res);
  rec.log(`- ${name}: \`PUT /ISAPI/Intelligent/FDLib/FDSetUp\` → ${kind(res)} ${status(res)}, ${res.elapsedMs} ms`);
}

type AcsEvent = { serialNo?: number; major?: number; minor?: number; employeeNoString?: string; currentVerifyMode?: string; time?: string };

/**
 * Newest major-5 events, newest first. By serial number, not by time: after a
 * factory reset the terminal sits in CST-8 with the local wall clock, so a time
 * window in our offset misses by hours (step 220).
 */
async function latestPassEvents(): Promise<AcsEvent[]> {
  const res = await client.request('POST', '/ISAPI/AccessControl/AcsEvent?format=json', {
    context: ctx,
    contentType: 'application/json',
    body: json({ AcsEventCond: { searchID: `a${Date.now()}`, searchResultPosition: 0, maxResults: 10, major: 5, minor: 0, timeReverseOrder: true } }),
  });
  return parse<{ AcsEvent?: { InfoList?: AcsEvent[] } }>(res)?.AcsEvent?.InfoList ?? [];
}

/** Lock, button and door sensor records (0x15–0x1a) follow a pass — not a person's attempt. */
const isAttempt = (e: AcsEvent) => (e.minor ?? 0) < 0x15 || (e.minor ?? 0) > 0x1a;

/** Waits for major-5 events newer than the last one before the call — a person tries the door with the face. */
async function attempt(rec: Recorder, label: string, timeoutMs = 90_000): Promise<void> {
  const before = Math.max(0, ...(await latestPassEvents()).map((e) => e.serialNo ?? 0));
  console.log(`
>>> ${label}: show your face to the terminal now (waiting up to ${timeoutMs / 1000} s)`);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(1500);
    if (!(await latestPassEvents()).some((e) => (e.serialNo ?? 0) > before && isAttempt(e))) continue;
    // The terminal may add a second record (e.g. a retry) — collect a little longer.
    await sleep(3000);
    const events = (await latestPassEvents()).filter((e) => (e.serialNo ?? 0) > before && isAttempt(e)).reverse();
    rec.log(
      `- attempt ${label}: ${events
        .map((e) => `5/0x${(e.minor ?? 0).toString(16)}${e.employeeNoString ? ` ${e.employeeNoString === EMP ? EMP : 'other person'}` : ' no person'}${e.currentVerifyMode ? ` ${e.currentVerifyMode}` : ''}`)
        .join('; ')}`,
    );
    return;
  }
  rec.log(`- attempt ${label}: no event in ${timeoutMs / 1000} s`);
}

async function counts(): Promise<string> {
  const get = async (path: string, re: RegExp) =>
    re.exec((await client.request('GET', path, { context: ctx })).text)?.[1] ?? '?';
  return `persons ${await get('/ISAPI/AccessControl/UserInfo/Count?format=json', /"userNumber"\s*:\s*(\d+)/)}, cards ${await get('/ISAPI/AccessControl/CardInfo/Count?format=json', /"cardNumber"\s*:\s*(\d+)/)}, faces ${await get('/ISAPI/Intelligent/FDLib/Count?format=json', /"(?:recordDataNumber|FDRecordDataNumber)"\s*:\s*(\d+)/)}`;
}

export async function commandOverwriteProbe(): Promise<void> {
  const rec = discoveryRecorder();
  rec.log(`# overwrite-probe (В32): person \`${EMP}\`, card of 10 digits, week plan ${WEEK_PLAN}, template ${TEMPLATE}; faces are captured on the terminal and kept in memory`);
  rec.log(`- before: ${await counts()}`);
  const userPath = '/ISAPI/AccessControl/UserInfo/SetUp?format=json';
  const cardPath = '/ISAPI/AccessControl/CardInfo/SetUp?format=json';
  try {
    rec.log('\n## Setup\n');
    await writePlan(rec, 'setup');
    await call(rec, 'setup-user', 'PUT', userPath, user('Recon Live'));
    await call(rec, 'setup-card', 'PUT', cardPath, { CardInfo: { employeeNo: EMP, cardNo: CARD, cardType: 'normalCard' } });
    const first = await captureFace(rec, 'photo-1');
    if (first) await uploadFace(rec, 'setup-face', first);
    await state(rec, 'after setup');
    await attempt(rec, 'baseline');

    if (process.argv.includes('--cleared-only')) {
      // V32 (d) alone: the person keeps RightPlan to a template that ClearPlansCfg disabled.
      rec.log('\n## (г) ClearPlansCfg with live persons — attempts only\n');
      await call(rec, 'd-clearPlans', 'PUT', '/ISAPI/AccessControl/ClearPlansCfg?format=json', {
        ClearPlansCfg: { ClearFlags: { userRightWeekPlan: true, userRightTemplate: true } },
      });
      await state(rec, 'after ClearPlansCfg');
      await attempt(rec, 'template-cleared');
      await attempt(rec, 'template-cleared-again');
      return;
    }

    rec.log('\n## (а) UserInfo/SetUp of an existing person\n');
    await call(rec, 'a-user-again', 'PUT', userPath, user('Recon Live Two'));
    await state(rec, 'after SetUp again');

    rec.log('\n## (б) the same card to the same person\n');
    await call(rec, 'b-card-again', 'PUT', cardPath, { CardInfo: { employeeNo: EMP, cardNo: CARD, cardType: 'normalCard' } });
    await state(rec, 'after the same card');

    rec.log('\n## (в) FDSetUp to a person with a face\n');
    if (first) await uploadFace(rec, 'c-face-same', first);
    const second = await captureFace(rec, 'photo-2');
    if (second) await uploadFace(rec, 'c-face-other', second);
    await state(rec, 'after FDSetUp');
    await attempt(rec, 'after-face-replaced');

    rec.log('\n## (г) ClearPlansCfg with live persons\n');
    await call(rec, 'd-clearPlans', 'PUT', '/ISAPI/AccessControl/ClearPlansCfg?format=json', {
      ClearPlansCfg: { ClearFlags: { userRightWeekPlan: true, userRightTemplate: true } },
    });
    rec.log(`- after: ${await counts()}`);
    await state(rec, 'after ClearPlansCfg');
    await attempt(rec, 'template-cleared');

    rec.log('\n## (д) template back, then UserInfo\n');
    await writePlan(rec, 'e');
    await state(rec, 'after the template');
    await attempt(rec, 'template-back');
    await call(rec, 'e-user', 'PUT', userPath, user('Recon Live'));
    await state(rec, 'after UserInfo');
    await attempt(rec, 'user-written');
  } finally {
    rec.log('\n## Cleanup\n');
    await call(rec, 'cleanup-delete', 'PUT', '/ISAPI/AccessControl/UserInfoDetail/Delete?format=json', {
      UserInfoDetail: { mode: 'byEmployeeNo', EmployeeNoList: [{ employeeNo: EMP }] },
    });
    for (let i = 0; i < 60; i++) {
      const p = await client.request('GET', '/ISAPI/AccessControl/UserInfoDetail/DeleteProcess?format=json', { context: ctx });
      if (!/processing/.test(p.text)) break;
      await sleep(500);
    }
    await call(rec, 'cleanup-template', 'PUT', `/ISAPI/AccessControl/UserRightPlanTemplate/${TEMPLATE}?format=json`, {
      UserRightPlanTemplate: { enable: false, templateName: '', weekPlanNo: WEEK_PLAN, holidayGroupNo: '' },
    });
    rec.log(`- after cleanup: ${await counts()}`);
    rec.flush(process.argv.includes('--cleared-only') ? 'discovery/overwrite-probe-cleared' : 'discovery/overwrite-probe');
  }
}
