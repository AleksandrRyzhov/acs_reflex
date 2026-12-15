import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';
import type { ErrorResponse, Permission } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';
import { ALLOW_IN_RESTRICTED_MODE } from '../license/allow-in-restricted-mode.decorator';
import { LicenseService } from '../license/license.service';
import { REQUIRE_PERMISSIONS } from '../permissions/require-permissions.decorator';
import { ACCESS_FEATURE, ACCESS_PUBLIC, ACCESS_SESSION_ONLY } from './access.decorators';

/**
 * Матричный тест прав (шаг 79): каждый маршрут приложения × каждый вид
 * клиента. Маршруты берутся из собранного приложения, а не из списка в тесте —
 * новый маршрут попадает в проверку сам.
 *
 * - объявление: у маршрута ровно одно из `@Public()`, `@SessionOnly()`,
 *   `@RequirePermissions(...)`, и никаких `@UseGuards` — доступ решает только
 *   глобальный AccessGuard;
 * - открытые без права маршруты — закрытые списки ниже: расширить их можно,
 *   только поправив тест, то есть осознанно и на ревью;
 * - без сессии — 401; без нужного права — 403; изменение без CSRF-токена —
 *   403; с нужным правом и токеном — пропуск дальше guard'а (что ответит сам
 *   маршрут на выдуманный id — 404, 400 — здесь неважно).
 */

const PUBLIC_ROUTES = [
  'POST /activation',
  // ADR-0027: замена ключа — без сессии, право подтверждает сам ключ вендора.
  'POST /activation/replace',
  'POST /activation/setup',
  'GET /activation/status',
  'POST /auth/login',
  'GET /health',
  // ADR-0030, п. 7: проверка подлинности документа — без учётки.
  'GET /verify/:number',
  'POST /verify',
  // ADR-0041: оригинал по ключу из QR — ключ и есть право.
  'POST /verify/:number/original',
  // ADR-0053: ZKTeco Push — терминал ходит без сессии UI.
  'GET /iclock/cdata',
  'POST /iclock/cdata',
  'GET /iclock/getrequest',
  'GET /iclock/ping',
  'POST /iclock/devicecmd',
  'POST /iclock/registry',
  'GET /iclock/push',
  'POST /iclock/push',
];

const SESSION_ONLY_ROUTES = [
  'DELETE /auth/sessions/:id',
  'GET /auth/clock',
  'GET /auth/me',
  'GET /auth/sessions',
  'POST /auth/logout',
  'GET /sse',
  'POST /users/me/password',
  // Вызов домофона (шаг 215): адресат проверяется в сервисе, право `intercom.use` не требуется.
  'GET /intercom/calls/mine',
  // Свои номера (шаг 179): кнопка уведомлений о вызовах — только у адресатов.
  'GET /intercom/calls/my-numbers',
  'GET /intercom/calls/:callId/media',
  'POST /intercom/calls/:callId/answer',
  'POST /intercom/calls/:callId/decline',
  'POST /intercom/calls/:callId/door',
  'POST /intercom/calls/:callId/hangup',
  // Пропущенные вызовы (шаг 217): свои — адресату, all=1 и чужой снимок — по intercom.manage в сервисе.
  'GET /intercom/calls/missed',
  'GET /intercom/calls/missed/:id/snapshot',
  // Голос в разговоре: владелец проверяется в сервисе, право `intercom.use` не требуется (шаг 216).
  'POST /intercom/talk/:talkId/audio',
  // Граница нужна отчётам и журналу без `system.view`, ADR-0047, п. 19 (шаг 235).
  'GET /events-archive/state',
];

/**
 * Изменения, открытые в ограниченном режиме (ADR-0027: лицензия
 * недействительна) — вход, свой пароль, двери и отзыв доступа. Чтение
 * открыто всё. Новый маршрут сюда — осознанно, правкой теста.
 */
