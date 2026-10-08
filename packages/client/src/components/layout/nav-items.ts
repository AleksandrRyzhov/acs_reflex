import { UI_MESSAGES, type Permission } from '@reflex/shared';
import type { LinkProps } from '@tanstack/react-router';
import type { ComponentType } from 'react';
import {
  IconBriefcase,
  IconCalendar,
  IconCamera,
  IconFaceId,
  IconHistory,
  IconMapPin,
  IconRemote,
  IconShieldCheck,
  IconSitemap,
  IconUserCircle,
  IconUsers,
  type IconProps,
} from '../icons';

export interface NavItem {
  to: LinkProps['to'];
  label: string;
  permission: Permission;
  /** Иконка раздела — из components/icons.tsx; та же — на плитке главной. */
  icon: ComponentType<IconProps>;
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
      { to: '/personas', label: UI_MESSAGES.nav.personas, permission: 'personas.view', icon: IconUsers },
      // Единый журнал (ADR-0023): проходы и события — рабочий экран поста, а не администрирование.
      { to: '/journal', label: UI_MESSAGES.nav.journal, permission: 'journal.view', icon: IconHistory },
      // Тоже рабочий экран поста: охранник сверяет лицо у двери с фото в базе.
      { to: '/photo-control', label: UI_MESSAGES.nav.photoControl, permission: 'photoControl.view', icon: IconCamera },
      // Двери и перезагрузка терминалов — тоже работа поста, а не настройка устройства.
      { to: '/remote', label: UI_MESSAGES.nav.remote, permission: 'devices.control', icon: IconRemote },
    ],
  },
  {
    title: UI_MESSAGES.nav.directories,
    items: [
      { to: '/devices', label: UI_MESSAGES.nav.devices, permission: 'devices.view', icon: IconFaceId },
      { to: '/territories', label: UI_MESSAGES.nav.territories, permission: 'territories.view', icon: IconMapPin },
      { to: '/positions', label: UI_MESSAGES.nav.positions, permission: 'positions.view', icon: IconBriefcase },
      { to: '/departments', label: UI_MESSAGES.nav.departments, permission: 'departments.view', icon: IconSitemap },
      { to: '/schedules', label: UI_MESSAGES.nav.schedules, permission: 'schedules.view', icon: IconCalendar },
      { to: '/access-groups', label: UI_MESSAGES.nav.accessGroups, permission: 'accessGroups.view', icon: IconShieldCheck },
    ],
  },
  {
    title: UI_MESSAGES.nav.administration,
    items: [
      { to: '/users', label: UI_MESSAGES.nav.users, permission: 'users.view', icon: IconUserCircle },
    ],
  },
];
