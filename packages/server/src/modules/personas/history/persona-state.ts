import type { PersonaGender, SavePersonaDto } from '@reflex/shared';
import { personaValidity, type PersonaWithReferences } from '../personas.repository';

/** Поля сотрудника «как в БД»: ссылки — id, даты срока — 'ГГГГ-ММ-ДД'. */
export interface PersonaState {
  lastName: string;
  firstName: string;
  middleName: string | null;
  gender: PersonaGender;
  personnelNumber: string | null;
  departmentId: string;
  positionId: string | null;
  accessGroupId: string;
  phone: string | null;
  email: string | null;
  telegram: string | null;
  note: string | null;
  validFrom: string | null;
  validUntil: string | null;
}

/** Из записи репозитория; даты — через personaValidity. */
export function personaState(persona: PersonaWithReferences): PersonaState {
  const validity = personaValidity(persona);
  return {
    lastName: persona.lastName,
    firstName: persona.firstName,
    middleName: persona.middleName,
    gender: persona.gender as PersonaGender,
    personnelNumber: persona.personnelNumber,
    departmentId: persona.departmentId,
    positionId: persona.positionId,
    accessGroupId: persona.accessGroupId,
    phone: persona.phone,
    email: persona.email,
    telegram: persona.telegram,
    note: persona.note,
    validFrom: validity.validFrom,
    validUntil: validity.validUntil,
  };
}

/** Из формы: savePersonaSchema уже превратила пустые строки в null. */
export function stateFromDto(dto: SavePersonaDto): PersonaState {
  return {
    lastName: dto.lastName,
    firstName: dto.firstName,
    middleName: dto.middleName,
    gender: dto.gender,
    personnelNumber: dto.personnelNumber,
    departmentId: dto.departmentId,
    positionId: dto.positionId,
    accessGroupId: dto.accessGroupId,
    phone: dto.phone,
    email: dto.email,
    telegram: dto.telegram,
    note: dto.note,
    validFrom: dto.validFrom,
    validUntil: dto.validUntil,
  };
}