const RESTRICTED_MODE_MUTATIONS = [
  'POST /auth/login',
  'POST /auth/logout',
  'DELETE /auth/sessions/:id',
  'POST /users/me/password',
  'POST /devices/:id/door',
  'POST /devices/doors',
  'DELETE /personas/:id',
  'DELETE /personas/:id/cards/:cardId',
  'DELETE /personas/:id/plates/:plateId',
  'DELETE /personas/:id/pin',
  'POST /personas/bulk/preview',
  'POST /personas/bulk/delete',
  // ADR-0030, п. 8: эвакуационный список нужен всегда; проверка документа — чтение.
  'POST /reports/passages/pdf',
  'POST /reports/presence/pdf',
  'POST /reports/evacuation/pdf',
  'POST /reports/timesheet/pdf',
  'POST /reports/timesheetDays/pdf',
  'POST /reports/lateness/pdf',
  'POST /reports/notArrived/pdf',
  'POST /reports/violations/pdf',
  'POST /reports/departmentAttendance/pdf',
  'POST /verify',
  'POST /verify/:number/original',
  // Шаг 188: «Отправить сейчас» — досылка накопленного (в том числе тревог) не зависит от лицензии.
  'POST /notifications/channels/:channel/retry',
];

/** Коды отказа guard'а: всё остальное — значит, запрос прошёл дальше проверки доступа. */
const ACCESS_CODES = new Set(['auth.sessionExpired', 'auth.csrfTokenInvalid', 'auth.originNotAllowed', 'permission.denied', 'license.notActivated', 'feature.disabled']);

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

interface Route {
  readonly method: string;
  /** Как в контроллере: `/devices/:id/door`. */
  readonly pattern: string;
  readonly isPublic: boolean;
  readonly sessionOnly: boolean;
  readonly permissions: readonly Permission[] | undefined;
  readonly hasUseGuards: boolean;
  readonly allowedInRestrictedMode: boolean;
  /** @RequireFeature (ADR-0052) — на методе или классе. */
  readonly feature: string | undefined;
  readonly key: string;
}

function collectRoutes(e2e: E2eApp): Route[] {
  const routes: Route[] = [];
  for (const module of e2e.get(ModulesContainer).values()) {
    for (const wrapper of module.controllers.values()) {
      const controller = wrapper.metatype as (new (...args: never[]) => unknown) | null;
      if (!controller) continue;
      const base = String(Reflect.getMetadata(PATH_METADATA, controller) ?? '');
      const classGuards = Reflect.getMetadata(GUARDS_METADATA, controller) as unknown[] | undefined;
      const flag = (key: string, handler: object) =>
        Reflect.getMetadata(key, handler) === true || Reflect.getMetadata(key, controller) === true;

      for (const name of Object.getOwnPropertyNames(controller.prototype)) {
        const handler = (controller.prototype as Record<string, unknown>)[name];
        if (name === 'constructor' || typeof handler !== 'function') continue;
        const requestMethod = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
        if (requestMethod === undefined) continue;

        const path = String(Reflect.getMetadata(PATH_METADATA, handler) ?? '');
        const pattern = `/${[base, path].filter((part) => part && part !== '/').join('/')}`.replace(/\/+/g, '/');
        const method = RequestMethod[requestMethod]!;
        const permissions = (Reflect.getMetadata(REQUIRE_PERMISSIONS, handler) ??
          Reflect.getMetadata(REQUIRE_PERMISSIONS, controller)) as Permission[] | undefined;
        const handlerGuards = Reflect.getMetadata(GUARDS_METADATA, handler) as unknown[] | undefined;
        routes.push({
          method,
          pattern,
          isPublic: flag(ACCESS_PUBLIC, handler),
          sessionOnly: flag(ACCESS_SESSION_ONLY, handler),
          permissions,
          hasUseGuards: (classGuards?.length ?? 0) > 0 || (handlerGuards?.length ?? 0) > 0,
          allowedInRestrictedMode: flag(ALLOW_IN_RESTRICTED_MODE, handler),
          feature: (Reflect.getMetadata(ACCESS_FEATURE, handler) ?? Reflect.getMetadata(ACCESS_FEATURE, controller)) as string | undefined,
          key: `${method} ${pattern}`,
        });
      }
    }
  }
  return routes.sort((a, b) => a.key.localeCompare(b.key));
}

