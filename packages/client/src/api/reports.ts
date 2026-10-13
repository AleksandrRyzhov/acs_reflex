import {
  type ReportDocumentPublic,
  type ReportResult,
  type ReportType,
  type ReportVerifyResult,
} from '@reflex/shared';
import { api, apiRequestBlob } from './client';

/**
 * Параметры отчёта для строки запроса — как в URL экрана (`report-search.ts`):
 * списки через запятую, `includeNested` — `0`, только когда выключено.
 */
export type ReportQueryParams = Record<string, string | undefined>;

/** Выгруженный документ: файл, имя для сохранения и номер (`XXXX-XXXX-XXXX`). */
export interface ReportPdf {
  blob: Blob;
  fileName: string;
  documentNumber: string;
}

export const reportsApi = {
  run: (type: ReportType, query: ReportQueryParams) => api.get<ReportResult>(`/reports/${type}`, { query }),

  /** `POST`: каждая выгрузка — новый документ с номером и записью в журнале (шаг 143). */
  async pdf(type: ReportType, query: ReportQueryParams): Promise<ReportPdf> {
    const { blob, headers } = await apiRequestBlob(`/reports/${type}/pdf`, { method: 'POST', query });
    const documentNumber = headers.get('x-document-number') ?? '';
    return { blob, documentNumber, fileName: fileNameOf(headers.get('content-disposition')) ?? `report-${documentNumber}.pdf` };
  },
};

/** Проверка документа (шаг 143) — без входа в систему. */
export const verifyApi = {
  byNumber: (number: string) => api.get<ReportDocumentPublic>(`/verify/${encodeURIComponent(number)}`),

  /**
   * Файл — сырым телом. Тип — всегда `octet-stream`: у файла без расширения
   * или чужого типа браузер дал бы пустой или другой, и сервер ответил бы
   * «неподдерживаемый тип» вместо честного «не совпадает».
   */
  byFile: (file: Blob) =>
    api.post<ReportVerifyResult>('/verify', new Blob([file], { type: 'application/octet-stream' })),
};

/** Имя из `Content-Disposition`: `filename*` (UTF-8, по-русски), иначе `filename`. */
function fileNameOf(header: string | null): string | null {
  if (!header) return null;
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded);
    } catch {
      // Испорченное имя — берём ASCII-вариант ниже.
    }
  }
  return /filename="([^"]+)"/i.exec(header)?.[1] ?? null;
}
