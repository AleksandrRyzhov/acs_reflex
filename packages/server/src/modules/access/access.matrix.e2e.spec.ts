import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';
import type { ErrorResponse, Permission } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';
import { REQUIRE_PERMISSIONS } from '../permissions/require-permissions.decorator';
import { ACCESS_PUBLIC, ACCESS_SESSION_ONLY } from './access.decorators';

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
  'POST /activation/setup',
  'GET /activation/status',
  'POST /auth/login',
  'GET /health',
];

const SESSION_ONLY_ROUTES = [
  'DELETE /auth/sessions/:id',
  'GET /auth/me',
  'GET /auth/sessions',
  'POST /auth/logout',
  'GET /sse',
  'POST /users/me/password',
];

/** Коды отказа guard'а: всё остальное — значит, запрос прошёл дальше проверки доступа. */
const ACCESS_CODES = new Set(['auth.sessionExpired', 'auth.csrfTokenInvalid', 'permission.denied', 'license.notActivated']);

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

interface Route {
  readonly method: string;
  /** Как в контроллере: `/devices/:id/door`. */
  readonly pattern: string;
  readonly isPublic: boolean;
  readonly sessionOnly: boolean;
  readonly permissions: readonly Permission[] | undefined;
  readonly hasUseGuards: boolean;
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
