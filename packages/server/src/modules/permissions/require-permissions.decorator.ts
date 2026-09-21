import { SetMetadata } from '@nestjs/common';
import type { Permission } from '@reflex/shared';

export const REQUIRE_PERMISSIONS = 'requirePermissions';

/**
 * Права, необходимые для доступа к эндпоинту. Несколько прав в одном
 * декораторе — это «И» (нужны все сразу): в плане нет ни одного
 * эндпоинта с семантикой «любое из», а неявный выбор между ними опаснее
 * её отсутствия.
 *
 * Действует и на методе, и на классе — PermissionsGuard читает метаданные
 * через `getAllAndOverride`, декоратор на методе перекрывает классовый.
 */
export const RequirePermissions = (...permissions: Permission[]) =>
  SetMetadata(REQUIRE_PERMISSIONS, permissions);
