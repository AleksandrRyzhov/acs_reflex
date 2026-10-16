import { Button, Group, Paper, Stack, Textarea, TextInput } from '@mantine/core';
import { useForm, type UseFormReturnType } from '@mantine/form';
import {
  findIntervalIssues,
  formatTimeOfDay,
  MAX_INTERVALS_PER_DAY,
  saveScheduleSchema,
  UI_MESSAGES,
  type SaveScheduleDto,
  type ScheduleDetail,
} from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { schedulesApi } from '../../api/schedules';
import { ApiError } from '../../api/client';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { DayRow, type DayRowInterval } from './DayRow';
import {
  buildIntervals,
  emptyFormDays,
  emptyFormValues,
  fieldPath,
  scheduleToFormValues,
  toSaveDto,
  WEEKDAYS,
  WEEKDAYS_MON_FRI,
  type FormDays,
  type FormInterval,
  type ScheduleFormValues,
  type Weekday,
} from './form-state';
import { revealFormErrors } from '../../lib/forms';

export interface ScheduleEditorProps {
  /** Отсутствует — создание нового расписания, задано — изменение существующего. */
  schedule?: ScheduleDetail;
  /** Только для чтения (нет schedules.manage): поля отключены, кнопки сохранения нет. */
  readOnly?: boolean;
}

/**
 * Редактор расписания — неделя с интервалами (шаг 53).
 *
 * Отдельная страница, а не модалка: семь дней с интервалами и полосой
 * покрытия в модалку не помещаются.
 */
export function ScheduleEditor({ schedule, readOnly }: ScheduleEditorProps) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const isEdit = schedule !== undefined;

  const form = useForm<ScheduleFormValues>({
    initialValues: schedule ? scheduleToFormValues(schedule) : emptyFormValues(),
  });

  const submit = useMutation({
    mutationFn: (dto: SaveScheduleDto) =>
      isEdit ? schedulesApi.update(schedule.id, dto) : schedulesApi.create(dto),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.schedules.all });
      notify.success(isEdit ? UI_MESSAGES.schedules.updated : UI_MESSAGES.schedules.created);
      void navigate({ to: '/schedules' });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.fieldErrors) {
        applyServerErrors(form, buildIntervals(form.values.days).locations, error);
        return;
      }
      // Свой onError отключает общую нотификацию mutationCache — показываем сами.
      notify.error(error);
    },
  });

  /**
   * Проверка на клиенте перед отправкой — той же схемой, что и сервер.
   * Разбор времени (parseTimeOfDay) идёт первым: недописанное значение
   * ещё нечем представить как startMinute/endMinute для Zod-схемы.
   */
  function handleSubmit(values: ScheduleFormValues) {
    const built = buildIntervals(values.days);

    if (built.invalid.length > 0) {
      for (const location of built.invalid) {
        form.setFieldError(fieldPath(location, 'start'), UI_MESSAGES.schedules.invalidTimeFormat);
      }
      return;
    }

    const dto = toSaveDto(values, built.intervals);
    const parsed = saveScheduleSchema.safeParse(dto);
    if (!parsed.success) {
      applyClientIssues(form, built.locations, parsed.error.issues);
      return;
    }

    submit.mutate(dto);
  }

  function setDay(weekday: Weekday, intervals: FormInterval[]) {
    form.setFieldValue(`days.${weekday}`, intervals);
  }

  function allDay() {
    const days: FormDays = emptyFormDays();
    for (const weekday of WEEKDAYS) {
      days[weekday] = [{ key: crypto.randomUUID(), start: '00:00', end: '24:00' }];
    }
    form.setFieldValue('days', days);
  }

  function clearAll() {
    form.setFieldValue('days', emptyFormDays());
  }

  function copyToWeekdays(source: Weekday) {
    const template = form.values.days[source];
    for (const weekday of WEEKDAYS_MON_FRI) {
      if (weekday === source) continue;
      setDay(weekday, cloneIntervals(template));
    }
  }

  function copyToAllDays(source: Weekday) {
    const template = form.values.days[source];
    for (const weekday of WEEKDAYS) {
      if (weekday === source) continue;
      setDay(weekday, cloneIntervals(template));
    }
  }

  // Пересечения пересчитываются на каждый рендер, а не только при сабмите —
  // задание требует показывать ошибку у интервала ещё до отправки формы.
  // Расписание маленькое (максимум 56 интервалов), лишний пересчёт дешевле,
  // чем производное состояние, которое пришлось бы держать в синхронизации.
  const built = buildIntervals(form.values.days);
  const issues = findIntervalIssues(built.intervals);
  const overlapKeys = new Set(
    issues.filter((issue) => issue.kind === 'overlap').map((issue) => built.locations[issue.index]!.key),
  );

  /** Текст ошибки для интервала: сперва live-проверка пересечений/лимита, потом — с сервера или из submit. */
  function liveIssueMessage(location: { key: string }): string | undefined {
    const issue = issues.find((candidate) => built.locations[candidate.index]!.key === location.key);
    if (!issue) return undefined;
    if (issue.kind === 'dayLimit') return UI_MESSAGES.schedules.maxIntervalsReached(MAX_INTERVALS_PER_DAY);
    const other = built.intervals[issue.otherIndex!]!;
    return UI_MESSAGES.schedules.overlapMessage(formatTimeOfDay(other.startMinute), formatTimeOfDay(other.endMinute));
  }

  function rowIntervals(weekday: Weekday): DayRowInterval[] {
    return form.values.days[weekday].map((interval) => {
      const flatIndex = built.locations.findIndex((location) => location.key === interval.key);
      const location = flatIndex >= 0 ? built.locations[flatIndex]! : undefined;
      const formError = location ? form.errors[fieldPath(location, 'start')] : undefined;
      const formEndError = location ? form.errors[fieldPath(location, 'end')] : undefined;
      const startError = (location && liveIssueMessage(location)) ?? (typeof formError === 'string' ? formError : undefined);
      const endError = typeof formEndError === 'string' ? formEndError : undefined;
      return {
        ...interval,
        startError,
        endError,
        overlaps: overlapKeys.has(interval.key),
      };
    });
  }

  return (
    <form onSubmit={form.onSubmit(handleSubmit, revealFormErrors)}>
      <Stack gap="md">
        <Group grow align="flex-start">
          <TextInput
            label={UI_MESSAGES.schedules.name}
            data-autofocus
            disabled={readOnly}
            {...form.getInputProps('name')}
          />
          <Textarea
            label={UI_MESSAGES.schedules.description}
            disabled={readOnly}
            autosize
            minRows={1}
            {...form.getInputProps('description')}
          />
        </Group>

        {!readOnly && (
          <Group>
            <Button variant="default" size="xs" onClick={allDay}>
              {UI_MESSAGES.schedules.allDay}
            </Button>
            <Button variant="default" size="xs" onClick={clearAll}>
              {UI_MESSAGES.schedules.clearAll}
            </Button>
          </Group>
        )}

        <Paper withBorder p="md">
          <Stack gap="md">
            {WEEKDAYS.map((weekday) => (
              <DayRow
                key={weekday}
                weekday={weekday}
                intervals={rowIntervals(weekday)}
                disabled={readOnly}
                onChange={(intervals) => setDay(weekday, intervals)}
                onCopyToWeekdays={() => copyToWeekdays(weekday)}
                onCopyToAllDays={() => copyToAllDays(weekday)}
              />
            ))}
          </Stack>
        </Paper>

        <Group justify="flex-end">
          <Button variant="default" onClick={() => void navigate({ to: '/schedules' })}>
            {UI_MESSAGES.schedules.cancel}
          </Button>
          {!readOnly && (
            <Button type="submit" loading={submit.isPending}>
              {UI_MESSAGES.schedules.save}
            </Button>
          )}
        </Group>
      </Stack>
    </form>
  );
}

