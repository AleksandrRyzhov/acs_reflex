import { z } from 'zod';

/**
 * Требования к паролю главного администратора.
 *
 * Умеренно строгие: слишком жёсткие правила на проходной приводят
 * к паролю на стикере под монитором. Минимум 10 символов даёт больше,
 * чем обязательные спецсимволы при длине 8.
 */
export const passwordSchema = z
  .string()
  .min(10, 'Пароль должен быть не короче 10 символов')
  .max(200, 'Пароль слишком длинный');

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

/** Состояние системы — отдаётся до активации, чтобы клиент выбрал экран. */
export interface ActivationStatus {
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
