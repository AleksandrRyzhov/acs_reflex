import type { TerminalPerson } from '../../personas/personas.repository';
import type { ListedTerminalUser } from '../driver/access-device-driver';
import type { TerminalPayloadProfile } from '../payload/payload-profile';
import { formatTerminalName } from '../payload/persona-fields';

/** A person the adoption keeps: on the terminal under its number and name, let in by this door. */
export type KeptPerson = { readonly employeeNo: string; readonly personaId: string };

export type TerminalPeopleClasses = {
  readonly own: readonly KeptPerson[];
  /** Numbers to take off at «keep own»: our people this door does not let in, and strangers. */
  readonly leaving: readonly string[];
  readonly ownElsewhere: number;
  readonly strangers: number;
};

/** `employeeNo = String(terminal_no)` (ADR-0018): «012» is nobody's number. */
const TERMINAL_NO = /^[1-9]\d{0,9}$/;

/** The number of an employee `employeeNo` would be — `null` when no `terminal_no` can be it. */
export function terminalNoOf(employeeNo: string): number | null {
  if (!TERMINAL_NO.test(employeeNo)) return null;
  const terminalNo = Number(employeeNo);
  return terminalNo <= 2_147_483_647 ? terminalNo : null;
}

/**
 * People of the terminal in three classes (step 221, ADR-0044, п. 11):
 *
 * - own — the number is the `terminal_no` of an employee this door lets in,
 *   and the name is the one the system would write with this terminal's
 *   limits (`formatTerminalName`, as `buildTerminalUser`);
 * - ownElsewhere — the number and the name of an employee this door does not
 *   let in, or of a deleted one;
 * - strangers — everybody else. A number of ours under another name is a
 *   stranger: in another program's numbering it would let somebody in under
 *   the name of our employee (ADR-0016, п. 8).
 *
 * Pure: `people` are the employees with the numbers of `users`
 * (`findTerminalPeopleIncludingDeleted`), deleted ones included.
 */
export function classifyTerminalPeople(
  users: readonly ListedTerminalUser[],
  people: readonly TerminalPerson[],
  profile: Pick<TerminalPayloadProfile, 'nameMaxBytes'>,
): TerminalPeopleClasses {
  const byNo = new Map(people.map((person) => [person.terminalNo, person]));
  const own: KeptPerson[] = [];
  const leaving: string[] = [];
  let ownElsewhere = 0;
  let strangers = 0;
  for (const user of users) {
    const terminalNo = terminalNoOf(user.employeeNo);
    const person = terminalNo === null ? undefined : byNo.get(terminalNo);
    const named = person !== undefined && formatTerminalName(person, profile.nameMaxBytes) === user.name;
    if (named && person.admitted) {
      own.push({ employeeNo: user.employeeNo, personaId: person.id });
      continue;
    }
    leaving.push(user.employeeNo);
    if (named) ownElsewhere += 1;
    else strangers += 1;
  }
  return { own, leaving, ownElsewhere, strangers };
}
