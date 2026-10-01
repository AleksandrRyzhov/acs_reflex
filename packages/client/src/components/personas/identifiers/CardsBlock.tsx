import { PERSONA_CARD_LIMIT, UI_MESSAGES, assignCardSchema, type PersonaDetail } from '@reflex/shared';
import { useState } from 'react';
import { personasApi } from '../../../api/personas';
import { formatDate } from '../../../lib/format';
import { GatedButton } from '../../common/GatedButton';
import { IconCreditCard } from '../../icons';
import { AssignableList } from './AssignableList';
import { CaptureCardModal } from './TerminalCapture';

const T = UI_MESSAGES.personaIdentifiers;

/** Карты доступа сотрудника (шаг 69): выдача, отзыв, лимит 5; номер можно считать терминалом (шаг 124). */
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
      fillAction={(fill) => <CaptureCardAction fill={fill} />}
    />
  );
}

function CaptureCardAction({ fill }: { fill: (cardNo: string) => void }) {
  const [opened, setOpened] = useState(false);
  return (
    <>
      <GatedButton permission="personas.update" variant="subtle" size="compact-sm" mt="xs" onClick={() => setOpened(true)}>
        {UI_MESSAGES.terminalCapture.cardAction}
      </GatedButton>
      <CaptureCardModal opened={opened} onClose={() => setOpened(false)} onPick={fill} />
    </>
  );
}
