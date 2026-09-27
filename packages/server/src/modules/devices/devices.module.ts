import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../../database/database.module';
import { AuditModule } from '../audit/audit.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { DevicesController } from './devices.controller';
import { DevicesRepository } from './devices.repository';
import { DevicesService } from './devices.service';
import { DEFAULT_ISAPI_TRANSPORT_SETTINGS, ISAPI_TRANSPORT_SETTINGS } from './isapi/isapi-client';

// AuthModule — SessionGuard, CsrfGuard.
// PermissionsModule — PermissionsGuard.
// AuditModule — DevicesService пишет device.* события.
// ISAPI_TRANSPORT_SETTINGS — таймауты и пороги транспорта (шаг 86); клиентов
// создаёт среда выполнения устройств (шаг 93), тесты подменяют значения.
@Module({
  imports: [DatabaseModule, AuthModule, PermissionsModule, AuditModule],
  controllers: [DevicesController],
  providers: [
    DevicesRepository,
    DevicesService,
    { provide: ISAPI_TRANSPORT_SETTINGS, useValue: DEFAULT_ISAPI_TRANSPORT_SETTINGS },
  ],
  exports: [DevicesService, DevicesRepository, ISAPI_TRANSPORT_SETTINGS],
})
export class DevicesModule {}
