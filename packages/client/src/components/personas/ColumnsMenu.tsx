import { Button, Checkbox, Divider, Menu, Stack } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { PERSONA_COLUMNS, type PersonaColumnId } from './columns';

interface ColumnsMenuProps {
  visible: ReadonlySet<PersonaColumnId>;
  onToggle: (id: PersonaColumnId) => void;
  onReset: () => void;
}

/**
 * Меню выбора видимых колонок списка сотрудников (шаг 61).
 *
 * Порядок пунктов и порядок колонок в таблице всегда берутся из
 * `PERSONA_COLUMNS` — перестановки колонок в плане нет.
 */
export function ColumnsMenu({ visible, onToggle, onReset }: ColumnsMenuProps) {
  return (
    <Menu closeOnItemClick={false} position="bottom-end">
      <Menu.Target>
        <Button variant="default">{UI_MESSAGES.personas.columnsMenu}</Button>
      </Menu.Target>
      <Menu.Dropdown>
        <Stack gap={4} p={4}>
          {PERSONA_COLUMNS.map((column) => (
            <Checkbox
              key={column.id}
              label={column.label}
              checked={visible.has(column.id)}
              disabled={column.required}
              onChange={() => onToggle(column.id)}
            />
          ))}
          <Divider my={4} />
          <Button variant="subtle" size="compact-sm" onClick={onReset}>
            {UI_MESSAGES.personas.columnsReset}
          </Button>
        </Stack>
      </Menu.Dropdown>
    </Menu>
  );
}