/** Параметры пути — любым UUID: guard срабатывает до валидации параметров. */
function concrete(pattern: string): string {
  return pattern.replace(/:[A-Za-z]+/g, () => randomUUID());
}

async function codeOf(response: Response): Promise<string | null> {
  const text = await response.text();
  try {
    return (JSON.parse(text) as ErrorResponse).code ?? null;
  } catch {
    return null;
  }
}

/** Запрос без чтения бесконечных ответов: у потока SSE хватает заголовков. */
async function send(client: E2eClient, route: Route, headers: Record<string, string> = {}): Promise<{ status: number; code: string | null }> {
  const controller = new AbortController();
  const response = await client.raw(concrete(route.pattern), {
    method: route.method,
    headers: { 'content-type': 'application/json', ...headers },
    ...(SAFE_METHODS.has(route.method) ? {} : { body: '{}' }),
    signal: controller.signal,
  });
  if ((response.headers.get('content-type') ?? '').startsWith('text/event-stream')) {
    controller.abort();
    return { status: response.status, code: null };
  }
  return { status: response.status, code: response.status >= 400 ? await codeOf(response) : null };
}

describe('матрица доступа ко всем маршрутам (шаг 79)', () => {
  let e2e: E2eApp;
  let routes: Route[];
  const operators = new Map<string, E2eClient>();

  /** Отдельный оператор на набор прав; новый — для выхода, который закрывает сессию. */
  async function operatorWith(permissions: readonly string[], fresh = false): Promise<E2eClient> {
    const key = [...permissions].sort().join(',');
    if (!fresh && operators.has(key)) return operators.get(key)!;
    const client = await e2e.operator([...permissions]);
    if (!fresh) operators.set(key, client);
    return client;
  }

  beforeAll(async () => {
    e2e = await createE2eApp('access-matrix');
    routes = collectRoutes(e2e);
  }, 60_000);

  afterAll(async () => {
    await e2e?.close();
  });

  it('маршруты найдены', () => {
    // Защита от теста, который ничего не проверяет: сломался сбор маршрутов.
    expect(routes.length).toBeGreaterThan(90);
  });

  it('у каждого маршрута ровно одно объявление доступа и нет @UseGuards', () => {
    const wrong = routes
      .filter((route) => {
        const declared = [route.isPublic, route.sessionOnly, (route.permissions?.length ?? 0) > 0].filter(Boolean).length;
        return declared !== 1 || route.hasUseGuards;
      })
      .map((route) => route.key);
    expect(wrong).toEqual([]);
  });

  it('@RequireFeature не стоит на публичных маршрутах: их AccessGuard пропускает до проверки функции (ADR-0052)', () => {
    expect(routes.filter((route) => route.isPublic && route.feature !== undefined).map((route) => route.key)).toEqual([]);
    // Защита от сломанного сбора: домофония помечена.
    expect(routes.some((route) => route.feature === 'intercom')).toBe(true);
  });

  it('без сессии открыты только эти маршруты', () => {
    expect(routes.filter((route) => route.isPublic).map((route) => route.key).sort()).toEqual([...PUBLIC_ROUTES].sort());
  });

  it('сессии без права достаточно только этим маршрутам', () => {
    expect(routes.filter((route) => route.sessionOnly).map((route) => route.key).sort()).toEqual(
      [...SESSION_ONLY_ROUTES].sort(),
    );
  });

  it('без сессии — 401 auth.sessionExpired на каждом закрытом маршруте', async () => {
    const anonymous = e2e.anonymous();
    const failures: string[] = [];
    for (const route of routes.filter((r) => !r.isPublic)) {
      const { status, code } = await send(anonymous, route);
      if (status !== 401 || code !== 'auth.sessionExpired') failures.push(`${route.key} → ${status} ${code}`);
    }
    expect(failures).toEqual([]);
  });

  it('с сессией, но без права — 403 permission.denied', async () => {
    const nobody = await operatorWith([]);
    const failures: string[] = [];
    for (const route of routes.filter((r) => r.permissions?.length)) {
      const { status, code } = await send(nobody, route);
      if (status !== 403 || code !== 'permission.denied') failures.push(`${route.key} → ${status} ${code}`);
    }
    expect(failures).toEqual([]);
  });

  it('без одного из нескольких прав — тоже 403', async () => {
    const failures: string[] = [];
    for (const route of routes.filter((r) => (r.permissions?.length ?? 0) > 1)) {
      for (const missing of route.permissions!) {
        const client = await operatorWith(route.permissions!.filter((permission) => permission !== missing));
        const { status, code } = await send(client, route);
        if (status !== 403 || code !== 'permission.denied') failures.push(`${route.key} без ${missing} → ${status} ${code}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it('изменение без верного CSRF-токена — 403 auth.csrfTokenInvalid, даже с правом', async () => {
    const failures: string[] = [];
    for (const route of routes.filter((r) => !r.isPublic && !SAFE_METHODS.has(r.method))) {
      const client = await operatorWith(route.permissions ?? []);
      const { status, code } = await send(client, route, { 'x-csrf-token': 'not-the-token' });
      if (status !== 403 || code !== 'auth.csrfTokenInvalid') failures.push(`${route.key} → ${status} ${code}`);
    }
    expect(failures).toEqual([]);
  });

  it('в ограниченном режиме открыты только эти изменения', () => {
    expect(routes.filter((route) => route.allowedInRestrictedMode).map((route) => route.key).sort()).toEqual(
      [...RESTRICTED_MODE_MUTATIONS].sort(),
    );
  });

  it('ограниченный режим: чтение и объявленные изменения проходят, остальное — 403 license.restricted', async () => {
    const license = e2e.get(LicenseService);
    const original = await e2e.prisma.license.findUniqueOrThrow({ where: { id: 1 } });
    // Отпечаток лицензии больше не совпадает с оборудованием — как SD-карта в чужой плате.
    await e2e.prisma.license.update({ where: { id: 1 }, data: { hwidCpuSerial: 'other', hwidMac: 'other', hwidSdCid: 'other' } });
    await license.refresh();
    try {
      expect(license.getState().restricted).toBe(true);
      const failures: string[] = [];
      for (const route of routes.filter((r) => !r.isPublic)) {
        const client = await operatorWith(route.permissions ?? [], route.key === 'POST /auth/logout');
        const { status, code } = await send(client, route);
        const shouldPass = SAFE_METHODS.has(route.method) || route.allowedInRestrictedMode;
        if (shouldPass && code === 'license.restricted') failures.push(`${route.key} закрыт, а должен быть открыт`);
        if (!shouldPass && code !== 'license.restricted') failures.push(`${route.key} → ${status} ${code}, а не license.restricted`);
      }
      expect(failures).toEqual([]);
    } finally {
      await e2e.prisma.license.update({
        where: { id: 1 },
        data: { hwidCpuSerial: original.hwidCpuSerial, hwidMac: original.hwidMac, hwidSdCid: original.hwidSdCid },
      });
      await license.refresh();
    }
  }, 60_000);

  it('с нужным правом и токеном — guard пропускает', async () => {
    const failures: string[] = [];
    for (const route of routes.filter((r) => !r.isPublic)) {
      const client = await operatorWith(route.permissions ?? [], route.key === 'POST /auth/logout');
      const { status, code } = await send(client, route);
      if (code !== null && ACCESS_CODES.has(code)) failures.push(`${route.key} → ${status} ${code}`);
    }
    expect(failures).toEqual([]);
  }, 60_000);
});
