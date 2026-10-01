import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isSuccessStatus, jsonResponseStatus, xmlResponseStatus } from './response-status';
import { parseXml } from './xml';

const RECON = new URL('../../../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40/', import.meta.url);
const sample = (path: string) => readFileSync(fileURLToPath(new URL(path, RECON)));
const xmlSample = (path: string) => xmlResponseStatus(parseXml(sample(path)));
const jsonSample = (path: string) => jsonResponseStatus(JSON.parse(sample(path).toString('utf8')));

describe('XML (recon samples)', () => {
  test('OK under the hikvision.com namespace', () => {
    const status = xmlSample('write/door-full-same.xml');
    expect(status).toEqual({ statusCode: 1, subStatusCode: 'ok', errorCode: undefined, errorMsg: undefined });
    expect(isSuccessStatus(status!)).toBe(true);
  });

  test('captureTimeout: errorCode and a field-like errorMsg', () => {
    expect(xmlSample('capture/face-response.xml')).toEqual({
      statusCode: 3,
      subStatusCode: 'captureTimeout',
      errorCode: 805330944,
      errorMsg: 'cancelFlag',
    });
  });

  test('notSupport and MessageParametersLack', () => {
    expect(xmlSample('faces/fdlib.alt.xml')?.subStatusCode).toBe('notSupport');
    const lack = xmlSample('stream/subscribe-response.xml');
    expect(lack?.statusCode).toBe(6);
    expect(lack?.errorMsg).toBe('type');
    expect(isSuccessStatus(lack!)).toBe(false);
  });

  test('a document with another root carries no status', () => {
    expect(xmlSample('system/time.xml')).toBeNull();
    expect(xmlSample('write/door-after-partial.xml')).toBeNull();
  });

  test('prefixed root, whitespace around values', () => {
    const root = parseXml(
      '<h:ResponseStatus xmlns:h="urn:h"><h:statusCode> 7 </h:statusCode><h:subStatusCode> rebootRequired </h:subStatusCode></h:ResponseStatus>',
    );
    const status = xmlResponseStatus(root);
    expect(status?.statusCode).toBe(7);
    expect(status?.subStatusCode).toBe('rebootRequired');
    expect(isSuccessStatus(status!)).toBe(true);
  });

  test('without a numeric statusCode it is not a status', () => {
    expect(xmlResponseStatus(parseXml('<ResponseStatus><statusCode>x</statusCode></ResponseStatus>'))).toBeNull();
    expect(xmlResponseStatus(parseXml('<ResponseStatus/>'))).toBeNull();
  });
});

describe('JSON (recon samples)', () => {
  test('OK', () => {
    expect(isSuccessStatus(jsonSample('write/weekPlan-128-full.json')!)).toBe(true);
  });

  test('badJsonContent: the free-text errorMsg is dropped', () => {
    expect(jsonSample('write/user-employeeNo-hyphen.json')).toEqual({
      statusCode: 6,
      subStatusCode: 'badJsonContent',
      errorCode: 1610612759,
      errorMsg: undefined,
    });
  });

  test('beyondARGSRangeLimit keeps the field name', () => {
    expect(jsonSample('write/template-1024-cyr32.json')?.errorMsg).toBe('templateName');
  });

  test('a search result carries no status', () => {
    expect(jsonSample('behavior/acsEvent-page1.json')).toBeNull();
    expect(jsonResponseStatus([1, 2])).toBeNull();
    expect(jsonResponseStatus(null)).toBeNull();
  });
});

test('batch status 8 is a success only as allSuccess', () => {
  const batch = (subStatusCode: string) => ({ statusCode: 8, subStatusCode, errorCode: undefined, errorMsg: undefined });
  expect(isSuccessStatus(batch('allSuccess'))).toBe(true);
  expect(isSuccessStatus(batch('partSuccess'))).toBe(false);
});

test('subStatusCode — только код-идентификатор: эхо запроса или цифры не проходят (шаг 125)', () => {
  expect(jsonResponseStatus({ statusCode: 6, subStatusCode: 'badJsonContent' })?.subStatusCode).toBe('badJsonContent');
  expect(jsonResponseStatus({ statusCode: 6, subStatusCode: '{"UserInfo":{"password":"1234"}}' })?.subStatusCode).toBeUndefined();
  expect(jsonResponseStatus({ statusCode: 6, subStatusCode: '1234' })?.subStatusCode).toBeUndefined();
  const xml = parseXml('<ResponseStatus><statusCode>4</statusCode><subStatusCode>name: Иванов</subStatusCode></ResponseStatus>');
  expect(xmlResponseStatus(xml)?.subStatusCode).toBeUndefined();
});
