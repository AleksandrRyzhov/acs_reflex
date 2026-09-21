import { SetMetadata } from '@nestjs/common';

export const ALLOW_WITHOUT_LICENSE = 'allowWithoutLicense';

/**
 * Разрешает доступ к эндпоинту без активированной лицензии.
 *
 * Применяется только к самой активации, проверке состояния и
 * health-check. Любое другое использование означает дыру
 * в лицензировании, поэтому декоратор должен бросаться в глаза
 * на код-ревью.
 */
export const AllowWithoutLicense = () => SetMetadata(ALLOW_WITHOUT_LICENSE, true);
