import { z } from 'zod';

/**
 * Требования к паролю главного администратора.
 *
 * Длина 6–15 символов, обязательны заглавная буква, цифра
 * и спецсимвол. Проверки идут отдельными правилами, а не одним
 * регулярным выражением: так пользователь видит, чего именно
 * не хватает, вместо общего «пароль не подходит».
 */
export const passwordSchema = z
  .string()
  .min(6, 'Пароль должен быть не короче 6 символов')
  .max(15, 'Пароль должен быть не длиннее 15 символов')
  .refine((value) => /[A-ZА-ЯЁ]/.test(value), {
    message: 'Добавьте хотя бы одну заглавную букву',
  })
  .refine((value) => /[0-9]/.test(value), {
    message: 'Добавьте хотя бы одну цифру',
  })
  // Спецсимвол — всё, что не буква и не цифра: перечислять конкретные
  // символы значило бы запрещать остальные без причины.
  .refine((value) => /[^\p{L}\p{N}]/u.test(value), {
    message: 'Добавьте хотя бы один спецсимвол, например ! @ # $ %',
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
 * Данные для первоначальной настройки фабрично активированного
 * устройства: лицензия уже записана на производстве, нужен только
 * администратор.
 */
export const setupSchema = z
  .object({
    login: loginSchema,
    password: passwordSchema,
    passwordConfirm: z.string(),
  })
  .refine((data) => data.password === data.passwordConfirm, {
    message: 'Пароли не совпадают',
    path: ['passwordConfirm'],
  });

export type SetupDto = z.infer<typeof setupSchema>;

/**
 * Этап, на котором находится система. Клиент по нему выбирает экран.
 *
 *  - `activation` — лицензии нет: форма ключа и создания администратора
 *    (продажа ПО без оборудования);
 *  - `setup` — лицензия записана на производстве, администратора нет:
 *    форма только для администратора;
 *  - `ready` — система настроена, показывается обычный интерфейс.
 */
export type SystemStage = 'activation' | 'setup' | 'ready';

/** Состояние системы — отдаётся до активации, чтобы клиент выбрал экран. */
export interface ActivationStatus {
  /** Этап работы системы. */
  stage: SystemStage;
  activated: boolean;
  organization?: string;
  /** Оборудование частично заменено — работаем с предупреждением. */
  degraded: boolean;
  /** Сколько дней осталось до окончания grace-периода. */
  graceDaysLeft?: number;
  /**
   * Отпечаток оборудования для запроса ключа у вендора.
   * Отдаётся только когда система не активирована.
   */
  hwid?: {
    cpuSerial: string;
    mac: string;
    sdCid: string;
    /** Готовая строка для передачи вендору. */
    display: string;
  };
}
