import { z } from 'zod';

/** Предел размера файла фото. Проверяется при чтении тела — до разбора изображения. */
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Предел числа пикселей по заголовку файла — защита от decompression bomb:
 * JPEG в 50 КБ с заголовком 30000×30000 развернулся бы в декодере превью
 * в гигабайты. 25 Мп с запасом покрывают снимок любого телефона.
 */
export const PHOTO_MAX_PIXELS = 25_000_000;

/** Меньшая сторона не короче — на меньшем изображении лица не различить. */
export const PHOTO_MIN_SIDE = 100;

/** Заявленный `Content-Type` загрузки. Сам тип файла сервер определяет по сигнатуре. */
export const PHOTO_ACCEPTED_TYPES = ['image/jpeg', 'image/png'] as const;

export type PhotoMimeType = (typeof PHOTO_ACCEPTED_TYPES)[number];

/** `GET /personas/:id/photo?variant=` — оригинал или превью. */
export const photoVariantQuerySchema = z.object({
  variant: z.enum(['full', 'thumb']).default('full'),
});

export type PhotoVariantQueryDto = z.infer<typeof photoVariantQuerySchema>;

/**
 * Приговор терминала фото: `unchecked` — ни один терминал его ещё не получал,
 * `accepted` — терминал записал лицо, `rejected` — отказал. Хранится у фото и
 * сбрасывается загрузкой другого файла (CHECK `persona_photos_terminal_verdict`).
 */
export const PHOTO_TERMINAL_VERDICTS = ['unchecked', 'accepted', 'rejected'] as const;
export type PhotoTerminalVerdict = (typeof PHOTO_TERMINAL_VERDICTS)[number];

/**
 * Почему терминал не принял фото — категория для оператора, а не код
 * терминала: кодов десятки, а совет один на категорию (CHECK
 * `persona_photos_reject_reason`).
 */
export const FACE_REJECT_REASONS = ['noFace', 'poorQuality', 'unreadable', 'tooLarge', 'other'] as const;
export type FaceRejectReason = (typeof FACE_REJECT_REASONS)[number];

/**
 * Отказы, после которых фото удаляется (CHECK `persona_photo_discards_reason`):
 * терминал разобрал картинку и сказал, что лицо на ней не годится. Остальные
 * только помечают фото: «не читается» и «слишком большой» — о файле, который
 * мы сами готовим и шлём (виновата может быть наша сборка запроса), «other» —
 * код не распознан. Удаление необратимо — только когда вина фото несомненна.
 */
export const FACE_DISCARD_REASONS = ['noFace', 'poorQuality'] as const satisfies readonly FaceRejectReason[];
export type FaceDiscardReason = (typeof FACE_DISCARD_REASONS)[number];

export function isFaceDiscardReason(reason: FaceRejectReason): reason is FaceDiscardReason {
  return (FACE_DISCARD_REASONS as readonly string[]).includes(reason);
}

/**
 * Коды отказа терминала по фото (subStatusCode ISAPI) → категория. Источник
 * кодов — таблица ошибок iFlow/Hikvision и разведка шага 85 (В10:
 * `SubpicAnalysisModelingError` — «на фото нет лица»).
 */
const FACE_REJECT_CODES: Readonly<Record<string, FaceRejectReason>> = {
  SubpicAnalysisModelingError: 'noFace',
  noFaceInPicture: 'noFace',
  faceDetectFailed: 'noFace',
  getHumanFaceFrameFailed: 'noFace',
  'modelingFailed.': 'noFace',
  pictureModelingFailed: 'noFace',
  facePictureModelInvalid: 'noFace',
  poorFaceQuality: 'poorQuality',
  lowScore: 'poorQuality',
  detectionUndersSize: 'poorQuality',
  pictureDecodingFailed: 'unreadable',
  fileSizeExceedError: 'tooLarge',
  pictureSizeExceedLimit: 'tooLarge',
  fileSizeExceedLimit: 'tooLarge',
};

/** Категория отказа по коду терминала; незнакомый код или его отсутствие — `other`. */
export function faceRejectReasonOf(code: string | null | undefined): FaceRejectReason {
  return (code != null && Object.hasOwn(FACE_REJECT_CODES, code) ? FACE_REJECT_CODES[code] : undefined) ?? 'other';
}

/** Что терминалы сказали о фото — для пометки у фото в карточке. */
export type PhotoTerminalCheck =
  | { verdict: 'unchecked' }
  | { verdict: 'accepted'; checkedAt: string }
  | {
      verdict: 'rejected';
      checkedAt: string;
      reason: FaceRejectReason;
      /** Код терминала как есть — для разбора с поставщиком; `null` — терминал кода не дал. */
      code: string | null;
      /** `null` — устройство с тех пор удалено; имя — снимок на момент отказа. */
      deviceId: string | null;
      deviceName: string;
    };

/**
 * Фото сотрудника в деталях. URL содержат `?v=<sha256>`: новое фото — новый
 * URL, поэтому ответ кэшируется навсегда (`immutable`).
 */
export interface PersonaPhotoInfo {
  url: string;
  /** Превью; если его нет (не установлен `vips`), сервер отдаст по нему оригинал. */
  thumbUrl: string;
  width: number;
  height: number;
  uploadedAt: string;
  terminalCheck: PhotoTerminalCheck;
}

/**
 * Фото удалено после явного отказа терминала (`FACE_DISCARD_REASONS`) — почему
 * у сотрудника нет фото. Есть, пока оператор не загрузил новое.
 */
export interface PhotoDiscardInfo {
  discardedAt: string;
  reason: FaceDiscardReason;
  /** Код терминала как есть; `null` — терминал кода не дал. */
  code: string | null;
  /** `null` — устройство с тех пор удалено; имя — снимок на момент отказа. */
  deviceId: string | null;
  deviceName: string;
}

/**
 * Свежий отказ терминала (`GET /personas/photo-rejections`) — для уведомления
 * на любом экране. Только отказ, который и сейчас в силе: заменённое фото
 * уведомлять уже не о чем.
 */
export interface PhotoRejectionNotice {
  personaId: string;
  fio: string;
  reason: FaceRejectReason;
  deviceId: string | null;
  deviceName: string;
  checkedAt: string;
  /** Фото удалено (явный отказ), а не только помечено «не подходит». */
  photoRemoved: boolean;
}
