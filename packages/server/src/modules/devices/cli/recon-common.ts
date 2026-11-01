/**
 * Shared pieces of the reconnaissance CLI (step 85): connection from .env,
 * the recorder of masked samples, response status helpers.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ReconClient, type ReconResponse, type ReconTarget } from './recon-http';
import { ReconSanitizer } from './recon-sanitize';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../..');


function target(): ReconTarget {
  const host = process.env.DEVICE_RECON_HOST;
  const login = process.env.DEVICE_RECON_LOGIN;
  const password = process.env.DEVICE_RECON_PASSWORD;
  if (!host || !login || !password) {
    console.error('DEVICE_RECON_HOST / DEVICE_RECON_LOGIN / DEVICE_RECON_PASSWORD are not set in .env');
    process.exit(1);
  }
  const scheme = process.env.DEVICE_RECON_SCHEME === 'https' ? 'https' : 'http';
  return { scheme, host, port: undefined, login, password };
}

export function option(name: string, fallback: string): string {
  const index = process.argv.indexOf(`--${name}`);
  return index > 0 ? (process.argv[index + 1] ?? fallback) : fallback;
}

export const client = new ReconClient(target());
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Output directory depends on model and firmware, so the first thing is deviceInfo. */
export async function deviceIdentity(): Promise<{ model: string; firmware: string; serial: string }> {
  const res = await client.request('GET', '/ISAPI/System/deviceInfo');
  if (res.status !== 200) {
    console.error(`deviceInfo: HTTP ${res.status} — check address and credentials (stopping: the terminal locks the IP after ~5 failures)`);
    process.exit(1);
  }
  const tag = (name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(res.text)?.[1] ?? 'unknown';
  return { model: tag('model'), firmware: tag('firmwareVersion'), serial: tag('serialNumber') };
}

export class Recorder {
  readonly lines: string[] = [];
  constructor(
    readonly dir: string,
    readonly sanitizer: ReconSanitizer,
  ) {}

  /** Writes a masked sample; binary bodies are replaced by their size. */
  save(name: string, res: ReconResponse | { text: string; contentType: string }): void {
    const contentType =
      'headers' in res ? (res.headers.get('content-type') ?? '') : res.contentType;
    const textual = /json|xml|text|^$/i.test(contentType);
    // By body, not Content-Type: the terminal labels XML as application/json
    // (and JSON as application/xml) depending on ?format=json.
    const first = res.text.trimStart()[0];
    const ext = first === '{' || first === '[' ? 'json' : first === '<' ? 'xml' : 'txt';
    const path = join(this.dir, `${name}.${ext}`);
    mkdirSync(dirname(path), { recursive: true });
    const body = textual
      ? this.sanitizer.maskText(res.text)
      : `<binary ${contentType}, ${'body' in res ? res.body.length : '?'} bytes — not stored>\n`;
    writeFileSync(path, body);
  }

  log(line = ''): void {
    console.log(line);
    this.lines.push(line);
  }

  flush(name: string): void {
    const path = join(this.dir, `${name}.log.md`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${this.lines.join('\n')}\n`);
    console.log(`\n→ ${path}`);
  }
}

/** Recorder without a login: an unactivated terminal has no deviceInfo for us (step 220). */
export function recorderIn(modelFirmware: string, seed: string): Recorder {
  return new Recorder(join(REPO_ROOT, 'docs/iflow/recon', modelFirmware), new ReconSanitizer(seed));
}

export async function recorder(): Promise<Recorder> {
  const id = await deviceIdentity();
  const dir = join(REPO_ROOT, 'docs/iflow/recon', `${id.model}-${id.firmware}`);
  // Seed = serial: pseudonyms stay stable between runs against the same device,
  // but can't be reversed without the device itself.
  return new Recorder(dir, new ReconSanitizer(id.serial));
}

export function kind(res: ReconResponse): string {
  const ct = res.headers.get('content-type') ?? '';
  const first = res.text.trimStart()[0] ?? '';
  const body = first === '{' ? 'JSON' : first === '<' ? 'XML' : res.body.length === 0 ? 'empty' : 'other';
  return `${res.status} ${body}${ct ? ` (${ct.split(';')[0]})` : ''}`;
}

/** statusCode / subStatusCode / errorMsg from a JSON or XML ResponseStatus. */
export function status(res: ReconResponse): string {
  const t = res.text;
  const pick = (name: string) =>
    new RegExp(`"${name}"\\s*:\\s*"?([^",}\\n]*)`).exec(t)?.[1] ??
    new RegExp(`<${name}>([^<]*)</${name}>`).exec(t)?.[1];
  const parts = ['statusCode', 'subStatusCode', 'errorCode', 'errorMsg']
    .map((n) => [n, pick(n)] as const)
    .filter(([, v]) => v !== undefined)
    .map(([n, v]) => `${n}=${v!.trim()}`);
  return parts.join(' ');
}

export const json = (value: unknown) => JSON.stringify(value);
