import { Badge, Group, NumberInput, Switch, Table, Text, TextInput } from '@mantine/core';
import { TimeInput } from '@mantine/dates';
import type { UseFormReturnType } from '@mantine/form';
import { MINUTES_PER_DAY, UI_MESSAGES } from '@reflex/shared';
import { endsNextDay, shiftDuration, type WorkScheduleFormValues } from './schedule-form';

const T = UI_MESSAGES.workTime;

export interface DaysTableProps {
  form: UseFormReturnType<WorkScheduleFormValues>;
  readOnly: boolean;
}

/**
 * Дни графика (шаг 151): строка на день недели или день цикла. У выходного
 * поля скрыты через `visibility`, а не убраны: высота строки та же, таблица
 * не прыгает от переключателя.
 */
export function DaysTable({ form, readOnly }: DaysTableProps) {
  const flexible = form.values.kind === 'flexible';
  const cycle = form.values.kind === 'cycle';

  return (
    <Table.ScrollContainer minWidth={flexible ? 340 : 520} type="native">
      <Table withRowBorders={false} verticalSpacing={6} horizontalSpacing="xs" className="rx-wt-days">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{T.columnDay}</Table.Th>
            <Table.Th>{T.columnWorking}</Table.Th>
            {flexible ? (
              <Table.Th>{T.columnNorm}</Table.Th>
            ) : (
              <>
                <Table.Th>{T.columnStart}</Table.Th>
                <Table.Th>{T.columnEnd}</Table.Th>
              </>
            )}
            <Table.Th>{T.columnBreak}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {form.values.days.map((day, index) => {
            const label = cycle ? T.cycleDay(index + 1) : UI_MESSAGES.weekdays.short[index]!;
            const fieldClass = day.isWorking ? undefined : 'rx-wt-off-field';
            const duration = shiftDuration(day.start, day.end);
            return (
              <Table.Tr key={index}>
                <Table.Td>
                  <Text size="sm" fw={500} style={{ whiteSpace: 'nowrap' }}>
                    {label}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Switch
                    aria-label={T.workingSwitch(label)}
                    disabled={readOnly}
                    {...form.getInputProps(`days.${index}.isWorking`, { type: 'checkbox' })}
                  />
                </Table.Td>
                {flexible ? (
                  <Table.Td className={fieldClass}>
                    <TextInput w={96} disabled={readOnly} aria-label={T.columnNorm} {...form.getInputProps(`days.${index}.norm`)} />
                  </Table.Td>
                ) : (
                  <>
                    <Table.Td className={fieldClass}>
                      <TimeInput w={96} disabled={readOnly} aria-label={T.columnStart} {...form.getInputProps(`days.${index}.start`)} />
                    </Table.Td>
                    <Table.Td className={fieldClass}>
                      <Group gap="xs" wrap="nowrap">
                        <TimeInput w={96} disabled={readOnly} aria-label={T.columnEnd} {...form.getInputProps(`days.${index}.end`)} />
                        {/* Ширину колонки задаёт самая длинная строка — бейдж в одной строке не сдвигает другие. */}
                        <Group gap={6} wrap="nowrap">
                          {endsNextDay(day.start, day.end) && (
                            <Badge color="orange" size="sm">
                              {T.nextDay}
                            </Badge>
                          )}
                          {duration !== null && duration <= MINUTES_PER_DAY && (
                            <Text size="xs" c="dimmed">
                              {T.duration(duration)}
                            </Text>
                          )}
                        </Group>
                      </Group>
                    </Table.Td>
                  </>
                )}
                <Table.Td className={fieldClass}>
                  <NumberInput
                    w={72}
                    hideControls
                    min={0}
                    max={MINUTES_PER_DAY}
                    allowDecimal={false}
                    disabled={readOnly}
                    aria-label={T.columnBreak}
                    {...form.getInputProps(`days.${index}.breakMinutes`)}
                  />
                </Table.Td>
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}
