import { z } from 'zod';
import type { AccessEventCategory } from '../events/access-catalog';
import type { EventSeverity } from '../events/severity';
import { entityIdSchema } from './common';
import type { DeviceConnectionState } from './device';
import { photoVariantQuerySchema } from './persona-photo';
import type { TerritoryMovement } from './territory';

/**
 * Фотоконтроль — живые кадры проходов по окну на устройство (право
 * `photoControl.view`). Окно показывает последний проход заданное оператором
 * время или до следующего прохода; истории нет — она в журнале.
 */

/** Устройство, которое можно открыть окном. */
export interface PhotoControlDevice {
  id: string;
  name: string;
  enabled: boolean;
  /**
   * Кадры проходов на устройстве (ADR-0017): `true` — снимаются; `false` —
   * выключены; `null` — не выбрано. Не `true` — окно объясняет, почему кадров нет.
   */
  passagePhotos: boolean | null;
  /** Состояние связи на момент запроса — точка в заголовке окна. */
  state: DeviceConnectionState;
}

/** Проход или отказ на устройстве — то, что охранник сверяет с лицом. */
export interface PhotoControlPassage {
  /** BIGINT строкой — ключ строки журнала. */
  id: string;
  occurredAt: string;
  /** Название из каталога кодов терминала. */
  title: string;
  category: Extract<AccessEventCategory, 'passage' | 'denied'>;
  severity: EventSeverity;
  personaId: string | null;
  /** ФИО; `null` — человека нет в системе (см. `deviceUserName`). */
  personaName: string | null;
  personaDeleted: boolean;
  departmentName: string | null;
  /** Имя или номер с терминала — у тех, кого в системе нет. */
  deviceUserName: string | null;
  employeeNo: string | null;
  cardNo: string | null;
  /** Способ прохода терминала как есть (`cardOrfaceOrPw`…). */
  verifyMode: string | null;
  /** Кадр прохода; `null` — кадра нет (проход картой, кадры выключены, срок истёк). */
  photoUrl: string | null;
  /** Фото сотрудника из базы; `null` — фото нет или сотрудник удалён. */
  personaPhotoUrl: string | null;
  /** Откуда и куда — «Снаружи → Офис» (ADR-0025, п. 8); `null` — направления нет. */
  movement: TerritoryMovement | null;
  /**
   * Сколько миллисекунд назад сервер принял проход — на момент ответа. От
   * этого, а не от `occurredAt`, считается время показа: часы браузера и
   * сервера могут расходиться, а строка терминала приходит с задержкой.
   */
  receivedAgoMs: number;
}

/**
 * Последний проход устройства, сколько бы времени ни прошло: сколько его
 * показывать, решает окно. `null` — у устройства проходов не было.
 */
export interface PhotoControlLatest {
  passage: PhotoControlPassage | null;
}

export const photoControlDeviceParamsSchema = z.object({
  deviceId: entityIdSchema,
});

export type PhotoControlDeviceParamsDto = z.infer<typeof photoControlDeviceParamsSchema>;

export const photoControlPersonaParamsSchema = z.object({
  personaId: entityIdSchema,
});

export type PhotoControlPersonaParamsDto = z.infer<typeof photoControlPersonaParamsSchema>;

/**
 * `?variant=` — как у фото сотрудника; `v` — sha файла, только для кэша
 * браузера (новое фото — новый URL), сервером не читается.
 */
export const photoControlPersonaPhotoQuerySchema = photoVariantQuerySchema.extend({
  v: z.string().max(64).optional(),
});

export type PhotoControlPersonaPhotoQueryDto = z.infer<typeof photoControlPersonaPhotoQuerySchema>;

/**
 * Свежая тревога двери для красной рамки окна (шаг 198, ADR-0036): только
 * устройство, название и время — без людей и строки журнала. Хватает права
 * `photoControl.view`: у охранника поста может не быть журнала.
 */
export interface PhotoControlDoorAlarm {
  /** Ключ тревоги — id строки журнала строкой; по нему оператор снимает рамку. */
  key: string;
  deviceId: string;
  /** «Взлом двери», «Дверь не закрыта вовремя» — из каталога кодов терминала. */
  title: string;
  occurredAt: string;
}
