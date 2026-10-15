import { UI_MESSAGES, type Permission } from '@reflex/shared';
import type { LinkProps } from '@tanstack/react-router';
import type { ComponentType } from 'react';
import {
  IconBriefcase,
  IconCalendar,
  IconCamera,
  IconClock,
  IconFaceId,
  IconHistory,
  IconMapPin,
  IconPresence,
  IconRemote,
  IconReport,
  IconSend,
  IconSettings,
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
      // Отчёты (этап 4) строятся по журналу — рядом с ним.
      { to: '/reports', label: UI_MESSAGES.nav.reports, permission: 'reports.view', icon: IconReport },
      // Тоже рабочий экран поста: охранник сверяет лицо у двери с фото в базе.
      { to: '/photo-control', label: UI_MESSAGES.nav.photoControl, permission: 'photoControl.view', icon: IconCamera },
      // Живое табло поста (шаг 146): кто сейчас внутри и в какой зоне, эвакуационный список.
      { to: '/presence', label: UI_MESSAGES.nav.presence, permission: 'reports.view', icon: IconPresence },
      // Двери и перезагрузка терминалов — тоже работа поста, а не настройка устройства.
      { to: '/remote', label: UI_MESSAGES.nav.remote, permission: 'devices.control', icon: IconRemote },
    ],
  },
  {
    // Кто куда и когда проходит (аудит 2026-10: раньше вперемешку со справочниками).
    title: UI_MESSAGES.nav.access,
    items: [
      { to: '/access-groups', label: UI_MESSAGES.nav.accessGroups, permission: 'accessGroups.view', icon: IconShieldCheck },
      { to: '/schedules', label: UI_MESSAGES.nav.schedules, permission: 'schedules.view', icon: IconCalendar },
      { to: '/territories', label: UI_MESSAGES.nav.territories, permission: 'territories.view', icon: IconMapPin },
    ],
  },
  {
    // Графики работы и производственный календарь (шаг 151): учёт времени — не доступ.
    title: UI_MESSAGES.nav.workTime,
    items: [{ to: '/work-time', label: UI_MESSAGES.nav.workTimeItem, permission: 'workTime.view', icon: IconClock }],
  },
  {
    title: UI_MESSAGES.nav.directories,
    items: [
      { to: '/departments', label: UI_MESSAGES.nav.departments, permission: 'departments.view', icon: IconSitemap },
      { to: '/positions', label: UI_MESSAGES.nav.positions, permission: 'positions.view', icon: IconBriefcase },
    ],
  },
  {
    // Оборудование, учётные записи и сам сервер — настройка, а не ежедневная работа.
    title: UI_MESSAGES.nav.administration,
    items: [
      // Шаг 161: бот и получатели; правила и отчёты по расписанию — в шагах 165 и 167.
      { to: '/notifications', label: UI_MESSAGES.nav.notifications, permission: 'notifications.view', icon: IconSend },
      { to: '/devices', label: UI_MESSAGES.nav.devices, permission: 'devices.view', icon: IconFaceId },
      { to: '/users', label: UI_MESSAGES.nav.users, permission: 'users.view', icon: IconUserCircle },
      { to: '/system', label: UI_MESSAGES.nav.system, permission: 'system.view', icon: IconSettings },
    ],
  },
];
