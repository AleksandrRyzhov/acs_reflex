/**
 * Live UI check via a real browser.
 *
 * This is NOT an automated test suite: the project deliberately has no client-side
 * UI tests (see docs/plan/steps/_PATTERNS.md). It is a manual verification aid for
 * [UI] steps — it logs in, walks to a route and saves a screenshot so the result
 * can actually be looked at.
 *
 * Usage (dev server must already be running — `bun run dev`):
 *
 *   bun scripts/ui-check.ts
 *   bun scripts/ui-check.ts --route /sessions --out sessions.png
 *   bun scripts/ui-check.ts --login operator --password secret123
 *   bun scripts/ui-check.ts --headed          # watch the browser do it
 *
 * Screenshots land in .ui-check/ (git-ignored).
 */
import { mkdir } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';

import { chromium } from 'playwright';

// HTTPS с самоподписанным сертификатом dev-клиента (шаг 229).
const BASE_URL = 'https://localhost:5173';
const OUT_DIR = '.ui-check';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
}

// Git Bash on Windows rewrites a leading-slash argument into a filesystem
// path ("/sessions" -> "C:/Program Files/Git/sessions"). Undo that so the
// route can be passed in the obvious form from any shell.
function normalizeRoute(value: string): string {
  const mangled = value.match(/^[A-Za-z]:[\\/].*?[\\/]([^\\/]+)$/);
  const path = mangled ? `/${mangled[1]}` : value;
  return path.startsWith('/') ? path : `/${path}`;
}

const route = normalizeRoute(arg('route', '/'));
const login = arg('login', 'admin');
const password = arg('password', 'admin123');
const out = arg('out', 'ui-check.png');
const headed = process.argv.includes('--headed');

const outPath = isAbsolute(out) ? out : resolve(OUT_DIR, out);
await mkdir(dirname(outPath), { recursive: true });

const browser = await chromium.launch({ headless: !headed });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, ignoreHTTPSErrors: true });

// Surface client-side failures: a blank screenshot with a red console
// is otherwise indistinguishable from a working page.
const problems: string[] = [];

// Before signing in, /auth/me answers 401 by design — that is how the app
// learns there is no session. Only count failures once logged in.
let signedIn = false;
const expectedBeforeLogin = (url: string) => !signedIn && url.includes('/api/auth/me');

page.on('console', (msg) => {
  // The browser logs a generic "Failed to load resource" line for the same
  // 401; the response handler below reports real failures with detail.
  if (msg.type() === 'error' && !msg.text().includes('Failed to load resource')) {
    problems.push(`console: ${msg.text()}`);
  }
});
page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));

// A rejected login only shows up as a navigation timeout otherwise, which
// says nothing about the cause. Rate limiting (step 24) is the usual one:
// repeated checks burn through the attempt limit.
//
// Held in an object rather than a plain variable: it is assigned only inside
// the async handler below, which control-flow analysis cannot see, so a bare
// `let` would narrow to never at the read site.
const rejection: { reason: string | null } = { reason: null };
page.on('response', async (res) => {
  if (!res.url().includes('/api/') || res.status() < 400) return;
  if (expectedBeforeLogin(res.url())) return;

  if (res.url().includes('/api/auth/login')) {
    try {
      const body = (await res.json()) as { code?: string; message?: string };
      rejection.reason = `${body.code ?? res.status()}: ${body.message ?? ''}`.trim();
    } catch {
      rejection.reason = `http ${res.status()}`;
    }
    return;
  }
  problems.push(`http ${res.status()}: ${res.url()}`);
});

try {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });

  // The app redirects an authenticated visitor away from /login, so only
  // fill the form when it is actually on screen. Fields are matched by
  // data-path (set by the form layer) rather than by order or label text,
  // which live in shared/src/messages/ and may change.
  const loginField = page.locator('input[data-path="login"]');
  if (await loginField.count()) {
    await loginField.fill(login);
    await page.locator('input[data-path="password"]').fill(password);
    // Mantine's PasswordInput renders a visibility toggle button, so the
    // submit button cannot be picked by position.
    await page.locator('button[type="submit"]').click();
    try {
      await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 15_000 });
    } catch (err) {
      if (rejection.reason) {
        await page.screenshot({ path: outPath, fullPage: true });
        console.error(`Вход отклонён сервером — ${rejection.reason}`);
        if (rejection.reason.startsWith('auth.tooManyAttempts')) {
          console.error(
            'Ограничение частоты входов (шаг 24): 5 попыток за 15 минут с одного IP.\n' +
              'Несколько проверок подряд исчерпали лимит. Перезапуск сервера не помогает —\n' +
              'счётчик восстанавливается из таблицы LoginAttempt. Варианты: подождать\n' +
              'указанное время либо очистить таблицу в dev-базе:\n' +
              '  bun run ui:unlock   (затем перезапустить bun run dev)',
          );
        }
        console.error(`Скриншот страницы входа: ${outPath}`);
        process.exit(1);
      }
      throw err;
    }
  }
  signedIn = true;

  // 'networkidle' здесь недостижим: после входа страница держит открытым
  // SSE-соединение (EventSource к /api/sse), и сеть никогда не затихает.
  // 'load' + короткая пауза на дорендер вместо честного ожидания простоя.
  if (route !== '/') {
    await page.goto(`${BASE_URL}${route}`, { waitUntil: 'load' });
  }
  await page.waitForTimeout(500);

  await page.screenshot({ path: outPath, fullPage: true });

  console.log(`URL:        ${page.url()}`);
  console.log(`Screenshot: ${outPath}`);
  if (problems.length) {
    console.log('\nProblems detected:');
    for (const p of problems) console.log(`  - ${p}`);
    process.exitCode = 1;
  } else {
    console.log('No console errors or failed API calls.');
  }
} finally {
  await browser.close();
}
