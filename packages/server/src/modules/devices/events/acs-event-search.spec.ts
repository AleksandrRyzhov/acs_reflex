import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { newestCond, parseAcsEventPage, rawSerialNo, searchBody, serialRangeCond, sinceCond } from './acs-event-search';

const RECON = join(import.meta.dir, '../../../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40');
const recon = (name: string): unknown => JSON.parse(readFileSync(join(RECON, name), 'utf8'));

describe('AcsEvent: условия поиска и страница', () => {
  it('поиск по номеру — major/minor 0 и beginSerialNo только в паре с endSerialNo (recon В4)', () => {
    const body = JSON.parse(searchBody('s-1', 30, serialRangeCond(1114n, 30)));
    expect(body).toEqual({
      AcsEventCond: {
        searchID: 's-1',
        searchResultPosition: 30,
        major: 0,
        minor: 0,
        beginSerialNo: 1114,
        endSerialNo: 3_000_000_000,
        maxResults: 30,
      },
    });
  });

  it('последние события — timeReverseOrder; «с момента» — startTime/endTime в UTC со смещением', () => {
    expect(newestCond(30)).toEqual({ major: 0, minor: 0, timeReverseOrder: true, maxResults: 30 });
    const cond = sinceCond(new Date('2026-09-29T08:15:30.700Z'), 30);
    expect(cond.startTime).toBe('2026-09-29T08:15:30+00:00');
    expect(cond.endTime).toBe('2037-12-31T23:59:59+00:00');
  });

  it('страница из образца разведки: MORE, 30 элементов, номера читаются', () => {
    const page = parseAcsEventPage(recon('behavior/acsEvent-beginSerialNo-endMax.json'))!;
    expect(page.more).toBe(true);
    expect(page.totalMatches).toBe(41);
    expect(page.items).toHaveLength(30);
    expect(rawSerialNo(page.items[0])).toBe(1113n);
  });

  it('NO MATCH без InfoList — пустая завершённая страница; не AcsEvent — null', () => {
    expect(parseAcsEventPage({ AcsEvent: { searchID: 'x', totalMatches: 0, responseStatusStrg: 'NO MATCH', numOfMatches: 0 } })).toEqual({
      more: false,
      totalMatches: 0,
      items: [],
    });
    expect(parseAcsEventPage({ statusCode: 1 })).toBeNull();
    expect(parseAcsEventPage('text')).toBeNull();
  });

  it('MORE с пустой страницей завершает поиск — иначе цикл без конца', () => {
    expect(parseAcsEventPage({ AcsEvent: { responseStatusStrg: 'MORE', InfoList: [] } })?.more).toBe(false);
  });

  it('rawSerialNo: число или строка цифр ≥ 1, остальное — null', () => {
    expect(rawSerialNo({ serialNo: 7 })).toBe(7n);
    expect(rawSerialNo({ serialNo: '8' })).toBe(8n);
    expect(rawSerialNo({ serialNo: 0 })).toBeNull();
    expect(rawSerialNo({ serialNo: -1 })).toBeNull();
    expect(rawSerialNo({ serialNo: 1.5 })).toBeNull();
    expect(rawSerialNo(null)).toBeNull();
  });
});
