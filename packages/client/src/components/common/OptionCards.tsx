import { Group, Radio, SimpleGrid, Stack, Text } from '@mantine/core';

export interface OptionCardsProps<V extends string> {
  label: string;
  value: V;
  options: readonly V[];
  title: (option: V) => string;
  description: (option: V) => string;
  onChange: (option: V) => void;
}

/** Выбор из нескольких вариантов, у каждого — название и описание (`rx-option-card`). */
export function OptionCards<V extends string>({ label, value, options, title, description, onChange }: OptionCardsProps<V>) {
  return (
    <Radio.Group label={label} value={value} onChange={(next) => onChange(next as V)}>
      <SimpleGrid cols={{ base: 1, sm: options.length }} spacing="sm" mt={6}>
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
