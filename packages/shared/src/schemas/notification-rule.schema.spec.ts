import { describe, expect, it } from 'bun:test';
import { EMAIL_ALWAYS_IMMEDIATE_TRIGGERS, saveNotificationRuleSchema, type SaveNotificationRuleInput } from './notification-rule';

const PERSONA = '00000000-0000-4000-8000-000000000001';
const DEPARTMENT = '00000000-0000-4000-8000-000000000002';
const DEVICE = '00000000-0000-4000-8000-000000000003';
const RECIPIENT = '00000000-0000-4000-8000-000000000004';

const rule = (patch: Partial<SaveNotificationRuleInput> = {}): SaveNotificationRuleInput => ({
  name: 'Иванов пришёл',
  triggers: ['arrival'],
  recipientIds: [RECIPIENT],
  ...patch,
});

/** Пути полей с ошибкой — как их увидит форма в `fieldErrors`. */
function errorPaths(input: SaveNotificationRuleInput): string[] {
  const result = saveNotificationRuleSchema.safeParse(input);
  if (result.success) return [];
  return result.error.issues.map((issue) => issue.path.join('.'));
}

describe('saveNotificationRuleSchema', () => {
  it('номера домофона — только при триггере вызова (шаг 180)', () => {
    const numberIds = [DEVICE];
    expect(errorPaths(rule({ triggers: ['intercomCall'], numberIds }))).toEqual([]);
    expect(errorPaths(rule({ triggers: ['intercomMissed', 'doorAlarm'], numberIds }))).toEqual([]);
    expect(errorPaths(rule({ triggers: ['doorAlarm'], numberIds }))).toEqual(['numberIds']);
  });

  it('вызовы домофона: кадр можно, письмо вызова сразу (шаг 180)', () => {
    expect(errorPaths(rule({ triggers: ['intercomCall', 'intercomMissed'], attachPhoto: true }))).toEqual([]);
    expect(EMAIL_ALWAYS_IMMEDIATE_TRIGGERS.has('intercomCall')).toBe(true);
    expect(EMAIL_ALWAYS_IMMEDIATE_TRIGGERS.has('intercomMissed')).toBe(false);
  });

  it('у всех триггеров один scope — смешанные дают ошибку в triggers', () => {
    expect(errorPaths(rule({ triggers: ['arrival', 'doorAlarm'] }))).toEqual(['triggers']);
    expect(errorPaths(rule({ triggers: ['emergency', 'deviceOffline'] }))).toEqual(['triggers']);
    expect(errorPaths(rule({ triggers: ['arrival', 'departure', 'passage', 'denied'] }))).toEqual([]);
  });

  it('scope place — сотрудники и подразделения пусты', () => {
    expect(
      errorPaths(rule({ triggers: ['doorAlarm'], personaIds: [PERSONA], departmentIds: [DEPARTMENT] })),
    ).toEqual(['personaIds', 'departmentIds']);
    expect(errorPaths(rule({ triggers: ['doorAlarm'], deviceIds: [DEVICE], territoryIds: [1] }))).toEqual([]);
  });

  it('scope none — все фильтры пусты', () => {
    expect(
      errorPaths(
        rule({
          triggers: ['serverHealth'],
          personaIds: [PERSONA],
          departmentIds: [DEPARTMENT],
          deviceIds: [DEVICE],
          territoryIds: [1],
        }),
      ),
    ).toEqual(['personaIds', 'departmentIds', 'deviceIds', 'territoryIds']);
    expect(errorPaths(rule({ triggers: ['serverHealth', 'loginFailures', 'emergency'] }))).toEqual([]);
  });

  it('scope person — все фильтры допустимы', () => {
    expect(
      errorPaths(rule({ personaIds: [PERSONA], departmentIds: [DEPARTMENT], deviceIds: [DEVICE], territoryIds: [1] })),
    ).toEqual([]);
  });

  it('attachPhoto — только если у всех триггеров есть кадр', () => {
    expect(errorPaths(rule({ triggers: ['doorAlarm'], attachPhoto: true }))).toEqual(['attachPhoto']);
    expect(errorPaths(rule({ triggers: ['unknownPerson', 'doorAlarm'], attachPhoto: true }))).toEqual([
      'attachPhoto',
    ]);
    expect(errorPaths(rule({ triggers: ['arrival', 'denied'], attachPhoto: true }))).toEqual([]);
    expect(errorPaths(rule({ triggers: ['unknownPerson'], attachPhoto: true }))).toEqual([]);
  });

  it('offlineMinutes без deviceOffline сбрасывается в 5 без ошибки', () => {
    expect(saveNotificationRuleSchema.parse(rule({ offlineMinutes: 30 })).offlineMinutes).toBe(5);
    expect(
      saveNotificationRuleSchema.parse(rule({ triggers: ['deviceOffline'], offlineMinutes: 30 })).offlineMinutes,
    ).toBe(30);
    expect(saveNotificationRuleSchema.parse(rule({ triggers: ['deviceOffline'] })).offlineMinutes).toBe(5);
    expect(errorPaths(rule({ triggers: ['deviceOffline'], offlineMinutes: 1441 }))).toEqual(['offlineMinutes']);
  });

  it('хотя бы один триггер из каталога и хотя бы один получатель', () => {
    expect(errorPaths(rule({ triggers: [] }))).toEqual(['triggers']);
    expect(errorPaths(rule({ triggers: ['fire' as never] }))).toEqual(['triggers.0']);
    expect(errorPaths(rule({ recipientIds: [] }))).toEqual(['recipientIds']);
  });

  it('списки — не больше 100, повторы схлопываются', () => {
    const many = Array.from({ length: 101 }, (_, index) => index + 1);
    expect(errorPaths(rule({ territoryIds: many }))).toEqual(['territoryIds']);
    const parsed = saveNotificationRuleSchema.parse(
      rule({ triggers: ['arrival', 'arrival'], personaIds: [PERSONA, PERSONA], recipientIds: [RECIPIENT, RECIPIENT] }),
    );
    expect(parsed.triggers).toEqual(['arrival']);
    expect(parsed.personaIds).toEqual([PERSONA]);
    expect(parsed.recipientIds).toEqual([RECIPIENT]);
  });

  it('по умолчанию: включено, без кадра, всегда активно', () => {
    const parsed = saveNotificationRuleSchema.parse(rule());
    expect(parsed).toMatchObject({ enabled: true, attachPhoto: false, activeScheduleId: null, offlineMinutes: 5 });
  });

  it('почта по умолчанию: сразу, если все события — тревоги, иначе сводкой 5 минут', () => {
    expect(saveNotificationRuleSchema.parse(rule())).toMatchObject({ emailMode: 'digest', emailDigestMinutes: 5 });
    expect(saveNotificationRuleSchema.parse(rule({ triggers: ['doorAlarm', 'unknownPerson', 'deviceTamper'] }))).toMatchObject({
      emailMode: 'immediate',
    });
    expect(saveNotificationRuleSchema.parse(rule({ triggers: ['emergency'] })).emailMode).toBe('immediate');
    expect(saveNotificationRuleSchema.parse(rule({ triggers: ['deviceOffline'] })).emailMode).toBe('digest');
    // Выбор оператора сильнее умолчания.
    expect(saveNotificationRuleSchema.parse(rule({ triggers: ['doorAlarm'], emailMode: 'digest' })).emailMode).toBe('digest');
  });

  it('сводка — только раз в 5, 15 или 60 минут', () => {
    expect(saveNotificationRuleSchema.parse(rule({ emailDigestMinutes: 15 })).emailDigestMinutes).toBe(15);
    expect(errorPaths(rule({ emailDigestMinutes: 10 as 5 }))).toEqual(['emailDigestMinutes']);
    expect(errorPaths(rule({ emailMode: 'weekly' as 'digest' }))).toEqual(['emailMode']);
  });
});
