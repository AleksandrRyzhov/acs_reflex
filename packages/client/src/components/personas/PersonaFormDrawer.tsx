import {
  Alert,
  Anchor,
  Button,
  Center,
  Drawer,
  Group,
  Loader,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
  ThemeIcon,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import {
  UI_MESSAGES,
  VALIDITY_MAX_DATE,
  VALIDITY_MIN_DATE,
  buildDepartmentTree,
  departmentPathNames,
  flattenDepartmentTree,
  savePersonaSchema,
  type PersonaDetail,
  type PersonaReference,
  type SavePersonaDto,
} from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { ChangeEvent, ReactNode } from 'react';
import { personasApi } from '../../api/personas';
import { ConfirmModal } from '../common/ConfirmModal';
import { IconBriefcase, IconNote, IconShieldCheck, IconUser } from '../icons';
import { isConfirmableError, useConfirmation } from '../../lib/confirmable';
import { applyServerFieldErrors, zodFormValidator } from '../../lib/forms';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';

export interface PersonaFormDrawerProps {
  opened: boolean;
  /** Отсутствует — форма создания, задано — форма изменения (данные из GET /personas/:id). */
  persona?: PersonaDetail;
  /**
   * Подразделение, подставляемое в форму создания (шаг 64): список
   * отфильтрован ровно по одному подразделению — новый сотрудник, скорее
   * всего, туда же. Для формы изменения не используется.
   */
  initialDepartmentId?: string;
  onClose: () => void;
}

/**
 * Drawer формы сотрудника (шаг 62) — справа от списка: полей больше, чем
 * помещается в модалку, а список при этом остаётся на виду.
 *
 * Сама форма монтируется только после загрузки справочника: `useForm`
 * запоминает начальные значения один раз, и группа доступа «по умолчанию»
 * (единственная) иначе не успела бы подставиться.
 */
export function PersonaFormDrawer({ opened, persona, initialDepartmentId, onClose }: PersonaFormDrawerProps) {
  const reference = useQuery({
    queryKey: queryKeys.personas.reference,
    queryFn: () => personasApi.reference(),
    enabled: opened,
  });

  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      title={
        <Stack gap={2}>
          <span>{persona ? UI_MESSAGES.personaForm.editTitle : UI_MESSAGES.personaForm.createTitle}</span>
          {/* В изменении — чьи данные правим; в создании — где выдаются идентификаторы. */}
          <Text size="xs" c="dimmed" fw={400}>
            {persona ? persona.fio : UI_MESSAGES.personaForm.createSubtitle}
          </Text>
        </Stack>
      }
      position="right"
      size={560}
    >
      {reference.isPending && (
        <Center py="xl">
          <Loader />
        </Center>
      )}

      {reference.isError && (
        <Alert color="red" title={reference.error.message}>
          <Button variant="light" onClick={() => reference.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {reference.isSuccess && (
        <PersonaForm
          persona={persona}
          initialDepartmentId={initialDepartmentId}
          reference={reference.data}
          onDone={onClose}
        />
      )}
    </Drawer>
  );
}

function toFormValues(
  persona: PersonaDetail | undefined,
  reference: PersonaReference,
  initialDepartmentId: string | undefined,
): SavePersonaDto {
  if (persona) {
    return {
      lastName: persona.lastName,
      firstName: persona.firstName,
      middleName: persona.middleName,
      personnelNumber: persona.personnelNumber,
      departmentId: persona.department.id,
      accessGroupId: persona.accessGroup.id,
      positionId: persona.position?.id ?? null,
      phone: persona.phone,
      note: persona.note,
      // Даты — строки 'ГГГГ-ММ-ДД' как есть, без new Date: иначе сдвиг на день по часовому поясу.
      validFrom: persona.validFrom,
      validUntil: persona.validUntil,
    };
  }

  // Единственная группа доступа выбрана по умолчанию: в большинстве
  // организаций она одна, и выбирать её для каждого нового сотрудника незачем.
  const onlyGroup = reference.accessGroups.length === 1 ? reference.accessGroups[0] : undefined;

  return {
    lastName: '',
    firstName: '',
    middleName: null,
    personnelNumber: null,
    departmentId: initialDepartmentId ?? '',
    accessGroupId: onlyGroup?.id ?? '',
    positionId: null,
    phone: null,
    note: null,
    validFrom: null,
    validUntil: null,
  };
}

const validatePersona = zodFormValidator(savePersonaSchema);

interface PersonaFormProps {
  persona?: PersonaDetail;
  initialDepartmentId?: string;
  reference: PersonaReference;
  onDone: () => void;
}

/**
 * Форма сотрудника — одна на создание и изменение. Идентификаторы (карты,
 * автономера, пин-код, фото) — шаги 65–69, здесь их нет.
 */
function PersonaForm({ persona, initialDepartmentId, reference, onDone }: PersonaFormProps) {
  const queryClient = useQueryClient();
  const isEdit = persona !== undefined;

  const form = useForm<SavePersonaDto>({
    initialValues: toFormValues(persona, reference, initialDepartmentId),
    validate: (values) => ({
      ...validatePersona(values),
      // Пустой выбор — «выберите…», а не общее «некорректный идентификатор» из схемы.
      ...(values.departmentId ? {} : { departmentId: UI_MESSAGES.personaForm.departmentRequired }),
      ...(values.accessGroupId ? {} : { accessGroupId: UI_MESSAGES.personaForm.accessGroupRequired }),
    }),
  });

  // persona.fioExists — сервер отвечает «можно, но уточните» (см. lib/confirmable.ts).
  const duplicate = useConfirmation<SavePersonaDto>();

  const departmentOptions = flattenDepartmentTree(buildDepartmentTree(reference.departments)).map(
    ({ item, level }) => ({ value: item.id, label: item.name, level }),
  );
  const positionOptions = reference.positions.map((position) => ({ value: position.id, label: position.name }));
  const accessGroupOptions = reference.accessGroups.map((group) => ({ value: group.id, label: group.name }));

  // Полный путь выбранного подразделения — иначе два «Склада» в разных цехах не отличить.
  const selectedDepartmentPath = form.values.departmentId
    ? departmentPathNames(reference.departments, form.values.departmentId).join(' / ')
    : null;

  const submit = useMutation({
    mutationFn: (dto: SavePersonaDto) => (isEdit ? personasApi.update(persona.id, dto) : personasApi.create(dto)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.personas.all });
      notify.success(isEdit ? UI_MESSAGES.personas.updated : UI_MESSAGES.personas.created);
      duplicate.clear();
      onDone();
    },
    onError: (error, values) => {
      if (isConfirmableError(error, 'persona.fioExists')) {
        duplicate.ask(error, values);
        return;
      }
      duplicate.clear();
      if (applyServerFieldErrors(form, error)) return;
      // Свой onError отключает общий показ ошибок в mutationCache — показываем сами.
      notify.error(error);
    },
  });

  const duplicateCount = duplicate.pending?.error.params?.count;
  const duplicatePersonaId = duplicate.pending?.error.params?.personaId;

  /** Поле, где пустая строка в форме означает null в DTO. */
  function nullableText(field: 'middleName' | 'personnelNumber' | 'phone' | 'note' | 'validFrom' | 'validUntil') {
    return {
      ...form.getInputProps(field),
      value: form.values[field] ?? '',
      onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        form.setFieldValue(field, event.currentTarget.value),
    };
  }

  return (
    <>
      <form onSubmit={form.onSubmit((values) => submit.mutate(values))}>
        <Stack gap={20}>
          <FormSection icon={<IconUser size={16} />} title={UI_MESSAGES.personaForm.sectionPerson}>
            <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="sm" verticalSpacing="sm">
              <TextInput
                label={UI_MESSAGES.personaForm.lastName}
                withAsterisk
                data-autofocus
                {...form.getInputProps('lastName')}
              />
              <TextInput label={UI_MESSAGES.personaForm.firstName} withAsterisk {...form.getInputProps('firstName')} />
              <TextInput label={UI_MESSAGES.personaForm.middleName} {...nullableText('middleName')} />
              <TextInput label={UI_MESSAGES.personaForm.personnelNumber} {...nullableText('personnelNumber')} />
            </SimpleGrid>
          </FormSection>

          <FormSection icon={<IconBriefcase size={16} />} title={UI_MESSAGES.personaForm.sectionWork}>
            <Select
              label={UI_MESSAGES.personaForm.department}
              placeholder={UI_MESSAGES.personaForm.departmentPlaceholder}
              withAsterisk
              searchable
              data={departmentOptions}
              value={form.values.departmentId || null}
              onChange={(value) => form.setFieldValue('departmentId', value ?? '')}
              error={form.errors.departmentId}
              // Полный путь — иначе два «Склада» в разных цехах не отличить.
              description={selectedDepartmentPath}
              inputWrapperOrder={['label', 'input', 'description', 'error']}
              // Отступ по уровню — через renderOption, а не пробелами в label:
              // пробелы в label сломали бы поиск по названию.
              renderOption={({ option }) => {
                const level = (option as { level?: number }).level ?? 0;
                return <span style={{ paddingLeft: level * 16 }}>{option.label}</span>;
              }}
              comboboxProps={{ withinPortal: true }}
            />
            <Select
              label={UI_MESSAGES.personaForm.position}
              placeholder={UI_MESSAGES.personaForm.noPosition}
              clearable
              searchable
              data={positionOptions}
              value={form.values.positionId}
              onChange={(value) => form.setFieldValue('positionId', value)}
              error={form.errors.positionId}
            />
          </FormSection>

          <FormSection icon={<IconShieldCheck size={16} />} title={UI_MESSAGES.personaForm.sectionAccess}>
            <Select
              label={UI_MESSAGES.personaForm.accessGroup}
              withAsterisk
              searchable
              data={accessGroupOptions}
              value={form.values.accessGroupId || null}
              onChange={(value) => form.setFieldValue('accessGroupId', value ?? '')}
              error={form.errors.accessGroupId}
            />
            <Stack gap={4}>
              <SimpleGrid cols={2} spacing="sm">
                <TextInput
                  type="date"
                  label={UI_MESSAGES.personaForm.validFrom}
                  min={VALIDITY_MIN_DATE}
                  max={VALIDITY_MAX_DATE}
                  {...nullableText('validFrom')}
                />
                <TextInput
                  type="date"
                  label={UI_MESSAGES.personaForm.validUntil}
                  min={VALIDITY_MIN_DATE}
                  max={VALIDITY_MAX_DATE}
                  {...nullableText('validUntil')}
                />
              </SimpleGrid>
              <Text size="xs" c="dimmed">
                {UI_MESSAGES.personaForm.validityHint}
              </Text>
            </Stack>
          </FormSection>

          <FormSection icon={<IconNote size={16} />} title={UI_MESSAGES.personaForm.sectionContacts}>
            <TextInput label={UI_MESSAGES.personaForm.phone} type="tel" {...nullableText('phone')} />
            <Textarea
              label={UI_MESSAGES.personaForm.note}
              placeholder={UI_MESSAGES.personaForm.notePlaceholder}
              autosize
              minRows={3}
              maxRows={8}
              description={UI_MESSAGES.personaForm.noteCounter((form.values.note ?? '').length, NOTE_MAX_LENGTH)}
              inputWrapperOrder={['label', 'input', 'description', 'error']}
              {...nullableText('note')}
            />
          </FormSection>
        </Stack>

        {/* Прилипает к низу шторки: сохранить можно, не прокручивая длинную форму. */}
        <Group justify="flex-end" gap="sm" className="rx-drawer-footer">
          <Button variant="default" onClick={onDone}>
            {UI_MESSAGES.common.cancel}
          </Button>
          <Button type="submit" loading={submit.isPending}>
            {UI_MESSAGES.common.save}
          </Button>
        </Group>
      </form>

      <ConfirmModal
        opened={duplicate.pending !== null}
        title={UI_MESSAGES.personaForm.duplicateTitle}
        message={
          duplicate.pending
            ? [
                duplicate.pending.error.message,
                typeof duplicateCount === 'number' ? UI_MESSAGES.personaForm.duplicateCount(duplicateCount) : null,
              ]
                .filter(Boolean)
                .join('. ')
            : ''
        }
        confirmLabel={UI_MESSAGES.personaForm.duplicateConfirm}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={submit.isPending}
        onConfirm={() =>
          duplicate.pending && submit.mutate({ ...duplicate.pending.values, confirmDuplicateFio: true })
        }
        onClose={duplicate.clear}
      >
        {typeof duplicatePersonaId === 'string' && (
          <Anchor
            // Новая вкладка: переход в этой унёс бы открытую форму с введёнными данными.
            // Link с target="_blank" не перехватывает клик — браузер открывает href сам.
            renderRoot={(props) => (
              <Link
                {...props}
                to="/personas/$personaId"
                params={{ personaId: duplicatePersonaId }}
                target="_blank"
                rel="noopener"
              />
            )}
          >
            {UI_MESSAGES.personaForm.duplicateOpen}
          </Anchor>
        )}
      </ConfirmModal>
    </>
  );
}

/** Длина примечания — как в savePersonaSchema (optionalText(1000)): счётчик под полем. */
const NOTE_MAX_LENGTH = 1000;

/** Раздел формы: иконка и заголовок, поля под ними. */
function FormSection({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <Stack gap="sm" className="rx-form-section">
      <Group gap={8} wrap="nowrap">
        <ThemeIcon variant="light" color="brand" size={26} radius="md">
          {icon}
        </ThemeIcon>
        <Text fw={600} size="sm">
          {title}
        </Text>
      </Group>
      {children}
    </Stack>
  );
}
