import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../../database/database.module';
import { AuditModule } from '../audit/audit.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { UsersController } from './users.controller';
import { UsersRepository } from './users.repository';
import { UsersService } from './users.service';

// AuthModule — PasswordService, SessionCacheService, SessionGuard, CsrfGuard.
// PermissionsModule — PermissionsService, PermissionsGuard.
// AuditModule — UsersService пишет user.* события (шаг 36).
@Module({
  imports: [DatabaseModule, AuthModule, PermissionsModule, AuditModule],
  controllers: [UsersController],
  providers: [UsersRepository, UsersService],
  exports: [UsersService],
})
export class UsersModule {}
