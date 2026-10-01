import { PERSONA_CARD_LIMIT, UI_MESSAGES, assignCardSchema, type PersonaDetail } from '@reflex/shared';
import { personasApi } from '../../../api/personas';
import { formatDate } from '../../../lib/format';
import { IconCreditCard } from '../../icons';
import { AssignableList } from './AssignableList';

const T = UI_MESSAGES.personaIdentifiers;

/** Карты доступа сотрудника (шаг 69): выдача, отзыв, лимит 5. */
export function CardsBlock({ persona }: { persona: PersonaDetail }) {
  return (
    <AssignableList
      icon={<IconCreditCard size={16} />}
      title={T.cardsTitle}
      limit={PERSONA_CARD_LIMIT}
      schema={assignCardSchema}
      items={persona.cards.map((card) => ({
        id: card.id,
        number: card.number,
        details: [T.cardIssuedAt(formatDate(card.createdAt))],
      }))}
      texts={{
        placeholder: T.cardPlaceholder,
        empty: T.cardsEmpty,
        limitHint: T.cardsLimitHint(PERSONA_CARD_LIMIT),
        revoke: T.revokeCard,
        confirmRevokeTitle: T.confirmRevokeCardTitle,
        confirmRevokeMessage: T.confirmRevokeCardMessage,
        assigned: T.cardAssigned,
        revoked: T.cardRevoked,
      }}
      assign={(dto) => personasApi.assignCard(persona.id, dto)}
      revoke={(cardId) => personasApi.revokeCard(persona.id, cardId)}
    />
  );
}
