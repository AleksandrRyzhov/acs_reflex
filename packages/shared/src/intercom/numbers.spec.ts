import { describe, expect, it } from 'bun:test';
import { intercomDeviceCenterInputSchema, intercomNumberInputSchema, intercomSettingsInputSchema } from './numbers';

const userId = '11111111-1111-4111-8111-111111111111';
const deviceId = '22222222-2222-4222-8222-222222222222';

function input(overrides: Record<string, unknown> = {}) {
  return {
    number: '5',
    name: 'Начальник',
    canOpenDoor: true,
    allTerminals: true,
    recipientIds: [userId],
    ...overrides,
  };
}

describe('intercomNumberInputSchema', () => {
  it('принимает номер на все терминалы и обрезает пробелы', () => {
    const parsed = intercomNumberInputSchema.parse(input({ number: ' 12 ', name: '  Пост  ' }));
    expect(parsed.number).toBe('12');
    expect(parsed.name).toBe('Пост');
    expect(parsed.deviceIds).toEqual([]);
    expect(parsed.territoryIds).toEqual([]);
  });

  it('при всех терминалах списки устройств и зон очищаются', () => {
    const parsed = intercomNumberInputSchema.parse(input({ deviceIds: [deviceId], territoryIds: [3] }));
    expect(parsed.deviceIds).toEqual([]);
    expect(parsed.territoryIds).toEqual([]);
  });

  it('без всех терминалов оставляет выбранные', () => {
    const parsed = intercomNumberInputSchema.parse(
      input({ allTerminals: false, deviceIds: [deviceId], territoryIds: [3] }),
    );
    expect(parsed.deviceIds).toEqual([deviceId]);
    expect(parsed.territoryIds).toEqual([3]);
  });

  it('отклоняет 0, ведущий ноль, пустых адресатов и номер ниоткуда', () => {
    expect(intercomNumberInputSchema.safeParse(input({ number: '0' })).success).toBe(false);
    expect(intercomNumberInputSchema.safeParse(input({ number: '05' })).success).toBe(false);
    expect(intercomNumberInputSchema.safeParse(input({ number: '12345' })).success).toBe(false);
    expect(intercomNumberInputSchema.safeParse(input({ name: '   ' })).success).toBe(false);
    expect(intercomNumberInputSchema.safeParse(input({ recipientIds: [] })).success).toBe(false);
    expect(intercomNumberInputSchema.safeParse(input({ recipientIds: [userId, userId] })).success).toBe(false);
    expect(intercomNumberInputSchema.safeParse(input({ allTerminals: false })).success).toBe(false);
    expect(
      intercomNumberInputSchema.safeParse(input({ allTerminals: false, deviceIds: [deviceId, deviceId] })).success,
    ).toBe(false);
    expect(
      intercomNumberInputSchema.safeParse(input({ allTerminals: false, territoryIds: [1, 1] })).success,
    ).toBe(false);
    expect(intercomNumberInputSchema.safeParse(input({ recipientIds: Array.from({ length: 17 }, () => userId) })).success).toBe(
      false,
    );
  });
});

describe('настройки «Центра»', () => {
  it('общая настройка — номер или null', () => {
    expect(intercomSettingsInputSchema.parse({ centerNumberId: null })).toEqual({ centerNumberId: null });
    expect(intercomSettingsInputSchema.parse({ centerNumberId: userId }).centerNumberId).toBe(userId);
    expect(intercomSettingsInputSchema.safeParse({ centerNumberId: '5' }).success).toBe(false);
  });

  it('у терминала — inherit и номер', () => {
    expect(intercomDeviceCenterInputSchema.parse({ centerNumberId: null, inherit: true })).toEqual({
      centerNumberId: null,
      inherit: true,
    });
    expect(intercomDeviceCenterInputSchema.safeParse({ inherit: false }).success).toBe(false);
  });
});
