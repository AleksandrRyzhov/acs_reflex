import { Module } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../../database/database.module';
import { AccessGroupsModule } from '../access-groups/access-groups.module';
import { AuditModule } from '../audit/audit.module';
import { DepartmentsModule } from '../departments/departments.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { PositionsModule } from '../positions/positions.module';
import { PersonaCardsController } from './cards/persona-cards.controller';
import { PersonaCardsRepository } from './cards/persona-cards.repository';
import { PersonaCardsService } from './cards/persona-cards.service';
import { PersonaFilterService } from './persona-filter.service';
import { PersonasController } from './personas.controller';
import { PersonasRepository } from './personas.repository';
import { PersonasService } from './personas.service';
import { PersonaPinsController } from './pin/persona-pins.controller';
import { PersonaPinsRepository } from './pin/persona-pins.repository';
import { PersonaPinsService } from './pin/persona-pins.service';
import { PIN_CIPHER, PinCipher } from './pin/pin-cipher';
import { PinKeyCheckService } from './pin/pin-key-check.service';
import { PersonaPlatesController } from './plates/persona-plates.controller';
import { PersonaPlatesRepository } from './plates/persona-plates.repository';
import { PersonaPlatesService } from './plates/persona-plates.service';

// AuthModule — SessionGuard, CsrfGuard.
// PermissionsModule — PermissionsGuard.
// AuditModule — PersonasService пишет persona.* события.
// DepartmentsModule/PositionsModule/AccessGroupsModule — их репозитории
// нужны для проверки ссылок и для /personas/reference.
// Карты (шаг 65) и автономера (шаг 66) — в этом же модуле, а не в отдельных:
// им нужны PersonasRepository.lockById, а PersonasService.remove их отзывает.
// Пин-код (шаг 67) — по той же причине. AppConfigModule глобальный, поэтому
// фабрика PinCipher получает AppConfigService без импорта.
@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    PermissionsModule,
    AuditModule,
    DepartmentsModule,
    PositionsModule,
    AccessGroupsModule,
  ],
  controllers: [PersonasController, PersonaCardsController, PersonaPlatesController, PersonaPinsController],
  providers: [
    {
      provide: PIN_CIPHER,
      useFactory: (config: AppConfigService) => new PinCipher(config.pinMasterKey),
      inject: [AppConfigService],
    },
    PersonaPinsRepository,
    PersonaPinsService,
    PinKeyCheckService,
    PersonasRepository,
    PersonasService,
    PersonaFilterService,
    PersonaCardsRepository,
    PersonaCardsService,
    PersonaPlatesRepository,
    PersonaPlatesService,
  ],
  exports: [PersonasService, PersonasRepository, PersonaFilterService],
})
export class PersonasModule {}
