/**
 * Masks terminal responses before they are written to docs/iflow/recon/
 * (committed to the repository).
 *
 * Decision: identifiers are *pseudonymised with shape preserved*, not replaced
 * by placeholders. The samples feed the fake device (step 89) and answer
 * format questions (В8, В9: length and characters of employeeNo, card number
 * width, name byte limit) — "<masked>" would destroy exactly that. So every
 * character keeps its class (digit → digit, Latin → Latin, Cyrillic → Cyrillic,
 * case kept, punctuation kept) and the same input always gives the same output
 * within one run, so references between files (event → person) stay consistent.
 *
 * Secrets (password, pin) are dropped to a constant: their shape is not a finding.
 */
import { createHash } from 'node:crypto';

/** Values replaced by a constant marker. */
const SECRET_KEYS = new Set([
  'password',
  'pin',
  'pincode',
  'superpassword',
  'duresspassword',
  'stresspassword',
  'loginpassword',
  'unlockpassword',
]);

/** Values pseudonymised with shape preserved. */
const PERSONAL_KEYS = new Set([
  'serialnumber',
  'shortserialnumber',
  'macaddress',
  'name',
  'employeeno',
  'employeenostring',
  'cardno',
  'fpid',
  'personname',
  // Streaming/channels: the terminal names the channel after its serial number (step 173).
  'channelname',
  // SADP (step 220): the same serial number and MAC under their own names.
  'devicesn',
  'mac',
]);

const LATIN_LOWER = 'abcdefghijklmnopqrstuvwxyz';
const LATIN_UPPER = LATIN_LOWER.toUpperCase();
const CYR_LOWER = 'абвгдежзийклмнопрстуфхцчшщыэюя';
const CYR_UPPER = CYR_LOWER.toUpperCase();

// No angle brackets: the marker lands inside XML elements and must keep them parseable.
export const SECRET_MARKER = 'REDACTED';

export class ReconSanitizer {
  private readonly cache = new Map<string, string>();

  /** `seed` makes pseudonyms stable across runs of the same device dump. */
  constructor(private readonly seed: string) {}

  /** Model prefix of the serial number is not personal and is a finding — keep it. */
  pseudonym(key: string, value: string): string {
    if (value === '') return value;
    const lower = key.toLowerCase();
    if (lower === 'macaddress' || lower === 'mac') return this.maskMac(value);
    const cacheKey = `${lower === 'employeenostring' ? 'employeeno' : lower}\u0000${value}`;
    const cached = this.cache.get(cacheKey);
    if (cached !== undefined) return cached;
    let keep = 0;
    if (lower === 'serialnumber' || lower === 'shortserialnumber' || lower === 'devicesn') {
      // "F-KD-3323PMC20260101V044840ENGF1234567": model + build date + fw — keep
      // everything but the trailing unit number (last 7 characters).
      keep = Math.max(0, value.length - 7);
    }
    const masked = value.slice(0, keep) + this.shape(value.slice(keep), cacheKey);
    this.cache.set(cacheKey, masked);
    return masked;
  }

  private maskMac(value: string): string {
    // OUI (first 3 octets) identifies the vendor — a finding, not personal.
    const parts = value.split(/([:-])/);
    let octet = 0;
    return parts
      .map((part) => {
        if (part === ':' || part === '-') return part;
        octet += 1;
        return octet > 3 ? part.replace(/[0-9a-fA-F]/g, '0') : part;
      })
      .join('');
  }

  private shape(value: string, salt: string): string {
    const digest = createHash('sha256').update(`${this.seed}\u0000${salt}`).digest();
    let i = 0;
    const next = (): number => {
      const byte = digest[i % digest.length]!;
      i += 1;
      return byte;
    };
    const pick = (alphabet: string): string => alphabet[next() % alphabet.length]!;
    let out = '';
    for (const ch of value) {
      if (/[0-9]/.test(ch)) out += String(next() % 10);
      else if (LATIN_LOWER.includes(ch)) out += pick(LATIN_LOWER);
      else if (LATIN_UPPER.includes(ch)) out += pick(LATIN_UPPER);
      else if (CYR_LOWER.includes(ch) || ch === 'ё') out += pick(CYR_LOWER);
      else if (CYR_UPPER.includes(ch) || ch === 'Ё') out += pick(CYR_UPPER);
      else out += ch;
    }
    return out;
  }

  maskJson(value: unknown, key = ''): unknown {
    if (Array.isArray(value)) return value.map((item) => this.maskJson(item, key));
    if (value !== null && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) out[k] = this.maskJson(v, k);
      return out;
    }
    const lower = key.toLowerCase();
    if (SECRET_KEYS.has(lower)) return value === '' ? value : SECRET_MARKER;
    if (PERSONAL_KEYS.has(lower) && (typeof value === 'string' || typeof value === 'number')) {
      const masked = this.pseudonym(key, String(value));
      return typeof value === 'number' ? Number(masked) : masked;
    }
    return value;
  }

  /** Element-level masking; the recon's XML is flat enough for a regex. */
  maskXml(text: string): string {
    return text.replace(
      /<([A-Za-z][\w.-]*)((?:\s[^>]*)?)>([^<]*)<\/\1>/g,
      (whole, tag: string, attrs: string, inner: string) => {
        const lower = tag.toLowerCase();
        if (SECRET_KEYS.has(lower)) {
          // Empty stays empty: "no super password set" is a finding, not a secret.
          return inner === '' ? whole : `<${tag}${attrs}>${SECRET_MARKER}</${tag}>`;
        }
        if (PERSONAL_KEYS.has(lower)) {
          return `<${tag}${attrs}>${this.pseudonym(tag, inner)}</${tag}>`;
        }
        return whole;
      },
    );
  }

  /** Masks a response body by its content; non-text bodies are not dumped at all. */
  maskText(text: string): string {
    const trimmed = text.trimStart();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        return `${JSON.stringify(this.maskJson(JSON.parse(text)), null, 2)}\n`;
      } catch {
        // Not valid JSON (multipart part, truncated) — fall through to XML masking.
      }
    }
    return this.maskXml(text);
  }
}
