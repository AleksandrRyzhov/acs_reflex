import { Alert, Anchor, Button, Group, Modal, Select, Stack, Text, Textarea } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { useForm } from '@mantine/form';
import { useDebouncedValue } from '@mantine/hooks';
import {
  ABSENCE_KINDS,
  ABSENCE_NOTE_MAX_LENGTH,
  UI_MESSAGES,
  WORK_TIME_MESSAGES,
  daysInclusive,
  saveAbsenceSchema,
  type AbsenceItem,
  type AbsenceKind,
  type SaveAbsenceDto,
} from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { ApiError } from '../../api/client';
import { personasApi } from '../../api/personas';
import { absencesApi } from '../../api/work-time';
import { applyServerFieldErrors, revealFormErrors, zodFormValidator } from '../../lib/forms';
import { formatDateOnly } from '../../lib/format';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { ConfirmModal } from '../common/ConfirmModal';
import { IconCalendar } from '../icons';

const T = UI_MESSAGES.workTime.absences;

/** «ОТ Отпуск» — буква табеля и название вида. */
export function absenceKindLabel(kind: AbsenceKind): string {
  const { code, name } = WORK_TIME_MESSAGES.absenceKinds[kind];
  return T.kindLabel(code, name);
}

const KIND_OPTIONS = ABSENCE_KINDS.map((kind) => ({ value: kind, label: absenceKindLabel(kind) }));

/**
 * Что открыто: существующее отсутствие или новое. У нового из карточки
 * сотрудник зафиксирован (`persona`), со вкладки — выбирается.
 */
export type AbsenceModalTarget = { absence: AbsenceItem } | { persona: { id: string; fio: string } | null };

interface AbsenceFormValues {
  personaId: string | null;
  kind: AbsenceKind;
  dateFrom: string | null;
  dateTo: string | null;
  note: string;
}

/** Ответ `absence.overlaps`: текст сервера и пересекающаяся запись. */
interface Overlap {
  message: string;
  absenceId: string;
}

export interface AbsenceModalProps {
  target: AbsenceModalTarget | null;
  onClose: () => void;
}

/**
 * Окно отсутствия (шаг 152): сотрудник, вид, период, комментарий. Пересечение
 * с другим отсутствием — красная плашка внутри окна со ссылкой: она открывает
 * пересекающуюся запись на изменение здесь же.
 */
export function AbsenceModal({ target, onClose }: AbsenceModalProps) {
  // Открытая запись может смениться ссылкой «Открыть пересекающееся» — своя копия цели.
  const [opened, setOpened] = useState<{ source: AbsenceModalTarget; current: AbsenceModalTarget } | null>(null);
  const current = target === null ? null : opened?.source === target ? opened.current : target;

  return (
    <Modal
      opened={target !== null}
      onClose={onClose}
      title={current && 'absence' in current ? T.modalEdit : T.modalCreate}
      size="lg"
    >
      {/* Форма монтируется заново на каждую запись — со своими значениями. */}
      {target && current && (
        <AbsenceForm
          key={'absence' in current ? current.absence.id : 'new'}
          target={current}
          onClose={onClose}
          onOpen={(absence) => setOpened({ source: target, current: { absence } })}
        />
      )}
    </Modal>
  );
}

