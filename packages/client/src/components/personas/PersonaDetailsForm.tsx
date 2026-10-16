import {
  ActionIcon,
  Alert,
  Anchor,
  Button,
  Center,
  Group,
  Kbd,
  Loader,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
  ThemeIcon,
  Tooltip,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { useHotkeys } from '@mantine/hooks';
import {
  PERSONA_GENDERS,
  UI_MESSAGES,
  VALIDITY_MAX_DATE,
  VALIDITY_MIN_DATE,
  departmentPathNames,
  savePersonaSchema,
  type PersonaDetail,
  type PersonaGender,
  type PersonaReference,
  type SavePersonaDto,
} from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useBlocker, useCanGoBack, useNavigate, useRouter } from '@tanstack/react-router';
import { type ChangeEvent, type ReactNode, useEffect } from 'react';
import { personasApi } from '../../api/personas';
import { usePermission } from '../../hooks/usePermission';
import { ConfirmModal } from '../common/ConfirmModal';
import { departmentOptions, renderDepartmentOption } from '../departments/department-options';
import { SectionCard } from '../common/SectionCard';
import {
  IconBriefcase,
  IconExternalLink,
  IconIdBadge,
  IconMail,
  IconNote,
  IconPhone,
  IconShieldCheck,
  IconTelegram,
  IconUser,
} from '../icons';
import { isConfirmableError, useConfirmation } from '../../lib/confirmable';
import { applyServerFieldErrors, revealFormErrors, zodFormValidator } from '../../lib/forms';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';

const T = UI_MESSAGES.personaForm;

const genderOptions = PERSONA_GENDERS.map((value) => ({ value, label: T.genders[value] }));

export interface PersonaDetailsFormProps {
  /** Отсутствует — создание (пустые поля), задано — профиль существующего (данные из GET /personas/:id). */
  persona?: PersonaDetail;
  /**
   * Подразделение, подставляемое при создании (шаг 64): список был
   * отфильтрован ровно по одному подразделению — новый сотрудник, скорее
   * всего, туда же. Для существующего не используется.
   */
  initialDepartmentId?: string;
}

/**
 * Данные сотрудника прямо в профиле — один блок на создание и изменение.
 * Поля редактируются на месте; полоса «Сохранить» появляется, когда есть
 * несохранённые правки (при создании — всегда). Без права изменения поля
 * только для чтения.
 *
 * Сама форма монтируется только после загрузки справочника: `useForm`
 * запоминает начальные значения один раз, и группа доступа «по умолчанию»
 * (единственная) иначе не успела бы подставиться.
 */
export function PersonaDetailsForm({ persona, initialDepartmentId }: PersonaDetailsFormProps) {
  const reference = useQuery({
    queryKey: queryKeys.personas.reference,
    queryFn: () => personasApi.reference(),
  });

  return (
    <SectionCard title={T.sectionTitle} icon={<IconIdBadge size={16} />}>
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
        <PersonaForm persona={persona} initialDepartmentId={initialDepartmentId} reference={reference.data} />
      )}
    </SectionCard>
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
      gender: persona.gender,
      personnelNumber: persona.personnelNumber,
      departmentId: persona.department.id,
      accessGroupId: persona.accessGroup.id,
      positionId: persona.position?.id ?? null,
      phone: persona.phone,
      email: persona.email,
      telegram: persona.telegram,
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
    gender: 'male',
    personnelNumber: null,
    departmentId: initialDepartmentId ?? '',
    accessGroupId: onlyGroup?.id ?? '',
    positionId: null,
    phone: null,
    email: null,
    telegram: null,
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
}

