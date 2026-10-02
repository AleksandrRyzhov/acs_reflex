/**
 * Gzip copies of the client build next to the originals, for nginx
 * `gzip_static on` (deploy/nginx/nginx.conf).
 *
 * Compressed once at build time, at the highest level, instead of by nginx
 * on every response: on the Orange Pi the CPU is the scarce resource, the LAN
 * is not. Source maps are skipped — nginx does not serve them.
 *
 *   bun scripts/precompress-client.ts        (part of `bun run build`)
 */
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIST = fileURLToPath(new URL('../packages/client/dist', import.meta.url));
const COMPRESSIBLE = /\.(js|mjs|css|html|svg|json|txt|webmanifest)$/;
/** Below this a gzip header outweighs the saving. */
const MIN_BYTES = 1024;

let files = 0;
let before = 0;
let after = 0;

for (const entry of await readdir(DIST, { recursive: true })) {
  const path = join(DIST, entry);
  if (!COMPRESSIBLE.test(path) || !(await stat(path)).isFile()) continue;
  const bytes = await Bun.file(path).bytes();
  if (bytes.length < MIN_BYTES) continue;
  const gzipped = Bun.gzipSync(bytes, { level: 9 });
  await Bun.write(`${path}.gz`, gzipped);
  files += 1;
  before += bytes.length;
  after += gzipped.length;
}

console.log(`precompress: ${files} files, ${Math.round(before / 1024)} KB -> ${Math.round(after / 1024)} KB gzip`);
