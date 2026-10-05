import { Button, type ButtonProps } from '@mantine/core';
import type { MouseEventHandler } from 'react';
import { IconArrowLeft } from '../icons';

export interface BackButtonProps extends ButtonProps {
  onClick?: MouseEventHandler<HTMLButtonElement>;
}

/**
 * «← Назад» над заголовком экрана: кнопка с обводкой и стрелкой — заметна, но не спорит с главной.
 * Одна на все карточки — стрелку в текст словаря не пиши.
 */
export function BackButton(props: BackButtonProps) {
  return (
    <Button
      variant="default"
      size="xs"
      leftSection={<IconArrowLeft size={15} />}
      w="fit-content"
      {...props}
    />
  );
}
