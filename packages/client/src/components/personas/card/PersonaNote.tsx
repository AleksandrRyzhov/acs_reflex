import { Spoiler, Text } from '@mantine/core';
import { UI_MESSAGES, type PersonaDetail } from '@reflex/shared';
import { SectionCard } from '../../common/SectionCard';
import { IconNote } from '../../icons';

const T = UI_MESSAGES.personaCard;

/** Четыре строки size="sm" (14px × 1.55): длиннее — свёрнуто, блок не растёт от длины текста. */
const NOTE_MAX_HEIGHT = 88;

/** Примечание сотрудника (до 1000 символов): переносы строк как ввели, длинное — под «Показать полностью». */
export function PersonaNote({ persona }: { persona: PersonaDetail }) {
  return (
    <SectionCard title={T.note} icon={<IconNote size={16} />}>
      {persona.note === null ? (
        <Text size="sm" c="dimmed">
          {T.noteEmpty}
        </Text>
      ) : (
        <Spoiler maxHeight={NOTE_MAX_HEIGHT} showLabel={T.noteShowMore} hideLabel={T.noteShowLess}>
          <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {persona.note}
          </Text>
        </Spoiler>
      )}
    </SectionCard>
  );
}
