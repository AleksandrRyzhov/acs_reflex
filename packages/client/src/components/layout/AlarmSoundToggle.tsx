import { ActionIcon, Tooltip } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useState } from 'react';
import { isAlarmSoundEnabled, playAlarmSound, setAlarmSoundEnabled } from '../../lib/alarm-sound';
import { IconBell, IconBellOff } from '../icons';

/**
 * Выключатель звука тревог в шапке (для тех, кто видит журнал). Включение
 * сразу проигрывает сигнал: оператор слышит, как он звучит, а браузер
 * получает жест пользователя и дальше не глушит звук.
 */
export function AlarmSoundToggle() {
  const [enabled, setEnabled] = useState(isAlarmSoundEnabled);
  const label = enabled ? UI_MESSAGES.header.alarmSoundOn : UI_MESSAGES.header.alarmSoundOff;

  const toggle = () => {
    const next = !enabled;
    setAlarmSoundEnabled(next);
    setEnabled(next);
    if (next) playAlarmSound();
  };

  return (
    <Tooltip label={label}>
      <ActionIcon variant="subtle" color="gray" size="lg" onClick={toggle} aria-label={UI_MESSAGES.header.alarmSound} aria-pressed={enabled}>
        {enabled ? <IconBell size={18} /> : <IconBellOff size={18} />}
      </ActionIcon>
    </Tooltip>
  );
}
