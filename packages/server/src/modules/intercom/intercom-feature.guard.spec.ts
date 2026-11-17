import 'reflect-metadata';
import { describe, expect, it } from 'bun:test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PATH_METADATA } from '@nestjs/common/constants';
import { ACCESS_FEATURE } from '../access/access.decorators';

/** Каталоги, где живут контроллеры домофонии (ADR-0052, техническое решение 12). */
const ROOTS = [dirname(fileURLToPath(import.meta.url)), join(dirname(fileURLToPath(import.meta.url)), '..', 'devices', 'intercom')];

/**
 * Сторож: выключенная домофония отвечает 404 на каждом своём маршруте, только если
 * каждый контроллер помечен `@RequireFeature('intercom')`. Новый контроллер в
 * `modules/intercom/**` без пометки — красный тест, а не открытый маршрут.
 */
describe('пометка контроллеров домофонии (ADR-0052)', () => {
  it('каждый контроллер домофонии помечен @RequireFeature', async () => {
    const found: string[] = [];
    const unmarked: string[] = [];
    for (const root of ROOTS) {
      for await (const file of new Bun.Glob('**/*.ts').scan({ cwd: root, absolute: true })) {
        if (file.endsWith('.spec.ts')) continue;
        const exports = (await import(file)) as Record<string, unknown>;
        for (const [name, value] of Object.entries(exports)) {
          if (typeof value !== 'function' || Reflect.getMetadata(PATH_METADATA, value) === undefined) continue;
          found.push(name);
          if (Reflect.getMetadata(ACCESS_FEATURE, value) !== 'intercom') unmarked.push(name);
        }
      }
    }

    // Защита от сторожа, который ничего не нашёл: пять контроллеров на шаге 283.
    expect(found.length).toBeGreaterThanOrEqual(5);
    expect(found).toContain('UserIntercomNumbersController');
    expect(unmarked).toEqual([]);
  });
});
