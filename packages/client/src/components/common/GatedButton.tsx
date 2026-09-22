import { Button, type ButtonProps, Tooltip } from '@mantine/core';
import { UI_MESSAGES, type Permission } from '@reflex/shared';
import type { MouseEventHandler } from 'react';
import { usePermission } from '../../hooks/usePermission';

export interface GatedButtonProps extends ButtonProps {
  permission: Permission;
  onClick?: MouseEventHandler<HTMLButtonElement>;
  type?: 'button' | 'submit' | 'reset';
}

/**
 * Кнопка действия в справочнике.
 *
 * В отличие от `PermissionGate` (прячет содержимое), эта кнопка при
 * нехватке права остаётся на месте, но становится неактивной и
 * показывает подсказку — так требует сквозной сценарий приёмки №4
 * («недоступные разделы скрыты, кнопки дизейблены»), в отличие от
 * экрана пользователей (шаг 32), который кнопки прячет.
 *
 * Tooltip не всплывает над `disabled`-кнопкой (события мыши до неё не
 * доходят), поэтому оборачиваем в span — см. документацию Mantine,
 * раздел «Tooltip → disabled button».
 */
export function GatedButton({ permission, disabled, ...props }: GatedButtonProps) {
  const allowed = usePermission(permission);

  if (allowed) {
    return <Button disabled={disabled} {...props} />;
  }

  return (
    <Tooltip label={UI_MESSAGES.common.noPermission}>
      <span>
        <Button disabled data-disabled {...props} />
      </span>
    </Tooltip>
  );
}
