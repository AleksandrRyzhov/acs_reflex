import { Button, Card, Group, SimpleGrid, Stack } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { PermissionGate } from '../components/PermissionGate';
import { BackButton } from '../components/common/BackButton';
import { FormSection } from '../components/common/FormSection';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { IconCalendar, IconDoor, IconHistory, IconUsers } from '../components/icons';
import {
  ActorFilter,
  DepartmentFilter,
  DeviceFilter,
  PeriodFilter,
  PersonaFilter,
  SearchFilter,
  TerritoryFilter,
  TypeFilter,
} from '../components/journal/JournalFilterFields';
import { ArchiveToggle } from '../components/journal/ArchiveToggle';
import { clearFilters, filterCount, periodBounds, type JournalSearch } from '../components/journal/journal-search';
import { useArchiveBoundary } from '../components/journal/useArchiveBoundary';
import { journalFilterRoute } from '../routes/journalFilter';

const T = UI_MESSAGES.journal;

/**
 * Фильтр журнала — отдельная страница: условий много, на ленте им тесно.
 * Открывается с текущим фильтром из URL; правки копятся в черновике и уходят
 * в журнал по «Применить», «К журналу» возвращает прежний фильтр.
 */
function JournalFilterPage() {
  const search = journalFilterRoute.useSearch();
  const navigate = useNavigate();
  const [draft, setDraft] = useState<JournalSearch>(search);
  const change = (patch: Partial<JournalSearch>) => setDraft((prev) => ({ ...prev, ...patch }));
  const { reachesArchive } = useArchiveBoundary();
  const archiveReached = reachesArchive(periodBounds(draft, Date.now()).from);

  const back = () => void navigate({ to: '/journal', search });
  const apply = () => {
    const q = draft.q?.trim();
    // Свой период без дат — то же, что последние сутки: в URL ему не место.
    const emptyCustom = draft.period === 'custom' && !draft.from && !draft.to;
    void navigate({
      to: '/journal',
      search: {
        ...draft,
        q: q || undefined,
        period: emptyCustom ? undefined : draft.period,
        // Галочка, скрытая сменой периода (весь свежий), в URL не уходит; граница не пришла — остаётся.
        archive: draft.archive === 1 && archiveReached !== false ? 1 : undefined,
      },
    });
  };

  return (
    <Stack gap="md">
      <PageHeader title={T.filterTitle} description={T.filterDescription} above={<BackButton onClick={back}>{T.filterBack}</BackButton>} />

      <Card padding="md">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            apply();
          }}
        >
          <Stack gap="lg">
            <FormSection icon={<IconCalendar size={16} />} title={T.sectionPeriod}>
              <Stack gap="sm">
                <PeriodFilter search={draft} onChange={change} />
                <ArchiveToggle
                  reachesArchive={archiveReached}
                  checked={draft.archive === 1}
                  onChange={(checked) => change({ archive: checked ? 1 : undefined })}
                />
              </Stack>
            </FormSection>

            <FormSection icon={<IconUsers size={16} />} title={T.sectionWho}>
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                <PersonaFilter value={draft.persona} onChange={(persona) => change({ persona })} />
                <DepartmentFilter value={draft.dep} onChange={(dep) => change({ dep })} />
                <ActorFilter value={draft.actor} onChange={(actor) => change({ actor })} />
              </SimpleGrid>
            </FormSection>

            <FormSection icon={<IconDoor size={16} />} title={T.sectionWhere}>
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                <DeviceFilter value={draft.device} onChange={(device) => change({ device })} />
                <TerritoryFilter value={draft.territories} onChange={(territories) => change({ territories })} />
              </SimpleGrid>
            </FormSection>

            <FormSection icon={<IconHistory size={16} />} title={T.sectionWhat}>
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                <TypeFilter value={draft.types} onChange={(types) => change({ types })} />
                <SearchFilter value={draft.q} onChange={(q) => change({ q })} />
              </SimpleGrid>
            </FormSection>
          </Stack>

          {/* Прилипает к низу экрана: применить можно, не прокручивая форму. */}
          <Group justify="flex-end" gap="sm" className="rx-savebar">
            <Button variant="default" disabled={filterCount(draft) === 0} onClick={() => setDraft(clearFilters(draft))}>
              {T.filterClear}
            </Button>
            <Button type="submit">{T.filterApply}</Button>
          </Group>
        </form>
      </Card>
    </Stack>
  );
}


/** Компонент маршрута — грузится лениво (разбиение бандла, аудит 2026-10). */
export function JournalFilterRouteComponent() {
  return (
    <PermissionGate permission="journal.view" fallback={<NoAccess />}>
      <JournalFilterPage />
    </PermissionGate>
  );
}
