import {
  ActionIcon,
  type MantineColorScheme,
  Menu,
  type MenuProps,
  useComputedColorScheme,
  useMantineColorScheme,
} from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { IconContrast, IconMoon, IconSun } from '../icons';

const OPTIONS: Array<{ value: MantineColorScheme; icon: typeof IconSun }> = [
  { value: 'light', icon: IconSun },
  { value: 'dark', icon: IconMoon },
  { value: 'auto', icon: IconContrast },
];

/**
 * Выбор оформления: светлое, тёмное или как в системе.
 *
 * Выбор хранит сам Mantine (localStorage) — это настройка рабочего места,
 * а не пользователя: на посту охраны ночью и в отделе кадров днём она разная.
 */
export function ColorSchemeMenu({ position = 'bottom-end' }: { position?: MenuProps['position'] }) {
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const computed = useComputedColorScheme('light');
  const CurrentIcon = computed === 'dark' ? IconMoon : IconSun;

  return (
    <Menu position={position} width={200}>
      <Menu.Target>
        <ActionIcon size="lg" aria-label={UI_MESSAGES.header.colorScheme} title={UI_MESSAGES.header.colorScheme}>
          <CurrentIcon size={19} />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{UI_MESSAGES.header.colorScheme}</Menu.Label>
        {OPTIONS.map((option) => (
          <Menu.Item
            key={option.value}
            leftSection={<option.icon size={16} />}
            onClick={() => setColorScheme(option.value)}
            color={colorScheme === option.value ? 'brand' : undefined}
            fw={colorScheme === option.value ? 600 : undefined}
          >
            {UI_MESSAGES.header.colorSchemes[option.value]}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}
