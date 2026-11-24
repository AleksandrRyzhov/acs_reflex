import { describe, expect, test } from 'bun:test';
import { ALL_PERMISSIONS, type Features, type Permission } from '@reflex/shared';
import { NAV_SECTIONS, visibleNavSections } from './nav-items';

function visibleLinks(features: Features, permissions: ReadonlySet<Permission> = new Set(ALL_PERMISSIONS)): string[] {
  return visibleNavSections(NAV_SECTIONS, permissions, features).flatMap((section) => section.items.map((item) => String(item.to)));
}

describe('visibleNavSections', () => {
  test('домофония выключена — пункта «Номера домофона» нет; включена — есть', () => {
    // Права те же (и intercom.manage среди них): прячет именно выключенная функция, а не право.
    expect(visibleLinks({ intercom: false })).not.toContain('/intercom/numbers');
    expect(visibleLinks({ intercom: true })).toContain('/intercom/numbers');
    // Остальные пункты раздела «Администрирование» на месте.
    expect(visibleLinks({ intercom: false })).toContain('/devices');
  });

  test('пункт без права не виден; раздел без видимых пунктов не возвращается — без пустого подзаголовка', () => {
    const sections = visibleNavSections(NAV_SECTIONS, new Set<Permission>(['personas.view']), { intercom: true });
    expect(sections).toHaveLength(1);
    expect(sections[0]!.items.map((item) => item.to)).toEqual(['/personas']);
  });
});
