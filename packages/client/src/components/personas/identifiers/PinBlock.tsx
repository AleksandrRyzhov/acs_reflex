import { Badge, Button, Group, Modal, PasswordInput, Stack, Text, type PasswordInputProps } from '@mantine/core';
import { useForm } from '@mantine/form';
import { UI_MESSAGES, pinSchema, type PersonaDetail } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { z } from 'zod';
import { personasApi } from '../../../api/personas';
import { applyServerFieldErrors, revealFormErrors, zodFormValidator } from '../../../lib/forms';
import { notify } from '../../../lib/notify';
import { queryKeys } from '../../../lib/query-keys';
import { ConfirmModal } from '../../common/ConfirmModal';
import { GatedButton } from '../../common/GatedButton';
import { FormSection } from '../../common/FormSection';
import { IconKey } from '../../icons';

const T = UI_MESSAGES.personaIdentifiers;

/** Форма модалки — пин и повтор; повтор проверяется только на клиенте, на сервер уходит один `pin`. */
const pinFormSchema = z
  .object({ pin: pinSchema, pinConfirm: z.string() })
  .refine((values) => values.pin === values.pinConfirm, { path: ['pinConfirm'], message: T.pinMismatch });

type PinFormValues = z.infer<typeof pinFormSchema>;

/**
 * Поле пина: цифровая клавиатура, без автозаполнения браузера и без кнопки
 * «показать» — пин не показывается ни в каком виде, даже вводящему (шаг 69).
 */
const PIN_INPUT_PROPS = {
  inputMode: 'numeric',
  autoComplete: 'off',
  visible: false,
  styles: { visibilityToggle: { display: 'none' } },
} satisfies Partial<PasswordInputProps>;

/**
 * Пин-код сотрудника (шаг 69) — раздел блока «Идентификаторы». О пине известно
 * только `hasPin`: сервер значение не отдаёт, а клиент его не хранит — см. PinForm.
 */
export function PinBlock({ persona }: { persona: PersonaDetail }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [clearing, setClearing] = useState(false);

  const clear = useMutation({
    mutationFn: () => personasApi.clearPin(persona.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.personas.all });
      notify.success(T.pinCleared);
      setClearing(false);
    },
  });

  return (
    <FormSection
      title={T.pinTitle}
      icon={<IconKey size={16} />}
      aside={
        // Тот же вид, что у счётчиков карт и автономеров ниже: три бейджа раздела — одной формы.
        <Badge color={persona.hasPin ? 'green' : 'gray'} variant="light" style={{ flex: 'none' }}>
          {persona.hasPin ? T.pinIsSet : T.pinNotSet}
        </Badge>
      }
    >
      <Text size="sm" c="dimmed">
        {persona.hasPin ? T.pinSetHint : T.pinNotSetHint}
      </Text>
      <Group gap="xs">
        <GatedButton permission="personas.update" variant="default" size="xs" onClick={() => setEditing(true)}>
          {persona.hasPin ? T.pinChangeAction : T.pinSetAction}
        </GatedButton>
        {persona.hasPin && (
          <GatedButton permission="personas.update" variant="subtle" color="red" size="xs" onClick={() => setClearing(true)}>
            {T.pinClearAction}
          </GatedButton>
        )}
      </Group>

      {/* Modal размонтирует содержимое при закрытии — вместе с формой исчезает и введённый пин. */}
      <Modal opened={editing} onClose={() => setEditing(false)} title={T.pinModalTitle}>
        <PinForm personaId={persona.id} onDone={() => setEditing(false)} />
      </Modal>

      <ConfirmModal
        opened={clearing}
        title={T.confirmClearPinTitle}
        message={T.confirmClearPinMessage}
        confirmLabel={T.pinClearAction}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={clear.isPending}
        onConfirm={() => clear.mutate()}
        onClose={() => setClearing(false)}
      />
    </FormSection>
  );
}

/**
 * Где пин мог бы задержаться и почему не задерживается:
 *  - состояние формы — живёт в этом компоненте, а он размонтируется вместе с модалкой;
 *  - переменные мутации в MutationCache — `gcTime: 0`: запись удаляется, как
 *    только у мутации не остаётся наблюдателя (компонент размонтирован);
 *  - кэш запросов — ответ 204 без тела, детали перечитываются с одним `hasPin`;
 *  - нотификации и консоль — пин туда не передаётся, текст ошибки готовит сервер
 *    и пина в нём нет (шаг 67).
 */
function PinForm({ personaId, onDone }: { personaId: string; onDone: () => void }) {
  const queryClient = useQueryClient();

  const form = useForm<PinFormValues>({
    initialValues: { pin: '', pinConfirm: '' },
    validate: zodFormValidator(pinFormSchema),
  });

  const save = useMutation({
    mutationFn: (pin: string) => personasApi.setPin(personaId, { pin }),
    gcTime: 0,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.personas.all });
      notify.success(T.pinSaved);
      onDone();
    },
    onError: (error) => {
      // Занятый пин — fieldErrors.pin без имени владельца (шаг 67); остальное —
      // нотификацией (pinKeyMismatch приходит готовым текстом сервера).
      if (!applyServerFieldErrors(form, error)) notify.error(error);
    },
  });

  return (
    <form onSubmit={form.onSubmit((values) => save.mutate(values.pin), revealFormErrors)}>
      <Stack gap="md">
        <PasswordInput label={T.pin} data-autofocus {...PIN_INPUT_PROPS} {...form.getInputProps('pin')} />
        <PasswordInput label={T.pinConfirm} {...PIN_INPUT_PROPS} {...form.getInputProps('pinConfirm')} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onDone}>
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
