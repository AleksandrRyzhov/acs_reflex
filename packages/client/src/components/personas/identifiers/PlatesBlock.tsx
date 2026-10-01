import { PERSONA_PLATE_LIMIT, UI_MESSAGES, assignPlateSchema, type PersonaDetail } from '@reflex/shared';
import { personasApi } from '../../../api/personas';
import { formatDate } from '../../../lib/format';
import { IconCar } from '../../icons';
import { AssignableList } from './AssignableList';

const T = UI_MESSAGES.personaIdentifiers;

/**
 * Автономера сотрудника (шаг 69). Показывается номер как его ввели
 * (`originalNumber`); если нормальная форма другая — она мелко под ним:
 * поиск идёт по ней, и оператор должен это видеть.
 */
export function PlatesBlock({ persona }: { persona: PersonaDetail }) {
  return (
    <AssignableList
      icon={<IconCar size={16} />}
      title={T.platesTitle}
      limit={PERSONA_PLATE_LIMIT}
      schema={assignPlateSchema}
      items={persona.plates.map((plate) => ({
        id: plate.id,
        number: plate.originalNumber,
        details: [
          ...(plate.number !== plate.originalNumber ? [T.plateInSystem(plate.number)] : []),
          T.plateAddedAt(formatDate(plate.createdAt)),
        ],
      }))}
      texts={{
        placeholder: T.platePlaceholder,
        empty: T.platesEmpty,
        limitHint: T.platesLimitHint(PERSONA_PLATE_LIMIT),
        revoke: T.revokePlate,
        confirmRevokeTitle: T.confirmRevokePlateTitle,
        confirmRevokeMessage: T.confirmRevokePlateMessage,
        assigned: T.plateAssigned,
        revoked: T.plateRevoked,
      }}
      assign={(dto) => personasApi.assignPlate(persona.id, dto)}
      revoke={(plateId) => personasApi.revokePlate(persona.id, plateId)}
    />
  );
}
