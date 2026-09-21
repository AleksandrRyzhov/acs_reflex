import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module';
import { AuthService } from './auth.service';
import { PasswordService } from './password.service';
import { SessionCacheService } from './session-cache.service';
import { SessionGuard } from './session.guard';

@Module({
  imports: [DatabaseModule],
  providers: [PasswordService, AuthService, SessionCacheService, SessionGuard],
  exports: [PasswordService, AuthService, SessionCacheService, SessionGuard],
})
export class AuthModule {}
