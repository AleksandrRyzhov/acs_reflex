/**
 * Единственное место, где задаются модели Harness.
 *
 * Живые вызовы Cursor CLI 2026-12-17, план Free:
 * - `grok-4.7-high`, `grok-4.7`, `grok-4.7-low` — exit code 1, ActionRequiredError;
 * - `grok-4.7-medium` — exit code 0, поле `result` есть, поля модели в JSON нет;
 * - `auto` — exit code 0, тот же формат JSON.
 * Оркестратор запускается только с проверенным id. Субагенты — `auto`.
 * Репозиторий не переключает уже открытый чат IDE.
 */
export const HARNESS_MODEL_CONFIG = {
  orchestrator: {
    provider: 'cursor',
    model: 'grok-4.7-medium',
  },
  subagents: {
    provider: 'cursor',
    model: 'auto',
    defaultProvider: 'cursor',
    roleOverrides: {} as Readonly<Record<string, string>>,
  },
} as const;

export const ORCHESTRATOR_MODELS_REJECTED_BY_CLI = ['grok-4.7-high', 'grok-4.7', 'grok-4.7-low'] as const;

export function modelForOrchestrator(): { readonly provider: string; readonly model: string } {
  return {
    provider: HARNESS_MODEL_CONFIG.orchestrator.provider,
    model: HARNESS_MODEL_CONFIG.orchestrator.model,
  };
}

export function modelForRole(role: string): { readonly provider: string; readonly model: string } {
  const override = HARNESS_MODEL_CONFIG.subagents.roleOverrides[role];
  return {
    provider: HARNESS_MODEL_CONFIG.subagents.provider,
    model: override ?? HARNESS_MODEL_CONFIG.subagents.model,
  };
}
