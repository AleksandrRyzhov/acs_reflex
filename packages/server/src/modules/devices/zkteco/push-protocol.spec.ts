import { describe, expect, it } from 'bun:test';
import {
  buildInitOptions,
  dataDelete,
  dataUpdate,
  formatPushCommand,
  parseCommandResult,
  parsePushRecords,
} from './push-protocol';

describe('ZKTeco push-protocol', () => {
  it('buildInitOptions: registry=ok и SessionID', () => {
    const body = buildInitOptions({ registryCode: 'abc', sessionId: 'sess1', requestDelaySec: 2 });
    expect(body).toContain('registry=ok');
    expect(body).toContain('RegistryCode=abc');
    expect(body).toContain('SessionID=sess1');
    expect(body).toContain('RequestDelay=2');
  });

  it('formatPushCommand / dataUpdate / dataDelete', () => {
    expect(formatPushCommand(12, dataUpdate('user', { Pin: '1', Name: 'Иванов' }))).toBe(
      'C:12:DATA UPDATE user Pin=1\tName=Иванов',
    );
    expect(dataDelete('user', 'Pin=1')).toBe('DATA DELETE user Pin=1');
  });

  it('parsePushRecords: rtlog строка', () => {
    const rows = parsePushRecords('time=2017-01-10 11:49:32\tpin=7\tcardno=0\teventaddr=1\tevent=0\tinoutstatus=0\tverifytype=15\tindex=21');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ pin: '7', event: '0', verifytype: '15', index: '21' });
  });

  it('parseCommandResult', () => {
    expect(parseCommandResult('ID=295&return=0&CMD=DATA')).toEqual({ id: 295, returnCode: 0, cmd: 'DATA' });
    expect(parseCommandResult('broken')).toBeNull();
  });
});
