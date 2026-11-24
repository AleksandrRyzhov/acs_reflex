import { UI_MESSAGES, permissionFeature, type Features, type LiveSection, type Permission } from '@reflex/shared';
import type { LinkProps } from '@tanstack/react-router';
import type { ComponentType } from 'react';
import { isFeatureOn } from '../../lib/features';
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
  IconDialpad,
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
  /**
   * Раздел для уведомлений по вкладке (шаг 196, ADR-0036): на этом пункте и
   * вложенных адресах всплывает то, что поменял другой оператор в разделе.
   */
  section: LiveSection;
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
      { to: '/personas', label: UI_MESSAGES.nav.personas, permission: 'personas.view', icon: IconUsers, section: 'personas' },
      // Единый журнал (ADR-0023): проходы и события — рабочий экран поста, а не администрирование.
      { to: '/journal', label: UI_MESSAGES.nav.journal, permission: 'journal.view', icon: IconHistory, section: 'journal' },
      // Отчёты (этап 4) строятся по журналу — рядом с ним.
      { to: '/reports', label: UI_MESSAGES.nav.reports, permission: 'reports.view', icon: IconReport, section: 'reports' },
      // Тоже рабочий экран поста: охранник сверяет лицо у двери с фото в базе.
      { to: '/photo-control', label: UI_MESSAGES.nav.photoControl, permission: 'photoControl.view', icon: IconCamera, section: 'photoControl' },
      // Живое табло поста (шаг 146): кто сейчас внутри и в какой зоне, эвакуационный список.
      { to: '/presence', label: UI_MESSAGES.nav.presence, permission: 'reports.view', icon: IconPresence, section: 'presence' },
      // Двери и перезагрузка терминалов — тоже работа поста, а не настройка устройства.
      { to: '/remote', label: UI_MESSAGES.nav.remote, permission: 'devices.control', icon: IconRemote, section: 'remote' },
    ],
  },
  {
    // Кто куда и когда проходит (аудит 2026-10: раньше вперемешку со справочниками).
    title: UI_MESSAGES.nav.access,
    items: [
      { to: '/access-groups', label: UI_MESSAGES.nav.accessGroups, permission: 'accessGroups.view', icon: IconShieldCheck, section: 'accessGroups' },
      { to: '/schedules', label: UI_MESSAGES.nav.schedules, permission: 'schedules.view', icon: IconCalendar, section: 'schedules' },
      { to: '/territories', label: UI_MESSAGES.nav.territories, permission: 'territories.view', icon: IconMapPin, section: 'territories' },
    ],
  },
  {
    title: UI_MESSAGES.nav.directories,
    items: [
      { to: '/departments', label: UI_MESSAGES.nav.departments, permission: 'departments.view', icon: IconSitemap, section: 'departments' },
      { to: '/positions', label: UI_MESSAGES.nav.positions, permission: 'positions.view', icon: IconBriefcase, section: 'positions' },
      // Графики работы и производственный календарь (шаг 151): учёт времени — не доступ. Своей группы
      // из одного пункта больше нет (ревизия 2026-10): графики — такой же справочник, как должности.
      { to: '/work-time', label: UI_MESSAGES.nav.workTimeItem, permission: 'workTime.view', icon: IconClock, section: 'workTime' },
    ],
  },
  {
    // Оборудование, учётные записи и сам сервер — настройка, а не ежедневная работа.
    title: UI_MESSAGES.nav.administration,
    items: [
      // Шаг 161: бот и получатели; правила и отчёты по расписанию — в шагах 165 и 167.
      { to: '/notifications', label: UI_MESSAGES.nav.notifications, permission: 'notifications.view', icon: IconSend, section: 'notifications' },
      { to: '/devices', label: UI_MESSAGES.nav.devices, permission: 'devices.view', icon: IconFaceId, section: 'devices' },
      // Кому звонит набор на терминале и кнопка «Центр» (шаг 212).
      { to: '/intercom/numbers', label: UI_MESSAGES.nav.intercomNumbers, permission: 'intercom.manage', icon: IconDialpad, section: 'intercom' },
      { to: '/users', label: UI_MESSAGES.nav.users, permission: 'users.view', icon: IconUserCircle, section: 'users' },
      { to: '/system', label: UI_MESSAGES.nav.system, permission: 'system.view', icon: IconSettings, section: 'system' },
    ],
  },
];

/**
 * Пункты, которые видит оператор: есть право и включена функция, которой право
 * принадлежит (ADR-0052: «Номера домофона» — под `intercom.manage`, домофония
 * выключена — пункта нет, даже если право пришло). Раздел без пунктов не
 * возвращается — в меню не остаётся пустого подзаголовка.
 */
export function visibleNavSections(
  sections: readonly NavSection[],
  permissions: ReadonlySet<Permission>,
  features: Features,
): NavSection[] {
  return sections
    .map((section) => ({
      ...section,
      items: section.items.filter(
        (item) => permissions.has(item.permission) && isFeatureOn(permissionFeature(item.permission), features),
      ),
    }))
    .filter((section) => section.items.length > 0);
}
