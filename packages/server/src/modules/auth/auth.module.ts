import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { PermissionsModule } from '../permissions/permissions.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { CsrfGuard } from './csrf.guard';
import { PasswordService } from './password.service';
import { SessionCacheService } from './session-cache.service';
import { SessionGuard } from './session.guard';

// AppConfigModule подключать не нужно — он @Global() (см. config/config.module.ts).
// PermissionsModule — AuthController.me отдаёт эффективные права в /auth/me.
@Module({
  imports: [DatabaseModule, PermissionsModule],
  controllers: [AuthController],
  providers: [PasswordService, AuthService, SessionCacheService, SessionGuard, CsrfGuard, RateLimitService],
  exports: [PasswordService, AuthService, SessionCacheService, SessionGuard, CsrfGuard, RateLimitService],
})
export class AuthModule {}
