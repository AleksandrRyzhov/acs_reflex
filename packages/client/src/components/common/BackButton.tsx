import { Button, type ButtonProps } from '@mantine/core';
import type { MouseEventHandler } from 'react';
import { IconArrowLeft } from '../icons';

export interface BackButtonProps extends ButtonProps {
  onClick?: MouseEventHandler<HTMLButtonElement>;
}

/**
 * «← Назад» над заголовком экрана: тихая кнопка со стрелкой — читается как путь, а не как ещё одно действие.
 * Одна на все карточки — стрелку в текст словаря не пиши.
 */
export function BackButton(props: BackButtonProps) {
  return (
    <Button
      variant="subtle"
      color="gray"
      size="xs"
      ml={-8}
      leftSection={<IconArrowLeft size={15} />}
      w="fit-content"
      {...props}
    />
  );
}
