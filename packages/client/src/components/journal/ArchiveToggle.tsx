import { Alert, Button, Checkbox } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';

const T = UI_MESSAGES.journal;

export interface ArchiveToggleProps {
  /** Задевает ли выбранный период архив (`useArchiveBoundary().reachesArchive`). */
  reachesArchive: boolean | undefined;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

/**
 * «+ архивные события» (ADR-0047, п. 17–18) — в отчётах и в фильтре журнала.
 * Есть только тогда, когда начало периода раньше границы архива: галочка,
 * которая ничего не меняет, только путает. Подсказка честно говорит, что так
 * дольше.
 */
export function ArchiveToggle({ reachesArchive, checked, onChange }: ArchiveToggleProps) {
  if (!reachesArchive) return null;
  return (
    <Checkbox
      label={T.archiveToggle}
      description={T.archiveToggleHint}
      checked={checked}
      onChange={(event) => onChange(event.currentTarget.checked)}
    />
  );
}

/**
 * Период задевает архив, а галочки нет: над результатом — предупреждение тона
 * «внимание» (не ошибка) и кнопка, которая ставит галочку. `boundary` — уже
 * в тексте (`formatArchiveBoundary`).
 */
export function ArchiveSkippedAlert({ boundary, onShow }: { boundary: string; onShow: () => void }) {
  return (
    <Alert variant="light" color="orange" title={T.archiveSkipped(boundary)}>
      <Button variant="subtle" size="compact-sm" onClick={onShow}>
        {T.archiveShow}
      </Button>
    </Alert>
  );
}
