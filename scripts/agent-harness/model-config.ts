/**
 * Единственное место, где задаются модели Harness.
 *
 * Идентификаторы сверены с `agent --list-models` 2026-12-17.
 * В каталоге Cursor CLI нет `xai/grok-4.7` и голого `grok-4.7`.
 * Ближайший зафиксированный вариант Grok 4.7 — `grok-4.7-high`.
 * `auto` — реальный id CLI («Auto»), а не подсказка в промпте.
 *
 * Репозиторий не может переключить уже открытый чат IDE.
 * Фактическая модель пишется в журнал только если процесс CLI её вернул.
 */
export const HARNESS_MODEL_CONFIG = {
  orchestrator: {
    provider: 'cursor',
    model: 'grok-4.7-high',
  },
  subagents: {
    provider: 'cursor',
    model: 'auto',
    defaultProvider: 'cursor',
    roleOverrides: {} as Readonly<Record<string, string>>,
  },
} as const;

export function modelForRole(role: string): { readonly provider: string; readonly model: string } {
  const override = HARNESS_MODEL_CONFIG.subagents.roleOverrides[role];
  return {
    provider: HARNESS_MODEL_CONFIG.subagents.provider,
    model: override ?? HARNESS_MODEL_CONFIG.subagents.model,
  };
}
