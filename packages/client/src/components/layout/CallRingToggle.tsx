import { ActionIcon, Tooltip } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { intercomApi } from '../../api/intercom';
import { isCallRingEnabled, playCallRingOnce, setCallRingEnabled } from '../../lib/call-ring';
import { queryKeys } from '../../lib/query-keys';
import { IconPhone, IconPhoneOff } from '../icons';

const T = UI_MESSAGES.intercom.calls;

/**
 * Выключатель звука вызова домофона рядом с колокольчиком тревог (шаг 179,
 * решение заказчика 2026-11-08): свой, а не общий с тревогами, и только у
 * адресатов хотя бы одного номера — остальным звонить некому. Значок —
 * трубка, а не второй колокольчик: два одинаковых значка рядом не различить.
 * Включение сразу проигрывает звонок — слышно, как звучит, и браузер получает жест.
 */
export function CallRingToggle() {
  const numbers = useQuery({ queryKey: queryKeys.intercom.myNumbers, queryFn: intercomApi.myNumbers });
  const [enabled, setEnabled] = useState(isCallRingEnabled);
  if (!numbers.data || numbers.data.length === 0) return null;

  const toggle = () => {
    const next = !enabled;
    setCallRingEnabled(next);
    setEnabled(next);
    if (next) playCallRingOnce();
  };

  return (
    <Tooltip label={enabled ? T.ringSoundOn : T.ringSoundOff}>
      <ActionIcon variant="subtle" color="gray" size="lg" onClick={toggle} aria-label={T.ringSound} aria-pressed={enabled}>
        {enabled ? <IconPhone size={18} /> : <IconPhoneOff size={18} />}
      </ActionIcon>
    </Tooltip>
  );
}
