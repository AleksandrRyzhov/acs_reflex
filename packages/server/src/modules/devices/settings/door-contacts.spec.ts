import { describe, expect, it } from 'bun:test';
import { DOOR_CONTACT_TO_ISAPI, doorContactFromIsapi } from './door-contacts';

describe('типы контактов на терминале', () => {
  it('НЗ — alwaysClose («Остается заблокированной» в веб-интерфейсе терминала), НО — alwaysOpen', () => {
    expect(DOOR_CONTACT_TO_ISAPI).toEqual({ normallyClosed: 'alwaysClose', normallyOpen: 'alwaysOpen' });
    expect(doorContactFromIsapi('alwaysClose')).toBe('normallyClosed');
    expect(doorContactFromIsapi('alwaysOpen')).toBe('normallyOpen');
  });

  it('чужое значение — не наш тип', () => {
    expect(doorContactFromIsapi('other')).toBeNull();
  });
});
