import { UI_MESSAGES, type Permission } from '@reflex/shared';
import type { LinkProps } from '@tanstack/react-router';

export interface NavItem {
  to: LinkProps['to'];
  label: string;
  permission: Permission;
}

export interface NavSection {
  title?: string;
  items: NavItem[];
}

/**
 * Единственный список разделов меню (шаг 45).
 *
 * Следующие шаги (должности, подразделения, расписания, группы доступа)
 * только добавляют строки сюда — своих меню не создают.
 */
export const NAV_SECTIONS: NavSection[] = [
  {
    items: [
      { to: '/personas', label: UI_MESSAGES.nav.personas, permission: 'personas.view' },
      { to: '/access-events', label: UI_MESSAGES.nav.accessEvents, permission: 'accessEvents.view' },
    ],
  },
  {
    title: UI_MESSAGES.nav.directories,
    items: [
      { to: '/devices', label: UI_MESSAGES.nav.devices, permission: 'devices.view' },
      { to: '/positions', label: UI_MESSAGES.nav.positions, permission: 'positions.view' },
      { to: '/departments', label: UI_MESSAGES.nav.departments, permission: 'departments.view' },
      { to: '/schedules', label: UI_MESSAGES.nav.schedules, permission: 'schedules.view' },
      { to: '/access-groups', label: UI_MESSAGES.nav.accessGroups, permission: 'accessGroups.view' },
    ],
  },
  {
    title: UI_MESSAGES.nav.administration,
    items: [
      { to: '/journal', label: UI_MESSAGES.nav.journal, permission: 'journal.view' },
      { to: '/users', label: UI_MESSAGES.nav.users, permission: 'users.view' },
    ],
  },
];
