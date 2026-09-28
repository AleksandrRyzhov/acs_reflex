import { Module } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../../database/database.module';
import { AuditModule } from '../audit/audit.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { DEVICE_ADDRESS_POLICY, DeviceAddressPolicy } from './connection/device-address-policy';
import { DEVICE_SECRET_CIPHER, DeviceSecretCipher } from './credentials/device-secret-cipher';
import { DeviceSecretKeyCheckService } from './credentials/device-secret-key-check.service';
import { DevicesController } from './devices.controller';
import { DevicesRepository } from './devices.repository';
import { DeviceConnectionService } from './connection/device-connection.service';
import { DevicesService } from './devices.service';
import { DEFAULT_ISAPI_TRANSPORT_SETTINGS, ISAPI_TRANSPORT_SETTINGS } from './isapi/isapi-client';

// AuthModule — SessionGuard, CsrfGuard.
// PermissionsModule — PermissionsGuard.
// AuditModule — DevicesService пишет device.* события.
// ISAPI_TRANSPORT_SETTINGS — таймауты и пороги транспорта (шаг 86); клиентов
// создаёт среда выполнения устройств (шаг 93) и проверка связи (шаг 92),
// тесты подменяют значения.
// DeviceConnectionService — форма подключения и проверка связи (шаг 92).
// DEVICE_SECRET_CIPHER, DEVICE_ADDRESS_POLICY — шаг 90; фабрики, а не useClass:
// параметры конструктора берутся из конфигурации, DI их не знает.
@Module({
  imports: [DatabaseModule, AuthModule, PermissionsModule, AuditModule],
  controllers: [DevicesController],
  providers: [
    DevicesRepository,
    DevicesService,
    DeviceConnectionService,
    { provide: ISAPI_TRANSPORT_SETTINGS, useValue: DEFAULT_ISAPI_TRANSPORT_SETTINGS },
    {
      provide: DEVICE_SECRET_CIPHER,
      useFactory: (config: AppConfigService) => new DeviceSecretCipher(config.pinMasterKey),
      inject: [AppConfigService],
    },
    DeviceSecretKeyCheckService,
    {
      provide: DEVICE_ADDRESS_POLICY,
      useFactory: (config: AppConfigService) =>
        new DeviceAddressPolicy(config.deviceAllowedNetworks, { allowLoopback: !config.isProduction }),
      inject: [AppConfigService],
    },
  ],
  exports: [
    DevicesService,
    DevicesRepository,
    ISAPI_TRANSPORT_SETTINGS,
    DEVICE_SECRET_CIPHER,
    DEVICE_ADDRESS_POLICY,
    DeviceSecretKeyCheckService,
  ],
})
export class DevicesModule {}
