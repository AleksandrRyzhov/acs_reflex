import { describe, expect, it } from 'bun:test';
import { ALL_EVENT_TYPES, EVENT_CATALOG, isTransientEventType } from './catalog';
import { LIVE_NOTICE_EXCLUDED, liveSectionsOf } from './live-sections';

describe('разделы уведомлений (шаг 196)', () => {
  it('каждое действие оператора, кроме входа и действий без изменений, уведомляет хотя бы в одном разделе', () => {
    for (const type of ALL_EVENT_TYPES) {
      if (isTransientEventType(type) || EVENT_CATALOG[type].group === 'auth' || LIVE_NOTICE_EXCLUDED.has(type)) continue;
      expect(liveSectionsOf(type).length, type).toBeGreaterThan(0);
    }
  });

  it('транзитные сигналы и входы в систему — ни в одном разделе', () => {
    for (const type of ALL_EVENT_TYPES) {
      if (!isTransientEventType(type) && EVENT_CATALOG[type].group !== 'auth') continue;
      expect(liveSectionsOf(type), type).toEqual([]);
    }
  });

  it('изменение сотрудника — в разделе сотрудников', () => {
    expect(liveSectionsOf('persona.updated')).toEqual(['personas']);
    expect(liveSectionsOf('accessGroup.deleted')).toEqual(['accessGroups']);
  });

  it('выгрузка отчёта — чтение, а не изменение: без уведомления', () => {
    expect(liveSectionsOf('report.exported')).toEqual([]);
  });

  it('видео и разговор через терминал — тоже без уведомления (шаги 175, 176)', () => {
    expect(liveSectionsOf('intercom.videoOpened')).toEqual([]);
    expect(liveSectionsOf('intercom.talkStarted')).toEqual([]);
    expect(liveSectionsOf('intercom.talkEnded')).toEqual([]);
  });
});
