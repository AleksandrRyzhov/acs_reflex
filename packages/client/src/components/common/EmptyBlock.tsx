import { EmptyState } from '@mantine/core';
import type { ReactNode } from 'react';

export interface EmptyBlockProps {
  title: string;
  description?: string;
  icon?: ReactNode;
  /** Кнопка первого действия («Добавить …»). */
  action?: ReactNode;
}

/**
 * Пустой список: иконка в круге, заголовок, подсказка и кнопка первого действия.
 * Одна разметка на все экраны — не собирай пустое состояние из Text вручную.
 */
export function EmptyBlock({ title, description, icon, action }: EmptyBlockProps) {
  return (
    <div className="rx-empty">
      <EmptyState variant="light" icon={icon} title={title} description={description} size="sm">
        {action && <EmptyState.Actions>{action}</EmptyState.Actions>}
      </EmptyState>
    </div>
  );
}
