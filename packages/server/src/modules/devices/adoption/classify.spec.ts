import { describe, expect, test } from 'bun:test';
import type { TerminalPerson } from '../../personas/personas.repository';
import { classifyTerminalPeople, terminalNoOf } from './classify';

/** The limit of F-KD-3323PMC (`UserInfo.name@max`, recon В8): 64 Cyrillic letters. */
const PROFILE = { nameMaxBytes: 128 };

const person = (terminalNo: number, fields: Partial<TerminalPerson> = {}): TerminalPerson => ({
  id: `persona-${terminalNo}`,
  terminalNo,
  lastName: 'Иванов',
  firstName: 'Иван',
  middleName: 'Иванович',
  admitted: true,
  ...fields,
});

const classify = (users: Array<[string, string]>, people: TerminalPerson[], profile = PROFILE) =>
  classifyTerminalPeople(
    users.map(([employeeNo, name]) => ({ employeeNo, name })),
    people,
    profile,
  );

/** Step 221: who of the terminal's people the adoption may keep (ADR-0044, п. 11). */
describe('classifyTerminalPeople', () => {
  test('свой: номер — terminal_no сотрудника этой двери, ФИО — как записала бы система', () => {
    const result = classify([['12', 'Иванов Иван Иванович']], [person(12)]);
    expect(result).toEqual({ own: [{ employeeNo: '12', personaId: 'persona-12' }], leaving: [], ownElsewhere: 0, strangers: 0 });
  });

  test('номер наш, имя другое — чужой: в чужой нумерации он прошёл бы под именем нашего сотрудника', () => {
    const result = classify([['12', 'Петров Пётр']], [person(12)]);
    expect(result).toEqual({ own: [], leaving: ['12'], ownElsewhere: 0, strangers: 1 });
  });

  test('длинное ФИО обрезано по лимиту терминала так же, как при записи, — свой', () => {
    const long = person(40, { lastName: 'Константинопольский-Гогенцоллерн', firstName: 'Александр', middleName: 'Вольдемарович' });
    // 2 bytes a letter: the full name does not fit 64 bytes, the system writes «Фамилия А.В.».
    const result = classify([['40', 'Константинопольский-Гогенцоллерн А.В.']], [long], { nameMaxBytes: 80 });
    expect(result.own).toEqual([{ employeeNo: '40', personaId: 'persona-40' }]);
    // The full name is not what the system would write on this terminal.
    expect(classify([['40', 'Константинопольский-Гогенцоллерн Александр Вольдемарович']], [long], { nameMaxBytes: 80 }).strangers).toBe(1);
  });

  test('эта дверь сотрудника не пускает — «наш, но не сюда», удаляется', () => {
    const result = classify([['12', 'Иванов Иван Иванович']], [person(12, { admitted: false })]);
    expect(result).toEqual({ own: [], leaving: ['12'], ownElsewhere: 1, strangers: 0 });
  });

  test('удалённый сотрудник — тоже «наш, но не сюда»', () => {
    // A deleted one is never admitted (`findTerminalPeopleIncludingDeleted`).
    const result = classify([['13', 'Иванов Иван Иванович']], [person(13, { admitted: false })]);
    expect(result.ownElsewhere).toBe(1);
    expect(result.leaving).toEqual(['13']);
  });

  test('чужой номер — ни одного сотрудника с таким номером, или номер не наш по форме', () => {
    const result = classify(
      [
        ['999', 'Иванов Иван Иванович'],
        ['A77', 'Иванов Иван Иванович'],
        ['012', 'Иванов Иван Иванович'],
      ],
      [person(12)],
    );
    expect(result).toEqual({ own: [], leaving: ['999', 'A77', '012'], ownElsewhere: 0, strangers: 3 });
  });

  test('номер терминала: только запись String(terminal_no) в пределах INTEGER', () => {
    expect(terminalNoOf('1')).toBe(1);
    expect(terminalNoOf('2147483647')).toBe(2_147_483_647);
    expect(terminalNoOf('2147483648')).toBeNull();
    expect(terminalNoOf('0')).toBeNull();
    expect(terminalNoOf('07')).toBeNull();
    expect(terminalNoOf('A1')).toBeNull();
  });
});
