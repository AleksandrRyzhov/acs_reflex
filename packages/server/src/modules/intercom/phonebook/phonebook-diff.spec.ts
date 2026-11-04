import { describe, expect, it } from 'bun:test';
import { diffPhonebook, parsePhoneSearch, phonebookHash, readPhoneNumbers, type TerminalPhonebookRecord } from './phonebook-diff';

const onTerminal = (id: string, roomNo: string, phones: string[]): TerminalPhonebookRecord => ({ id, roomNo, phoneNumbers: phones });

describe('сверка справочника номеров', () => {
  it('порядок телефонов и регистр поля не дают лишней записи', () => {
    const desired = [{ roomNo: '5', phoneNumbers: ['6', '5'] }];
    const fromSearch = parsePhoneSearch({
      PhoneSearchResult: {
        responseStatusStrg: 'OK',
        PhoneNumberRecords: [{ id: '10010110005', roomNo: '5', phoneNumbers: [{ phoneNumber: '5' }, { phoneNumber: '6' }] }],
      },
    });
    const fromPutShape = [{ id: '10010110005', roomNo: '5', phoneNumbers: readPhoneNumbers({ PhoneNumbers: [{ phoneNumber: '6' }, { phoneNumber: '5' }] }) }];

    expect(phonebookHash(desired)).toBe(phonebookHash([{ roomNo: '5', phoneNumbers: ['5', '6'] }]));
    expect(diffPhonebook(desired, fromSearch.records)).toEqual({ create: [], update: [], remove: [] });
    expect(diffPhonebook(desired, fromPutShape)).toEqual({ create: [], update: [], remove: [] });
  });

  it('нет записи — создать, чужая и вторая копия комнаты — удалить, другие телефоны — заменить', () => {
    const desired = [
      { roomNo: '5', phoneNumbers: ['5'] },
      { roomNo: '7', phoneNumbers: ['7'] },
    ];
    const actual = [
      onTerminal('a', '5', ['9']),
      onTerminal('a2', '5', ['5']),
      onTerminal('b', '8', ['8']),
    ];

    expect(diffPhonebook(desired, actual)).toEqual({
      create: [{ roomNo: '7', phoneNumbers: ['7'] }],
      update: [{ id: 'a', record: { roomNo: '5', phoneNumbers: ['5'] } }],
      remove: ['a2', 'b'],
    });
  });

  it('пустой поиск — без записей', () => {
    expect(parsePhoneSearch({ PhoneSearchResult: { responseStatusStrg: 'NO MATCH', numOfMatches: 0 } })).toEqual({
      status: 'NO MATCH',
      records: [],
    });
  });
});
