import { createTheme } from '@mantine/core';

/**
 * Тема оформления.
 *
 * Интерфейс СКУД — рабочий инструмент охраны и кадровой службы:
 * плотные таблицы, много данных на экране, длительная работа.
 * Поэтому умеренные отступы и сдержанная палитра.
 */
export const theme = createTheme({
  primaryColor: 'blue',
  defaultRadius: 'sm',
  fontFamily:
    '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  headings: {
    fontWeight: '600',
  },
  components: {
    Button: {
      defaultProps: { size: 'sm' },
    },
    TextInput: {
      defaultProps: { size: 'sm' },
    },
  },
});
