import { Button, type ButtonProps } from '@mantine/core';
import type { MouseEventHandler } from 'react';
import { IconArrowLeft } from '../icons';

export interface BackButtonProps extends ButtonProps {
  onClick?: MouseEventHandler<HTMLButtonElement>;
}

/**
 * «← Назад» над заголовком экрана: тихая серая кнопка со стрелкой.
 * Одна на все карточки — стрелку в текст словаря не пиши.
 */
export function BackButton(props: BackButtonProps) {
  return (
    <Button
      variant="subtle"
      color="gray"
      size="compact-sm"
      leftSection={<IconArrowLeft size={15} />}
      w="fit-content"
      ml={-8}
      {...props}
    />
  );
}
