import { z } from 'zod';

/** Нижняя и верхняя граница длины пароля оператора. */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

/**
 * Пароли, которые подбираются первыми, — короткий список из словарей
 * перебора (без внешней базы: запрет №2). Сравнение без учёта регистра.
 * Длинную фразу не режем верхней границей в 15 символов, как раньше:
 * пароль-фраза надёжнее короткого «сложного».
 */
const COMMON_PASSWORDS: ReadonlySet<string> = new Set([
  '12345678', '123456789', '1234567890', '87654321', '11111111', '00000000', '12341234', '11223344',
  'password', 'password1', 'passw0rd', 'qwertyui', 'qwerty123', 'qwerty12', '1q2w3e4r', '1qaz2wsx',
  'zaq12wsx', 'asdfghjk', 'abcd1234', 'iloveyou', 'admin123', 'admin1234', 'administrator', 'welcome1',
  'letmein1', 'changeme', 'reflex123', 'йцукенгш', 'пароль123', 'qazwsxedc', 'superman', 'football',
]);

/** Требования к паролю оператора: 8–128 символов и не из словаря частых паролей. */
export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Пароль должен быть не короче ${PASSWORD_MIN_LENGTH} символов`)
  .max(PASSWORD_MAX_LENGTH, `Пароль должен быть не длиннее ${PASSWORD_MAX_LENGTH} символов`)
  .refine((value) => !COMMON_PASSWORDS.has(value.toLowerCase()), {
    message: 'Слишком простой пароль: он есть в словарях подбора',
  });

export const loginSchema = z
  .string()
  .trim()
  .min(3, 'Логин должен быть не короче 3 символов')
  .max(50, 'Логин слишком длинный')
  .regex(
    /^[a-zA-Z0-9._-]+$/,
    'Логин может содержать только латинские буквы, цифры, точку, дефис и подчёркивание',
  );

/**
 * Лицензионный ключ.
 *
 * Отдельная проверка на код оборудования: их легко перепутать, оба
 * показываются на одной странице. Без неё пользователь получил бы
 * «ключ повреждён» и не понял, что вставил не ту строку.
 */
export const licenseKeySchema = z
  .string()
  .trim()
  .min(1, 'Введите лицензионный ключ')
  .refine((value) => !value.includes('|'), {
    message:
      'Похоже, это код оборудования, а не лицензионный ключ. ' +
      'Отправьте код поставщику и вставьте сюда полученный ключ.',
  })
  .refine((value) => value.includes('.'), {
    message: 'Ключ повреждён: в нём должна быть точка, разделяющая две части',
  });

/** Данные для активации системы. */
export const activateSchema = z
  .object({
    licenseKey: licenseKeySchema,
    login: loginSchema,
    password: passwordSchema,
    passwordConfirm: z.string(),
  })
  .refine((data) => data.password === data.passwordConfirm, {
    message: 'Пароли не совпадают',
    path: ['passwordConfirm'],
  });

export type ActivateDto = z.infer<typeof activateSchema>;

/**
 * Код первичной настройки: 12 символов base32 Крокфорда (без I, L, O, U),
 * печатается группами `XXXX-XXXX-XXXX`. Выпускает `install-license.ts` на
 * производстве, хранится только его хэш; без кода форму настройки занял бы
 * первый, кто откроет адрес устройства в сети заказчика.
 */
export const SETUP_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const SETUP_CODE_LENGTH = 12;

/**
 * Код в каноническом виде: верхний регистр, без пробелов и дефисов,
 * O → 0, I и L → 1 (их легко перепутать при диктовке и с наклейки).
 */
export function normalizeSetupCode(value: string): string {
  return value
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
}

/** Код для показа и печати: группами по четыре. */
export function formatSetupCode(code: string): string {
  return normalizeSetupCode(code).replace(/(.{4})(?=.)/g, '$1-');
}

export const setupCodeSchema = z
  .string()
  .trim()
  .min(1, 'Введите код настройки')
  .refine((value) => normalizeSetupCode(value).length === SETUP_CODE_LENGTH, {
    message: `Код настройки — ${SETUP_CODE_LENGTH} символов, например ABCD-EFGH-JKMN`,
  });

/**
 * Данные для первоначальной настройки фабрично активированного
 * устройства: лицензия уже записана на производстве, нужен только
 * администратор — и код настройки с наклейки устройства.
 */
export const setupSchema = z
  .object({
    setupCode: setupCodeSchema,
    login: loginSchema,
    password: passwordSchema,
    passwordConfirm: z.string(),
  })
  .refine((data) => data.password === data.passwordConfirm, {
    message: 'Пароли не совпадают',
    path: ['passwordConfirm'],
  });

export type SetupDto = z.infer<typeof setupSchema>;

/** Замена лицензионного ключа: после замены оборудования или окончания grace-периода. */
export const replaceLicenseSchema = z.object({
  licenseKey: licenseKeySchema,
});

export type ReplaceLicenseDto = z.infer<typeof replaceLicenseSchema>;

/**
 * Этап, на котором находится система. Клиент по нему выбирает экран.
 *
 *  - `activation` — лицензии нет: форма ключа и создания администратора
 *    (продажа ПО без оборудования);
 *  - `relicense` — лицензия записана, но не подходит к оборудованию, а
 *    администратора ещё нет: только поле нового ключа;
 *  - `setup` — лицензия записана на производстве, администратора нет:
 *    форма администратора с кодом настройки;
 *  - `ready` — система настроена, показывается обычный интерфейс (при
 *    недействительной лицензии — в ограниченном режиме, см. `restricted`).
 */
export type SystemStage = 'activation' | 'relicense' | 'setup' | 'ready';

/** Состояние системы — отдаётся до активации, чтобы клиент выбрал экран. */
export interface ActivationStatus {
  /** Этап работы системы. */
  stage: SystemStage;
  activated: boolean;
  /** Оборудование частично заменено — работаем с предупреждением. */
  degraded: boolean;
  /** Сколько дней осталось до окончания grace-периода. */
  graceDaysLeft?: number;
  /**
   * Ограниченный режим (ADR-0027): лицензия записана, но недействительна —
   * оборудование другое или grace-период истёк. Работают вход, журнал,
   * управление дверями и отзыв доступа; остальное — `license.restricted`.
   */
  restricted: boolean;
  /**
   * Отпечаток оборудования для запроса ключа у вендора. Отдаётся, только
   * когда ключ нужен: нет лицензии, она не подходит или скоро перестанет.
   */
  hwid?: {
    cpuSerial: string;
    mac: string;
    sdCid: string;
    /** Готовая строка для передачи вендору. */
    display: string;
  };
}
