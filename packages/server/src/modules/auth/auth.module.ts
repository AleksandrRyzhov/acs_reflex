import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module';
import { AuthService } from './auth.service';
import { CsrfGuard } from './csrf.guard';
import { PasswordService } from './password.service';
import { SessionCacheService } from './session-cache.service';
import { SessionGuard } from './session.guard';

// AppConfigModule подключать не нужно — он @Global() (см. config/config.module.ts).
@Module({
  imports: [DatabaseModule],
  providers: [PasswordService, AuthService, SessionCacheService, SessionGuard, CsrfGuard],
  exports: [PasswordService, AuthService, SessionCacheService, SessionGuard, CsrfGuard],
})
export class AuthModule {}
