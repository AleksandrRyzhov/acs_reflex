import { describe, expect, it } from 'bun:test';
import { DOOR_CONTACT_TO_ISAPI, doorContactFromIsapi } from './door-contacts';

describe('типы контактов на терминале', () => {
  it('кнопка и замок — по названию: НЗ — alwaysClose («Остается заблокированной»), НО — alwaysOpen', () => {
    for (const field of ['exitButton', 'lock'] as const) {
      expect(DOOR_CONTACT_TO_ISAPI[field]).toEqual({ normallyClosed: 'alwaysClose', normallyOpen: 'alwaysOpen' });
      expect(doorContactFromIsapi(field, 'alwaysClose')).toBe('normallyClosed');
      expect(doorContactFromIsapi(field, 'alwaysOpen')).toBe('normallyOpen');
    }
  });

  // НЕ МЕНЯТЬ: проверено заказчиком на живом терминале (шаг 139). Тест падает — чините код, а не тест.
  it('датчик — наоборот (разведка В21): нормально замкнутый геркон — alwaysOpen', () => {
    expect(DOOR_CONTACT_TO_ISAPI.doorSensor).toEqual({ normallyClosed: 'alwaysOpen', normallyOpen: 'alwaysClose' });
    expect(doorContactFromIsapi('doorSensor', 'alwaysOpen')).toBe('normallyClosed');
    expect(doorContactFromIsapi('doorSensor', 'alwaysClose')).toBe('normallyOpen');
  });

  it('чужое значение — не наш тип', () => {
    expect(doorContactFromIsapi('doorSensor', 'other')).toBeNull();
    expect(doorContactFromIsapi('lock', 'other')).toBeNull();
  });
});