function cloneIntervals(intervals: readonly FormInterval[]): FormInterval[] {
  return intervals.map((interval) => ({ ...interval, key: crypto.randomUUID() }));
}

/** Клиентские ошибки Zod (`intervals.<i>.startMinute`) → поля формы (`days.<weekday>.<index>.start`). */
function applyClientIssues(
  form: UseFormReturnType<ScheduleFormValues>,
  locations: ReturnType<typeof buildIntervals>['locations'],
  issues: readonly { path: PropertyKey[]; message: string }[],
): void {
  for (const issue of issues) {
    const [, indexRaw, field] = issue.path;
    if (typeof indexRaw !== 'number') {
      // Ошибки вне intervals (name, description) — путь совпадает с полем формы.
      form.setFieldError(issue.path.join('.'), issue.message);
      continue;
    }
    const location = locations[indexRaw];
    if (!location) continue;
    const target = field === 'endMinute' ? 'end' : 'start';
    form.setFieldError(fieldPath(location, target), issue.message);
  }
}

/** Серверные fieldErrors (`intervals.<i>.startMinute`) → поля формы, по той же карте. */
function applyServerErrors(
  form: UseFormReturnType<ScheduleFormValues>,
  locations: ReturnType<typeof buildIntervals>['locations'],
  error: ApiError,
): void {
  if (!error.fieldErrors) return;

  for (const [path, message] of Object.entries(error.fieldErrors)) {
    const match = /^intervals\.(\d+)\.(startMinute|endMinute)$/.exec(path);
    if (!match) {
      // name/description — путь совпадает напрямую с полем формы.
      form.setFieldError(path, message);
      continue;
    }
    const location = locations[Number(match[1])];
    if (!location) continue;
    const target = match[2] === 'endMinute' ? 'end' : 'start';
    form.setFieldError(fieldPath(location, target), message);
  }
}
