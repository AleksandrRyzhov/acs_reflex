import { describe, expect, test } from 'bun:test';
import type { SseFrameData } from '@reflex/shared';
import { liveNoticeFor, liveNoticeLink, summarizeActors, type LiveNoticeItem } from './live-notice';
import { sectionForPath } from './current-section';

const OTHER: SseFrameData = {
  ids: { personaId: 'p1' },
  actor: { id: 'u2', name: 'Петров' },
  summary: 'Изменён сотрудник Иванов Иван',
};

describe('правило показа уведомления (шаг 196)', () => {
  test('чужое изменение в разделе открытой вкладки — показывается', () => {
    expect(liveNoticeFor('persona.updated', OTHER, 'personas', 'u1')).toEqual({
      type: 'persona.updated',
      title: 'Изменение сотрудника',
      summary: 'Изменён сотрудник Иванов Иван',
      actor: { id: 'u2', name: 'Петров' },
      ids: { personaId: 'p1' },
    });
  });

  test('своё действие — нет', () => {
    expect(liveNoticeFor('persona.updated', OTHER, 'personas', 'u2')).toBeNull();
  });

  test('досылка по Last-Event-ID — нет', () => {
    expect(liveNoticeFor('persona.updated', { ...OTHER, replayed: true }, 'personas', 'u1')).toBeNull();
  });

  test('системное событие без оператора — нет', () => {
    expect(liveNoticeFor('persona.updated', { ids: { personaId: 'p1' } }, 'personas', 'u1')).toBeNull();
  });

  test('кадр без данных — нет', () => {
    expect(liveNoticeFor('persona.updated', null, 'personas', 'u1')).toBeNull();
  });

  test('событие чужого раздела — нет', () => {
    expect(liveNoticeFor('persona.updated', OTHER, 'positions', 'u1')).toBeNull();
  });

  test('вкладка вне разделов — нет', () => {
    expect(liveNoticeFor('persona.updated', OTHER, null, 'u1')).toBeNull();
  });
});

describe('ссылка уведомления', () => {
  const item = liveNoticeFor('persona.updated', OTHER, 'personas', 'u1') as LiveNoticeItem;

  test('на карточку сотрудника', () => {
    expect(liveNoticeLink(item, '/personas')).toEqual({ kind: 'persona', id: 'p1' });
  });

  test('уже на этой карточке — без ссылки', () => {
    expect(liveNoticeLink(item, '/personas/p1')).toBeNull();
  });

  test('удалённый — без ссылки', () => {
    expect(liveNoticeLink({ ...item, type: 'persona.deleted' }, '/personas')).toBeNull();
  });
});

describe('операторы пачки', () => {
  const by = (name: string) => ({ ...(liveNoticeFor('persona.updated', OTHER, 'personas', 'u1') as LiveNoticeItem), actor: { id: name, name } });

  test('до трёх имён без повторов, остальные числом', () => {
    expect(summarizeActors([by('А'), by('Б'), by('А'), by('В'), by('Г'), by('Д')])).toEqual({ names: ['А', 'Б', 'В'], rest: 2 });
  });
});

describe('раздел по адресу', () => {
  test('вложенные адреса — раздел пункта меню', () => {
    expect(sectionForPath('/personas')).toBe('personas');
    expect(sectionForPath('/personas/abc')).toBe('personas');
    expect(sectionForPath('/work-time/schedules/new')).toBe('workTime');
    expect(sectionForPath('/devices/d1')).toBe('devices');
  });

  test('похожий префикс без косой черты — не раздел', () => {
    expect(sectionForPath('/personasX')).toBeNull();
  });

  test('главная и «Мои сессии» — вне разделов', () => {
    expect(sectionForPath('/')).toBeNull();
    expect(sectionForPath('/sessions')).toBeNull();
  });
});