function AbsenceForm({
  target,
  onClose,
  onOpen,
}: {
  target: AbsenceModalTarget;
  onClose: () => void;
  onOpen: (absence: AbsenceItem) => void;
}) {
  const queryClient = useQueryClient();
  const existing = 'absence' in target ? target.absence : null;
  const fixedPersona = existing ? { id: existing.personaId, fio: existing.fio } : 'persona' in target ? target.persona : null;
  const [overlap, setOverlap] = useState<Overlap | null>(null);

  const form = useForm<AbsenceFormValues>({
    initialValues: existing
      ? {
          personaId: existing.personaId,
          kind: existing.kind,
          dateFrom: existing.dateFrom,
          dateTo: existing.dateTo,
          note: existing.note ?? '',
        }
      : { personaId: fixedPersona?.id ?? null, kind: 'vacation', dateFrom: null, dateTo: null, note: '' },
    // Пустой выбор — «Выберите …», а не техническое сообщение схемы.
    validate: (values) => ({
      ...zodFormValidator(saveAbsenceSchema)(values as SaveAbsenceDto),
      ...(values.personaId ? {} : { personaId: T.selectPersona }),
      ...(values.dateFrom && values.dateTo ? {} : { dateFrom: T.selectDates }),
    }),
  });

  const save = useMutation({
    mutationFn: (dto: SaveAbsenceDto) => (existing ? absencesApi.update(existing.id, dto) : absencesApi.create(dto)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.absences.all });
      notify.success(existing ? T.updated : T.created);
      onClose();
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'absence.overlaps') {
        const absenceId = error.params?.absenceId;
        setOverlap({ message: error.message, absenceId: typeof absenceId === 'string' ? absenceId : '' });
        return;
      }
      if (!applyServerFieldErrors(form, error)) notify.error(error);
    },
  });

  // Пересекающаяся запись — из списка сотрудника за период формы: она его задевает.
  const openOverlapping = useMutation({
    mutationFn: async () => {
      const { personaId, dateFrom, dateTo } = form.values;
      const found = await absencesApi.list({ from: dateFrom!, to: dateTo!, personas: [personaId!] });
      return found.find((absence) => absence.id === overlap?.absenceId) ?? null;
    },
    onSuccess: (absence) => absence && onOpen(absence),
  });

  const { dateFrom, dateTo } = form.values;
  const datesError = form.errors.dateFrom ?? form.errors.dateTo;

  return (
    <form
      onSubmit={form.onSubmit((values) => {
        setOverlap(null);
        save.mutate(saveAbsenceSchema.parse(values));
      }, revealFormErrors)}
    >
      <Stack gap="md">
        {fixedPersona ? (
          <Select label={T.persona} data={[{ value: fixedPersona.id, label: fixedPersona.fio }]} value={fixedPersona.id} disabled />
        ) : (
          <PersonaSelect
            value={form.values.personaId}
            error={form.errors.personaId}
            onChange={(personaId) => form.setFieldValue('personaId', personaId)}
          />
        )}
        <Select
          label={T.kind}
          data={KIND_OPTIONS}
          allowDeselect={false}
          withAsterisk
          value={form.values.kind}
          onChange={(kind) => kind && form.setFieldValue('kind', kind as AbsenceKind)}
        />
        <DatePickerInput
          type="range"
          allowSingleDateInRange
          label={T.dates}
          placeholder={T.datesPlaceholder}
          leftSection={<IconCalendar size={16} />}
          valueFormat="DD.MM.YYYY"
          withAsterisk
          description={dateFrom && dateTo ? T.calendarDays(daysInclusive(dateFrom, dateTo)) : undefined}
          inputWrapperOrder={['label', 'input', 'description', 'error']}
          error={datesError}
          value={[dateFrom, dateTo]}
          onChange={([from, to]) => {
            form.setValues({ dateFrom: from, dateTo: to });
            form.clearFieldError('dateFrom');
            form.clearFieldError('dateTo');
          }}
        />
        <Textarea
          label={T.note}
          autosize
          minRows={2}
          maxRows={6}
          description={T.noteCounter(form.values.note.length, ABSENCE_NOTE_MAX_LENGTH)}
          inputWrapperOrder={['label', 'input', 'description', 'error']}
          {...form.getInputProps('note')}
        />

        {overlap && (
          <Alert color="red" variant="light">
            <Stack gap={4} align="flex-start">
              <Text size="sm">{overlap.message}</Text>
              {overlap.absenceId && (
                <Anchor component="button" type="button" size="sm" onClick={() => openOverlapping.mutate()}>
                  {T.openOverlapping}
                </Anchor>
              )}
            </Stack>
          </Alert>
        )}

        <Group justify="flex-end" gap="sm" mt="sm">
          <Button variant="default" onClick={onClose}>
            {UI_MESSAGES.common.cancel}
          </Button>
          <Button type="submit" loading={save.isPending}>
            {UI_MESSAGES.common.save}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

/**
 * Один сотрудник: ищется на сервере по мере ввода (всех тысячи — не загрузить).
 * Подпись выбранного — из найденного.
 */
function PersonaSelect({
  value,
  error,
  onChange,
}: {
  value: string | null;
  error?: ReactNode;
  onChange: (personaId: string | null) => void;
}) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<{ value: string; label: string } | null>(null);
  const [q] = useDebouncedValue(query.trim(), 300);
  const params = { q, page: 1, pageSize: 25 };
  const found = useQuery({
    queryKey: queryKeys.personas.list(params),
    queryFn: () => personasApi.list(params),
    enabled: q.length > 0 && q !== selected?.label,
  });

  const options = new Map<string, { value: string; label: string }>();
  if (selected) options.set(selected.value, selected);
  for (const persona of found.data?.items ?? []) {
    if (!options.has(persona.id)) options.set(persona.id, { value: persona.id, label: persona.fio });
  }

  return (
    <Select
      label={T.persona}
      placeholder={T.filterPersonasPlaceholder}
      withAsterisk
      searchable
      clearable
      data={[...options.values()]}
      value={value}
      error={error}
      searchValue={query}
      onSearchChange={setQuery}
      // Поиск уже сделал сервер (ФИО, табельный номер) — не фильтровать выдачу повторно.
      filter={({ options: all }) => all}
      nothingFoundMessage={q ? T.nothingFound : undefined}
      onChange={(personaId, option) => {
        setSelected(personaId ? { value: option.value, label: option.label } : null);
        onChange(personaId);
      }}
    />
  );
}

/** «01.11.2026 – 14.11.2026». */
export function absencePeriod(absence: Pick<AbsenceItem, 'dateFrom' | 'dateTo'>): string {
  return T.period(formatDateOnly(absence.dateFrom), formatDateOnly(absence.dateTo));
}

/** Подтверждение удаления отсутствия — общее для вкладки и карточки сотрудника. */
export function AbsenceDeleteConfirm({ absence, onClose }: { absence: AbsenceItem | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: (id: string) => absencesApi.remove(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.absences.all });
      notify.success(T.deleted);
    },
    onSettled: onClose,
  });

  return (
    <ConfirmModal
      opened={absence !== null}
      title={T.deleteTitle}
      message={absence ? T.deleteMessage(absence.fio, absencePeriod(absence)) : ''}
      confirmLabel={UI_MESSAGES.common.delete}
      cancelLabel={UI_MESSAGES.common.cancel}
      loading={remove.isPending}
      onConfirm={() => absence && remove.mutate(absence.id)}
      onClose={onClose}
    />
  );
}
