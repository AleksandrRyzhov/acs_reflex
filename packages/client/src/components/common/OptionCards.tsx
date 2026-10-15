import { Checkbox, Group, Radio, SimpleGrid, Stack, Text, Tooltip } from '@mantine/core';
import type { ReactNode } from 'react';

export interface OptionCardsProps<V extends string> {
  /** Без подписи — когда над выбором уже стоит заголовок раздела; тогда `aria-label`. */
  label?: string;
  ariaLabel?: string;
  /** Колонок от ширины `sm`; по умолчанию — все варианты в ряд. */
  cols?: number;
  value: V;
  options: readonly V[];
  title: (option: V) => string;
  description: (option: V) => string;
  onChange: (option: V) => void;
}

/** Выбор из нескольких вариантов, у каждого — название и описание (`rx-option-card`). */
export function OptionCards<V extends string>({
  label,
  ariaLabel,
  cols,
  value,
  options,
  title,
  description,
  onChange,
}: OptionCardsProps<V>) {
  return (
    <Radio.Group label={label} aria-label={ariaLabel} value={value} onChange={(next) => onChange(next as V)}>
      <SimpleGrid cols={{ base: 1, sm: cols ?? options.length }} spacing="sm" mt={label ? 6 : 0}>
        {options.map((option) => (
          <Radio.Card key={option} value={option} className="rx-option-card">
            <Group wrap="nowrap" align="flex-start" gap="sm">
              <Radio.Indicator mt={2} />
              <Stack gap={2}>
                <Text size="sm" fw={600}>
                  {title(option)}
                </Text>
                <Text size="xs" c="dimmed">
                  {description(option)}
                </Text>
              </Stack>
            </Group>
          </Radio.Card>
        ))}
      </SimpleGrid>
    </Radio.Group>
  );
}

export interface OptionCheckCardsProps<V extends string> {
  label?: string;
  value: readonly V[];
  options: readonly V[];
  title: (option: V) => string;
  description: (option: V) => string;
  onChange: (options: V[]) => void;
  /** Почему вариант нельзя выбрать (нет права, не сочетается); `null` — можно. */
  disabledReason?: (option: V) => string | null;
  error?: ReactNode;
}

/**
 * Множественный выбор теми же карточками (`rx-option-card`, шаг 165): события
 * правила рассылки. Неактивная карточка — на месте, причина — в подсказке.
 */
export function OptionCheckCards<V extends string>({
  label,
  value,
  options,
  title,
  description,
  onChange,
  disabledReason,
  error,
}: OptionCheckCardsProps<V>) {
  return (
    <Checkbox.Group label={label} value={[...value]} onChange={(next) => onChange(next as V[])} error={error}>
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm" mt={label ? 6 : 0} mb={error ? 6 : 0}>
        {options.map((option) => {
          const reason = disabledReason?.(option) ?? null;
          const card = (
            <Checkbox.Card value={option} className="rx-option-card" disabled={reason !== null} h="100%">
              <Group wrap="nowrap" align="flex-start" gap="sm">
                <Checkbox.Indicator mt={2} disabled={reason !== null} />
                <Stack gap={2}>
                  <Text size="sm" fw={600}>
                    {title(option)}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {description(option)}
                  </Text>
                </Stack>
              </Group>
            </Checkbox.Card>
          );
          // Подсказка не всплывает над disabled-кнопкой — обёртка (как у GatedButton).
          return reason === null ? (
            <div key={option}>{card}</div>
          ) : (
            <Tooltip key={option} label={reason} multiline maw={280}>
              <div>{card}</div>
            </Tooltip>
          );
        })}
      </SimpleGrid>
    </Checkbox.Group>
  );
}
