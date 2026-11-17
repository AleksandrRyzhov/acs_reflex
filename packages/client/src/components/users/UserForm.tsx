import { Button, Checkbox, Divider, Group, PasswordInput, Stack, Switch, Text, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import {
  ALL_PERMISSIONS,
  PERMISSION_CATALOG,
  UI_MESSAGES,
  createUserSchema,
  expandPermissions,
  updateUserSchema,
  type CreateUserDto,
  type Permission,
  type UpdateUserDto,
  type UserDetail,
} from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../../api/client';
import { USERS_KEY, usersApi } from '../../api/users';
import { notify } from '../../lib/notify';
import { useFeatures } from '../../hooks/useFeature';
import { usePermissions } from '../../hooks/usePermission';
import { FeatureGate } from '../FeatureGate';
import { UserIntercomNumbers } from '../intercom/UserIntercomNumbers';
import { togglePermission, visiblePermissionGroups } from './permission-form';
import { revealFormErrors } from '../../lib/forms';

const PERMISSION_TITLES: Record<Permission, string> = Object.fromEntries(
  Object.entries(PERMISSION_CATALOG).map(([key, value]) => [key, value.title]),
) as Record<Permission, string>;

interface UserFormValues {
  login: string;
  password: string;
  displayName: string;
  isActive: boolean;
  permissions: Permission[];
}

export interface UserFormProps {
  /** Отсутствует — форма создания, задан — форма изменения. */
  user?: UserDetail;
  onSuccess: () => void;
}

/**
 * Форма пользователя — одна и на создание, и на изменение (см. шаг 32).
 * Пароль при изменении не показывается: у него отдельный эндпоинт
 * и отдельная модалка (ChangePasswordModal), чтобы не путать «оставить
 * пустым — не менять» с обычной валидацией.
 */
export function UserForm({ user, onSuccess }: UserFormProps) {
  const queryClient = useQueryClient();
  const actorPermissions = usePermissions();
  const isEdit = user !== undefined;

  const form = useForm<UserFormValues>({
    initialValues: {
      login: user?.login ?? '',
      password: '',
      displayName: user?.displayName ?? '',
      isActive: user?.isActive ?? true,
      permissions: user?.permissions ?? [],
    },
    validate: (values) => {
      const schema = isEdit ? updateUserSchema : createUserSchema;
      const result = schema.safeParse(isEdit ? withoutPassword(values) : values);
      if (result.success) return {};

      const errors: Record<string, string> = {};
      for (const issue of result.error.issues) {
        errors[issue.path.join('.')] ??= issue.message;
      }
      return errors;
    },
  });

  const submit = useMutation({
    mutationFn: (values: UserFormValues) => {
      if (isEdit) {
        const dto: UpdateUserDto = {
          login: values.login,
          displayName: values.displayName,
          isActive: values.isActive,
          permissions: values.permissions,
        };
        return usersApi.update(user.id, dto);
      }

      const dto: CreateUserDto = {
        login: values.login,
        password: values.password,
        displayName: values.displayName,
        isActive: values.isActive,
        permissions: values.permissions,
      };
      return usersApi.create(dto);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: USERS_KEY });
      notify.success(isEdit ? UI_MESSAGES.users.updated : UI_MESSAGES.users.created);
      onSuccess();
    },
    onError: (error) => {
      if (error instanceof ApiError && error.fieldErrors) {
        form.setErrors(error.fieldErrors);
        return;
      }
      // Свой onError отключает общую нотификацию mutationCache — показываем сами
      // (например, «права цели шире ваших» приходит без полей).
      notify.error(error);
    },
  });

  // Суперадмина показываем как «всё отмечено и дизейблено» — его права
  // не хранятся строками и через эту форму не редактируются (см.
  // UsersService.update — карточку суперадмина, кроме него самого,
  // изменить нельзя вовсе, но форму открыть можно только для просмотра).
  const permissionsLocked = user?.isSuperadmin === true;

  return (
    <form
      onSubmit={form.onSubmit((values) =>
        submit.mutate(permissionsLocked ? { ...values, permissions: [...ALL_PERMISSIONS] } : values), revealFormErrors,
      )}
    >
      <Stack gap="md">
        <TextInput
          label={UI_MESSAGES.common.login}
          autoComplete="off"
          data-autofocus
          {...form.getInputProps('login')}
        />

        {!isEdit && (
          <PasswordInput
            label={UI_MESSAGES.common.password}
            description={UI_MESSAGES.common.passwordHint}
            autoComplete="new-password"
            {...form.getInputProps('password')}
          />
        )}

        <TextInput label={UI_MESSAGES.users.displayName} {...form.getInputProps('displayName')} />

        <Switch
          label={UI_MESSAGES.users.isActive}
          {...form.getInputProps('isActive', { type: 'checkbox' })}
        />

        {/* Номера, где оператор адресат: домофония выключена — блока и запроса нет (ADR-0052). */}
        {user && (
          <FeatureGate feature="intercom">
            <UserIntercomNumbers userId={user.id} />
          </FeatureGate>
        )}

        <Divider label={UI_MESSAGES.users.permissionsTitle} labelPosition="left" />

        {permissionsLocked && (
          <Text size="sm" c="dimmed">
            {UI_MESSAGES.users.superadminPermissionsHint}
          </Text>
        )}

        <PermissionCheckboxes
          value={form.values.permissions}
          onChange={(permissions) => form.setFieldValue('permissions', permissions)}
          available={actorPermissions}
          locked={permissionsLocked}
        />

        {submit.isError && !(submit.error instanceof ApiError && submit.error.fieldErrors) && (
          <Text size="sm" c="red">
            {submit.error.message}
          </Text>
        )}

        <Group justify="flex-end" mt="xs">
          <Button type="submit" loading={submit.isPending}>
            {UI_MESSAGES.users.save}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

function withoutPassword(values: UserFormValues): Omit<UserFormValues, 'password'> {
  const { password: _password, ...rest } = values;
  return rest;
}

interface PermissionCheckboxesProps {
  value: Permission[];
  onChange: (permissions: Permission[]) => void;
  /** Эффективные права текущего оператора — определяют, что можно выдать. */
  available: ReadonlySet<Permission>;
  /** Все чекбоксы отмечены и недоступны (карточка суперадмина). */
  locked: boolean;
}

/**
 * Чекбоксы прав, сгруппированные по PERMISSION_GROUPS.
 *
 * Право, отмеченное с implies (например personas.update тянет
 * personas.view), автоматически включает и блокирует снятие
 * включённых им прав — иначе оператор снимет базовое право при
 * отмеченном производном и не поймёт, почему сервер вернул не тот
 * набор, что он выбрал (см. задание шага 32). Раскрытие — через
 * expandPermissions из shared, вторую копию этой логики не пишем.
 *
 * Группы выключенной функции (ADR-0052) не показываются, но их права из
 * набора не выбрасываются: `togglePermission` меняет только нажатое.
 */
function PermissionCheckboxes({ value, onChange, available, locked }: PermissionCheckboxesProps) {
  const features = useFeatures();
  const selected = locked ? new Set<Permission>(ALL_PERMISSIONS) : new Set(value);

  // Права, которые нельзя снять, потому что их включает какое-то
  // другое отмеченное право (кроме них самих).
  const requiredBy = new Set<Permission>();
  for (const permission of selected) {
    for (const implied of expandPermissions([permission])) {
      if (implied !== permission) requiredBy.add(implied);
    }
  }

  function toggle(permission: Permission, checked: boolean): void {
    onChange(togglePermission(value, permission, checked));
  }

  return (
    <Stack gap="sm">
      {visiblePermissionGroups(features).map((group) => (
        <div key={group.group}>
          <Text size="sm" fw={500} mb={4}>
            {group.title}
          </Text>
          <Stack gap={4} pl="sm">
            {group.permissions.map((permission) => {
              const isAvailable = available.has(permission);
              const isRequiredBy = requiredBy.has(permission);
              return (
                <Checkbox
                  key={permission}
                  label={PERMISSION_TITLES[permission]}
                  checked={selected.has(permission)}
                  disabled={locked || !isAvailable || isRequiredBy}
                  description={!isAvailable ? UI_MESSAGES.users.permissionDisabledHint : undefined}
                  onChange={(event) => toggle(permission, event.currentTarget.checked)}
                />
              );
            })}
          </Stack>
        </div>
      ))}
    </Stack>
  );
}
