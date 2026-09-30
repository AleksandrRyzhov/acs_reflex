import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'bun:test';
import { PersonaPinsRepository } from '../../personas/pin/persona-pins.repository';
import { PinCipher } from '../../personas/pin/pin-cipher';
import { TerminalPins } from './terminal-pins';

/**
 * Step 115: the pin is decrypted in one place (stage2 plan, «Безопасность»:
 * «guard-тест на единственный вызов PinCipher.decrypt вне тестов»), and that
 * place says «not opened» instead of throwing.
 */

const MASTER = Buffer.alloc(32, 7).toString('base64');
const OTHER_MASTER = Buffer.alloc(32, 8).toString('base64');
// A test value, not a real pin.
const PIN = '4821';
const PERSONA_ID = '8d5f3c1e-2a4b-4c6d-8e0f-1a2b3c4d5e6f';

describe('TerminalPins.open', () => {
  const cipher = new PinCipher(MASTER);
  const pins = new TerminalPins(new PersonaPinsRepository(), cipher);

  it('открывает пин, зашифрованный этим ключом для этого сотрудника', () => {
    expect(pins.open(PERSONA_ID, cipher.encrypt(PERSONA_ID, PIN))).toBe(PIN);
  });

  it('чужой ключ — null, а не исключение', () => {
    expect(pins.open(PERSONA_ID, new PinCipher(OTHER_MASTER).encrypt(PERSONA_ID, PIN))).toBeNull();
  });

  it('тот же отпечаток, но строка чужого сотрудника или испорченные байты — null', () => {
    expect(pins.open(PERSONA_ID, cipher.encrypt('another-persona', PIN))).toBeNull();
    const damaged = cipher.encrypt(PERSONA_ID, PIN);
    expect(pins.open(PERSONA_ID, { ...damaged, tag: Uint8Array.from(damaged.tag, (byte) => byte ^ 1) })).toBeNull();
  });

  it('отпечаток ключа — отпечаток шифра сервера', () => {
    expect(pins.keyId).toBe(cipher.keyId);
  });
});

describe('guard: пин расшифровывается только в TerminalPins', () => {
  const SRC_ROOT = path.resolve(import.meta.dir, '..', '..', '..');
  const ALLOWED_FILE = path.join('modules', 'devices', 'sync', 'terminal-pins.ts');
  // PinCipher and DeviceSecretCipher both have `decrypt`: a file is the pin
  // cipher's user when it imports it, and such a file must not decrypt.
  const IMPORTS_PIN_CIPHER = /from\s+['"][^'"]*\/pin-cipher['"]/;
  const DECRYPT_CALL = /\.decrypt\(/g;

  async function collectTsFiles(dir: string): Promise<string[]> {
    const files: string[] = [];
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'testing') files.push(...(await collectTsFiles(fullPath)));
      } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts')) {
        files.push(fullPath);
      }
    }
    return files;
  }

  it('вне тестов PinCipher.decrypt вызывается ровно один раз — в terminal-pins.ts', async () => {
    const calls: string[] = [];
    for (const file of await collectTsFiles(SRC_ROOT)) {
      const content = await readFile(file, 'utf-8');
      if (!IMPORTS_PIN_CIPHER.test(content)) continue;
      for (const [index, line] of content.split('\n').entries()) {
        if (line.trim().startsWith('*') || line.trim().startsWith('//')) continue;
        for (const _ of line.matchAll(DECRYPT_CALL)) calls.push(`${path.relative(SRC_ROOT, file)}:${index + 1}`);
      }
    }
    expect(calls).toHaveLength(1);
    expect(calls[0]!.startsWith(`${ALLOWED_FILE}:`)).toBe(true);
  });
});