function PersonaForm({ persona, initialDepartmentId, reference }: PersonaFormProps) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const isEdit = persona !== undefined;
  const canSave = usePermission(isEdit ? 'personas.update' : 'personas.create');

  const form = useForm<SavePersonaDto>({
    initialValues: toFormValues(persona, reference, initialDepartmentId),
    validate: (values) => ({
      ...validatePersona(values),
      // Пустой выбор — «выберите…», а не общее «некорректный идентификатор» из схемы.
      ...(values.departmentId ? {} : { departmentId: T.departmentRequired }),
      ...(values.accessGroupId ? {} : { accessGroupId: T.accessGroupRequired }),
    }),
  });

  // Сотрудника изменили в другом окне (SSE перечитал карточку): нетронутая
  // форма подхватывает новые данные, а начатые правки оператора не затираются.
  useEffect(() => {
    if (!persona || form.isDirty()) return;
    const values = toFormValues(persona, reference, undefined);
    form.setValues(values);
    form.resetDirty(values);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [persona?.updatedAt]);

  // persona.fioExists — сервер отвечает «можно, но уточните» (см. lib/confirmable.ts).
  const duplicate = useConfirmation<SavePersonaDto>();

  const submit = useMutation({
    mutationFn: (dto: SavePersonaDto) => (isEdit ? personasApi.update(persona.id, dto) : personasApi.create(dto)),
    onSuccess: (saved, values) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.personas.all });
      notify.success(isEdit ? UI_MESSAGES.personas.updated : UI_MESSAGES.personas.created);
      duplicate.clear();
      form.resetDirty(values);
      // Новый сотрудник — сразу в его профиль: там выдаются карты, пин-код и фото.
      // replace — «назад» ведёт к списку, а не на пустую форму создания.
      if (!isEdit) {
        void navigate({ to: '/personas/$personaId', params: { personaId: saved.id }, replace: true, ignoreBlocker: true });
      }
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

  const dirty = form.isDirty();
  const blocking = dirty && !submit.isPending;

  const save = form.onSubmit((values) => submit.mutate(values), revealFormErrors);

  // Ctrl+S / ⌘S — сохранить, не дотягиваясь до кнопки; работает и из поля ввода
  // (пустой список игнорируемых тегов). Без правок или без права — ничего не делает.
  useHotkeys(
    [
      [
        'mod+S',
        () => {
          if (canSave && (dirty || !isEdit) && !submit.isPending) save();
        },
      ],
    ],
    [],
  );

  // Уход из профиля с несохранёнными правками — спросить; закрытие вкладки — браузерное предупреждение.
  const leave = useBlocker({
    shouldBlockFn: () => blocking,
    enableBeforeUnload: () => blocking,
    disabled: !blocking,
    withResolver: true,
  });

  function cancel() {
    if (isEdit) {
      const values = toFormValues(persona, reference, undefined);
      form.setValues(values);
      form.resetDirty(values);
      form.clearErrors();
      return;
    }
    // Создание: назад, откуда пришли (список с его фильтрами), — с вопросом, если что-то введено.
    if (canGoBack) router.history.back();
    else void navigate({ to: '/personas' });
  }

  const departmentChoices = departmentOptions(reference.departments);
  const positionOptions = reference.positions.map((position) => ({ value: position.id, label: position.name }));
  const accessGroupOptions = reference.accessGroups.map((group) => ({ value: group.id, label: group.name }));

  // Полный путь выбранного подразделения — иначе два «Склада» в разных цехах не отличить.
  const selectedDepartmentPath = form.values.departmentId
    ? departmentPathNames(reference.departments, form.values.departmentId).join(' / ')
    : null;

  const duplicateCount = duplicate.pending?.error.params?.count;
  const duplicatePersonaId = duplicate.pending?.error.params?.personaId;

  const readOnly = !canSave;

  /** Поле, где пустая строка в форме означает null в DTO. */
  function nullableText(
    field: 'middleName' | 'personnelNumber' | 'phone' | 'email' | 'telegram' | 'note' | 'validFrom' | 'validUntil',
  ) {
    return {
      ...form.getInputProps(field),
      value: form.values[field] ?? '',
      onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        form.setFieldValue(field, event.currentTarget.value),
      readOnly,
    };
  }

  return (
    <>
      <form onSubmit={save}>
        <Stack gap={20}>
          <FormSection icon={<IconUser size={16} />} title={T.sectionPerson}>
            <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="sm" verticalSpacing="sm">
              <TextInput
                label={T.lastName}
                withAsterisk
                // Фокус в первое поле — только на пустой форме создания.
                autoFocus={!isEdit}
                readOnly={readOnly}
                {...form.getInputProps('lastName')}
              />
              <TextInput label={T.firstName} withAsterisk readOnly={readOnly} {...form.getInputProps('firstName')} />
              <TextInput label={T.middleName} {...nullableText('middleName')} />
              <Select
                label={T.gender}
                withAsterisk
                allowDeselect={false}
                readOnly={readOnly}
                data={genderOptions}
                value={form.values.gender}
                onChange={(value) => form.setFieldValue('gender', (value as PersonaGender | null) ?? 'male')}
                error={form.errors.gender}
              />
              <TextInput label={T.personnelNumber} {...nullableText('personnelNumber')} />
            </SimpleGrid>
          </FormSection>

          <FormSection icon={<IconBriefcase size={16} />} title={T.sectionWork}>
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm" verticalSpacing="sm">
              <Select
                label={T.department}
                placeholder={T.departmentPlaceholder}
                withAsterisk
                searchable
                readOnly={readOnly}
                data={departmentChoices}
                value={form.values.departmentId || null}
                onChange={(value) => form.setFieldValue('departmentId', value ?? '')}
                error={form.errors.departmentId}
                // Полный путь — иначе два «Склада» в разных цехах не отличить.
                description={selectedDepartmentPath}
                inputWrapperOrder={['label', 'input', 'description', 'error']}
                // Дерево с направляющими, папками и галочкой выбранного (department-options).
                renderOption={renderDepartmentOption}
                maxDropdownHeight={360}
                // Названия подразделений — не слова, подчёркивать их орфографией незачем.
                spellCheck={false}
              />
              <Select
                label={T.position}
                placeholder={T.noPosition}
                clearable={!readOnly}
                searchable
                readOnly={readOnly}
                data={positionOptions}
                value={form.values.positionId}
                onChange={(value) => form.setFieldValue('positionId', value)}
                error={form.errors.positionId}
              />
            </SimpleGrid>
          </FormSection>

          <FormSection icon={<IconShieldCheck size={16} />} title={T.sectionAccess}>
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm" verticalSpacing="sm">
              <Select
                label={T.accessGroup}
                withAsterisk
                searchable
                readOnly={readOnly}
                data={accessGroupOptions}
                value={form.values.accessGroupId || null}
                onChange={(value) => form.setFieldValue('accessGroupId', value ?? '')}
                error={form.errors.accessGroupId}
              />
              <TextInput
                type="date"
                label={T.validFrom}
                min={VALIDITY_MIN_DATE}
                max={VALIDITY_MAX_DATE}
                {...nullableText('validFrom')}
              />
              <TextInput
                type="date"
                label={T.validUntil}
                min={VALIDITY_MIN_DATE}
                max={VALIDITY_MAX_DATE}
                {...nullableText('validUntil')}
              />
            </SimpleGrid>
            <Text size="xs" c="dimmed">
              {T.validityHint}
            </Text>
          </FormSection>

          <FormSection icon={<IconNote size={16} />} title={T.sectionContacts}>
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm" verticalSpacing="sm">
              <TextInput
                label={T.phone}
                type="tel"
                leftSection={<IconPhone size={16} />}
                rightSection={<ContactLink href={savedContact(persona?.phone, form.values.phone, (v) => `tel:${v}`)} label={T.callPhone} />}
                {...nullableText('phone')}
              />
              <TextInput
                label={T.email}
                type="email"
                placeholder={readOnly ? undefined : T.emailPlaceholder}
                leftSection={<IconMail size={16} />}
                rightSection={<ContactLink href={savedContact(persona?.email, form.values.email, (v) => `mailto:${v}`)} label={T.writeEmail} />}
                {...nullableText('email')}
              />
              <TextInput
                label={T.telegram}
                placeholder={readOnly ? undefined : T.telegramPlaceholder}
                leftSection={<IconTelegram size={16} />}
                rightSection={
                  <ContactLink href={savedContact(persona?.telegram, form.values.telegram, (v) => `https://t.me/${v}`)} label={T.openTelegram} />
                }
                {...nullableText('telegram')}
              />
            </SimpleGrid>
            <Textarea
              label={T.note}
              placeholder={readOnly ? undefined : T.notePlaceholder}
              autosize
              minRows={3}
              maxRows={8}
              description={readOnly ? undefined : T.noteCounter((form.values.note ?? '').length, NOTE_MAX_LENGTH)}
              inputWrapperOrder={['label', 'input', 'description', 'error']}
              {...nullableText('note')}
            />
          </FormSection>
        </Stack>

        {/* Прилипает к низу экрана: сохранить можно, не прокручивая профиль. */}
        {canSave && (!isEdit || dirty) && (
          <Group justify="space-between" gap="sm" className="rx-savebar">
            <Text size="sm" c="dimmed">
              {isEdit ? T.unsavedChanges : null} <Kbd size="xs">{T.saveHotkey}</Kbd>
            </Text>
            <Group gap="sm">
              <Button variant="default" onClick={cancel}>
                {UI_MESSAGES.common.cancel}
              </Button>
              <Button type="submit" loading={submit.isPending}>
                {isEdit ? UI_MESSAGES.common.save : T.create}
              </Button>
            </Group>
          </Group>
        )}
      </form>

      <ConfirmModal
        opened={leave.status === 'blocked'}
        title={T.leaveTitle}
        message={T.leaveMessage}
        confirmLabel={T.leaveConfirm}
        cancelLabel={UI_MESSAGES.common.cancel}
        onConfirm={() => leave.proceed?.()}
        onClose={() => leave.reset?.()}
      />

      <ConfirmModal
        opened={duplicate.pending !== null}
        title={T.duplicateTitle}
        message={
          duplicate.pending
            ? [
                duplicate.pending.error.message,
                typeof duplicateCount === 'number' ? T.duplicateCount(duplicateCount) : null,
              ]
                .filter(Boolean)
                .join('. ')
            : ''
        }
        confirmLabel={T.duplicateConfirm}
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
            {T.duplicateOpen}
          </Anchor>
        )}
      </ConfirmModal>
    </>
  );
}

/** Длина примечания — как в savePersonaSchema (optionalText(1000)): счётчик под полем. */
const NOTE_MAX_LENGTH = 1000;

/**
 * Ссылка для контакта — только на сохранённое значение и пока его не правят:
 * сервер нормализует ввод (у Telegram — без «@» и t.me/), и ссылка на
 * недописанный адрес вела бы не туда.
 */
function savedContact(
  saved: string | null | undefined,
  current: string | null,
  toHref: (value: string) => string,
): string | null {
  return saved && current === saved ? toHref(saved) : null;
}

/** Кнопка в поле контакта: позвонить, написать, открыть чат. */
function ContactLink({ href, label }: { href: string | null; label: string }) {
  if (href === null) return null;
  return (
    <Tooltip label={label} withArrow openDelay={300}>
      <ActionIcon
        component="a"
        href={href}
        target={href.startsWith('https:') ? '_blank' : undefined}
        rel="noopener noreferrer"
        variant="subtle"
        color="gray"
        size="sm"
        aria-label={label}
      >
        <IconExternalLink size={15} />
      </ActionIcon>
    </Tooltip>
  );
}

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
