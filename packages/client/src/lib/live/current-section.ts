import type { LiveSection } from '@reflex/shared';
import { useLocation } from '@tanstack/react-router';
import { NAV_SECTIONS } from '../../components/layout/nav-items';

/** Префиксы пунктов меню, длинные первыми: `/personas/abc` берёт `/personas`, а не более короткий пункт. */
const PREFIXES: readonly { readonly path: string; readonly section: LiveSection }[] = NAV_SECTIONS.flatMap((group) =>
  group.items.map((item) => ({ path: String(item.to), section: item.section })),
).sort((a, b) => b.path.length - a.path.length);

/**
 * Раздел открытой вкладки (шаг 196, ADR-0036) — пункт меню с самым длинным
 * совпавшим префиксом пути: `/personas/abc`, `/personas/bulk` → `personas`.
 * Главная, вход, «Мои сессии» — вне разделов (`null`): там тишина.
 */
export function sectionForPath(pathname: string): LiveSection | null {
  for (const { path, section } of PREFIXES) {
    if (pathname === path || pathname.startsWith(`${path}/`)) return section;
  }
  return null;
}

/** Раздел текущей вкладки; перерисовывает только при смене пути. */
export function useLiveSection(): LiveSection | null {
  return useLocation({ select: (location) => sectionForPath(location.pathname) });
}
