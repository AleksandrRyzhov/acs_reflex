import {
  encodePersonaFilter,
  type AssignCardDto,
  type AssignPlateDto,
  type BulkApplyResult,
  type BulkDeleteDto,
  type BulkPreview,
  type BulkPreviewDto,
  type BulkUpdateDto,
  type DeletedPersonaListQueryDto,
  type DeletedPersonaPage,
  type PersonaRestoreResult,
  type RestorePersonaDto,
  type PersonaCardInfo,
  type PersonaPhotoInfo,
  type PhotoRejectionNotice,
  type PersonaPlateInfo,
  type SetPinDto,
  type PersonaDepartmentCounts,
  type PersonaCardOwner,
  type PersonaDetail,
  type PersonaDeviceSync,
  type PersonaHistoryPage,
  type PersonaListPage,
  type PersonaListQueryDto,
  type PersonaReference,
  type SavePersonaDto,
} from '@reflex/shared';
import { api } from './client';

export const personasApi = {
  // `filter` в строку запроса идёт плоскими параметрами через
  // encodePersonaFilter (шаг 64) — тем же разбором, что и на сервере.
  list: ({ filter, ...params }: Partial<PersonaListQueryDto>) =>
    api.get<PersonaListPage>('/personas', { query: { ...params, ...(filter ? encodePersonaFilter(filter) : {}) } }),
  departmentCounts: () => api.get<PersonaDepartmentCounts>('/personas/department-counts'),
  reference: () => api.get<PersonaReference>('/personas/reference'),
  // Поиск по карте: владелец по точному номеру, 404 persona.cardNotFound — карты нет.
  byCard: (number: string) => api.get<PersonaCardOwner>('/personas/by-card', { query: { number } }),
  get: (id: string) => api.get<PersonaDetail>(`/personas/${id}`),
  // Сотрудник на устройствах (шаг 118): записан, ожидает, отказ терминала.
  devices: (id: string) => api.get<PersonaDeviceSync[]>(`/personas/${id}/devices`),
  photoRejections: () => api.get<PhotoRejectionNotice[]>('/personas/photo-rejections'),
  create: (dto: SavePersonaDto) => api.post<PersonaDetail>('/personas', dto),
  update: (id: string, dto: SavePersonaDto) => api.put<PersonaDetail>(`/personas/${id}`, dto),
  remove: (id: string) => api.delete<void>(`/personas/${id}`),
  // Корзина удалённых и восстановление (шаг 78).
  listDeleted: (params: Partial<DeletedPersonaListQueryDto>) =>
    api.get<DeletedPersonaPage>('/personas/deleted', { query: params }),
  restore: (id: string, dto: RestorePersonaDto) => api.post<PersonaRestoreResult>(`/personas/${id}/restore`, dto),
  // История изменений (шаг 71, лента — шаг 74).
  history: (id: string, cursor?: string) =>
    api.get<PersonaHistoryPage>(`/personas/${id}/history`, { query: { cursor } }),

  // Идентификаторы (шаги 65–68, экран — шаг 69).
  assignCard: (id: string, dto: AssignCardDto) => api.post<PersonaCardInfo>(`/personas/${id}/cards`, dto),
  revokeCard: (id: string, cardId: string) => api.delete<void>(`/personas/${id}/cards/${cardId}`),
  assignPlate: (id: string, dto: AssignPlateDto) => api.post<PersonaPlateInfo>(`/personas/${id}/plates`, dto),
  revokePlate: (id: string, plateId: string) => api.delete<void>(`/personas/${id}/plates/${plateId}`),
  // Ответ 204 без тела: о пине клиент узнаёт только hasPin из перечитанных деталей.
  setPin: (id: string, dto: SetPinDto) => api.put<void>(`/personas/${id}/pin`, dto),
  clearPin: (id: string) => api.delete<void>(`/personas/${id}/pin`),
  uploadPhoto: (id: string, file: File) => api.upload<PersonaPhotoInfo>(`/personas/${id}/photo`, file),
  removePhoto: (id: string) => api.delete<void>(`/personas/${id}/photo`),

  // Массовые операции (шаги 75–76, страница — шаг 77).
  bulkPreview: (dto: BulkPreviewDto) => api.post<BulkPreview>('/personas/bulk/preview', dto),
  bulkUpdate: (dto: BulkUpdateDto) => api.post<BulkApplyResult>('/personas/bulk/update', dto),
  bulkDelete: (dto: BulkDeleteDto) => api.post<BulkApplyResult>('/personas/bulk/delete', dto),
};
