import { ActionIcon, Tooltip } from '@mantine/core';
import { PERSONA_CARD_LIMIT, UI_MESSAGES, assignCardSchema, type PersonaDetail } from '@reflex/shared';
import { useState } from 'react';
import { personasApi } from '../../../api/personas';
import { formatDate } from '../../../lib/format';
import { IconCreditCard, IconDeviceTablet } from '../../icons';
import { AssignableList } from './AssignableList';
import { CaptureCardModal } from './TerminalCapture';

const T = UI_MESSAGES.personaIdentifiers;

/** Карты доступа сотрудника (шаг 69) — раздел блока «Идентификаторы»: выдача, отзыв, лимит 5; номер можно считать терминалом (шаг 124). */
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

/** «Считать терминалом» — иконкой в строке ввода: строка не растёт, номер подставляется в поле. */
function CaptureCardAction({ fill }: { fill: (cardNo: string) => void }) {
  const [opened, setOpened] = useState(false);
  return (
    <>
      <Tooltip label={UI_MESSAGES.terminalCapture.cardAction} withArrow openDelay={300}>
        <ActionIcon
          variant="subtle"
          color="gray"
          size="md"
          aria-label={UI_MESSAGES.terminalCapture.cardAction}
          onClick={() => setOpened(true)}
        >
          <IconDeviceTablet size={16} />
        </ActionIcon>
      </Tooltip>
      <CaptureCardModal opened={opened} onClose={() => setOpened(false)} onPick={fill} />
    </>
  );
}
