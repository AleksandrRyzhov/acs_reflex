import { ActionIcon, Button, Group, Menu, Progress, Stack, Text, TextInput, Tooltip } from '@mantine/core';
import { UI_MESSAGES, MAX_INTERVALS_PER_DAY, MINUTES_PER_DAY, formatTimeOfDay, parseTimeOfDay } from '@reflex/shared';
import { WEEKDAY_LABEL_INDEX, type FormInterval, type Weekday } from './form-state';

export interface DayRowInterval extends FormInterval {
  /** Ошибки полей, уже разложенные по этому интервалу (клиент + сервер). */
  startError?: string;
  endError?: string;
  /** Интервал участвует в пересечении — полоса подсвечивает секцию красным. */
  overlaps?: boolean;
}

export interface DayRowProps {
  weekday: Weekday;
  intervals: readonly DayRowInterval[];
  disabled?: boolean;
  onChange: (intervals: FormInterval[]) => void;
  onCopyToWeekdays: () => void;
  onCopyToAllDays: () => void;
}

/** Строка одного дня недели в редакторе расписания (шаг 53). */
export function DayRow({
  weekday,
  intervals,
  disabled,
  onChange,
  onCopyToWeekdays,
  onCopyToAllDays,
}: DayRowProps) {
  const atLimit = intervals.length >= MAX_INTERVALS_PER_DAY;

  function updateInterval(index: number, patch: Partial<FormInterval>) {
    onChange(intervals.map((interval, i) => (i === index ? { ...interval, ...patch } : interval)));
  }

  function normalizeOnBlur(index: number, field: 'start' | 'end', value: string) {
    const minutes = parseTimeOfDay(value);
    if (minutes !== null) {
      updateInterval(index, { [field]: formatTimeOfDay(minutes) });
    }
  }

  function removeInterval(index: number) {
    onChange(intervals.filter((_, i) => i !== index));
  }

  function addInterval() {
    onChange([...intervals, { key: crypto.randomUUID(), start: '', end: '' }]);
  }

  function clearDay() {
    onChange([]);
  }

  return (
    <Stack gap={4}>
      <Group justify="space-between" wrap="nowrap">
        <Text fw={500} w={110}>
          {UI_MESSAGES.weekdays.full[WEEKDAY_LABEL_INDEX[weekday]]}
        </Text>

        <Progress.Root size={20} style={{ flex: 1 }}>
          {intervals.map((interval, index) => {
            const startMinute = parseTimeOfDay(interval.start);
            const endMinute = parseTimeOfDay(interval.end);
            if (startMinute === null || endMinute === null || startMinute >= endMinute) return null;
            return (
              <Progress.Section
                key={interval.key}
                value={((endMinute - startMinute) / MINUTES_PER_DAY) * 100}
                color={interval.overlaps ? 'red' : 'brand'}
              />
            );
          })}
        </Progress.Root>

        <Menu position="bottom-end" disabled={disabled}>
          <Menu.Target>
            <ActionIcon variant="subtle" disabled={disabled} aria-label={UI_MESSAGES.schedules.dayMenu}>
              ⋮
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item onClick={onCopyToWeekdays}>{UI_MESSAGES.schedules.copyToWeekdays}</Menu.Item>
            <Menu.Item onClick={onCopyToAllDays}>{UI_MESSAGES.schedules.copyToAllDays}</Menu.Item>
            <Menu.Item color="red" onClick={clearDay}>
              {UI_MESSAGES.schedules.clearDay}
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </Group>

      <Stack gap={4} pl={126}>
        {intervals.map((interval, index) => (
          <Group key={interval.key} gap="xs" wrap="nowrap">
            <TextInput
              size="xs"
              w={90}
              placeholder={UI_MESSAGES.schedules.timePlaceholder}
              maxLength={5}
              disabled={disabled}
              value={interval.start}
              error={interval.startError}
              onChange={(event) => updateInterval(index, { start: event.currentTarget.value })}
              onBlur={(event) => normalizeOnBlur(index, 'start', event.currentTarget.value)}
            />
            <Text size="sm">–</Text>
            <TextInput
              size="xs"
              w={90}
              placeholder={UI_MESSAGES.schedules.timePlaceholder}
              maxLength={5}
              disabled={disabled}
              value={interval.end}
              error={interval.endError}
              onChange={(event) => updateInterval(index, { end: event.currentTarget.value })}
              onBlur={(event) => normalizeOnBlur(index, 'end', event.currentTarget.value)}
            />
            {!disabled && (
              <ActionIcon
                variant="subtle"
                color="red"
                aria-label={UI_MESSAGES.schedules.removeInterval}
                onClick={() => removeInterval(index)}
              >
                ✕
              </ActionIcon>
            )}
          </Group>
        ))}

        {!disabled && (
          <Tooltip
            label={UI_MESSAGES.schedules.maxIntervalsReached(MAX_INTERVALS_PER_DAY)}
            disabled={!atLimit}
          >
            <Button
              variant="subtle"
              size="compact-xs"
              w="fit-content"
              disabled={atLimit}
              onClick={addInterval}
            >
              {UI_MESSAGES.schedules.addInterval}
            </Button>
          </Tooltip>
        )}
      </Stack>
    </Stack>
  );
}
