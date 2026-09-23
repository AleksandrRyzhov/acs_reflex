/**
 * Ключи запросов TanStack Query — общее место для хуков/api и карты
 * инвалидации SSE (`sse/invalidation-map.ts`), чтобы оба списка не могли
 * разойтись между собой.
 */
export const queryKeys = {
  users: {
    all: ['users'] as const,
    detail: (id: string) => ['users', id] as const,
  },
  sessions: {
    all: ['auth', 'sessions'] as const,
  },
  currentUser: ['auth', 'currentUser'] as const,
  activationStatus: ['activation', 'status'] as const,
  journal: {
    /** Первая страница журнала — единственная, которую SSE вправе инвалидировать (см. invalidation-map.ts). */
    firstPage: ['journal'] as const,
  },
  devices: {
    all: ['devices'] as const,
  },
  positions: {
    all: ['positions'] as const,
  },
  departments: {
    all: ['departments'] as const,
  },
  schedules: {
    all: ['schedules'] as const,
    detail: (id: string) => ['schedules', id] as const,
  },
  accessGroups: {
    all: ['accessGroups'] as const,
    detail: (id: string) => ['accessGroups', id] as const,
    reference: ['accessGroups', 'reference'] as const,
  },
} as const;
