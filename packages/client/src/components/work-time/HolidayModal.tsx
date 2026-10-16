import { Button, Group, Modal, Select, Stack, TextInput } from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { useForm } from '@mantine/form';
import { HOLIDAY_KINDS, saveHolidaySchema, UI_MESSAGES, type HolidayItem, type HolidayKind, type SaveHolidayDto } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { holidaysApi } from '../../api/work-time';
import { applyServerFieldErrors, revealFormErrors } from '../../lib/forms';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { OptionCards } from '../common/OptionCards';

const T = UI_MESSAGES.workTime;

/** Что открыто: существующий день или новая дата (клик по дню, `null` — «Добавить праздник»). */
export type HolidayModalTarget = { holiday: HolidayItem } | { date: string | null };

interface HolidayFormValues {
  date: string | null;
  kind: HolidayKind;
  name: string;
  /** Select держит строку: '1' … '7'. */
  replacesWeekday: string | null;
}

export interface HolidayModalProps {
  target: HolidayModalTarget | null;
  onClose: () => void;
  onDelete: (holiday: HolidayItem) => void;
}

/** Окно дня производственного календаря (шаг 151): создать, изменить, удалить. */
export function HolidayModal({ target, onClose, onDelete }: HolidayModalProps) {
  return (
    <Modal
      opened={target !== null}
      onClose={onClose}
      title={target && 'holiday' in target ? T.holidayModalEdit : T.holidayModalCreate}
      size="lg"
    >
      {/* Форма монтируется заново на каждое открытие — со значениями своего дня. */}
      {target && <HolidayForm target={target} onClose={onClose} onDelete={onDelete} />}
    </Modal>
  );
}

function HolidayForm({ target, onClose, onDelete }: { target: HolidayModalTarget; onClose: () => void; onDelete: (holiday: HolidayItem) => void }) {
  const queryClient = useQueryClient();
  const existing = 'holiday' in target ? target.holiday : null;

  const form = useForm<HolidayFormValues>({
    initialValues: existing
      ? {
          date: existing.date,
          kind: existing.kind,
          name: existing.name,
          replacesWeekday: existing.replacesWeekday === null ? null : String(existing.replacesWeekday),
        }
      : { date: 'date' in target ? target.date : null, kind: 'holiday', name: '', replacesWeekday: null },
  });

  const save = useMutation({
    mutationFn: ({ date, dto }: { date: string; dto: SaveHolidayDto }) => holidaysApi.save(date, dto),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.holidays.all });
      notify.success(T.holidaySaved);
      onClose();
    },
    onError: (error) => {
      if (!applyServerFieldErrors(form, error)) notify.error(error);
    },
  });

  function handleSubmit(values: HolidayFormValues) {
    const dto = {
      kind: values.kind,
      name: values.name,
      replacesWeekday: values.replacesWeekday === null ? null : Number(values.replacesWeekday),
    };
    const parsed = saveHolidaySchema.safeParse(dto);
    const errors: Record<string, string> = {};
    if (values.date === null) errors.date = T.selectDate;
    if (!parsed.success) {
      for (const issue of parsed.error.issues) errors[issue.path.join('.')] ??= issue.message;
    }
    if (Object.keys(errors).length > 0 || !parsed.success || values.date === null) {
      form.setErrors(errors);
      return;
    }
    save.mutate({ date: values.date, dto: parsed.data });
  }

  return (
    <form onSubmit={form.onSubmit(handleSubmit, revealFormErrors)}>
      <Stack gap="md">
        <DateInput
          label={T.holidayDate}
          valueFormat="DD.MM.YYYY"
          withAsterisk
          // Дата — ключ записи: другой день — другая запись (удалить эту и добавить новую).
          disabled={existing !== null}
          {...form.getInputProps('date')}
        />
        <OptionCards
          label={T.holidayKind}
          value={form.values.kind}
          options={HOLIDAY_KINDS}
          title={(kind) => T.holidayKindTitles[kind]}
          description={(kind) => T.holidayKindDescriptions[kind]}
          onChange={(kind) => form.setFieldValue('kind', kind)}
        />
        <TextInput label={T.holidayName} placeholder={T.holidayNamePlaceholder} withAsterisk {...form.getInputProps('name')} />
        {form.values.kind === 'workday' && (
          <Select
            label={T.holidayReplacesWeekday}
            withAsterisk
            data={T.weekdaysAccusative.map((label, index) => ({ value: String(index + 1), label }))}
            {...form.getInputProps('replacesWeekday')}
          />
        )}
        <Group justify="space-between" mt="sm">
          <div>
            {existing && (
              <Button variant="subtle" color="red" onClick={() => onDelete(existing)}>
                {UI_MESSAGES.common.delete}
              </Button>
            )}
          </div>
          <Group gap="sm">
            <Button variant="default" onClick={onClose}>
              {UI_MESSAGES.common.cancel}
            </Button>
            <Button type="submit" loading={save.isPending}>
              {UI_MESSAGES.common.save}
            </Button>
          </Group>
        </Group>
      </Stack>
    </form>
  );
}
