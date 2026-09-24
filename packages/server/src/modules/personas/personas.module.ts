import { Module } from '@nestjs/common';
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

// AuthModule — SessionGuard, CsrfGuard.
// PermissionsModule — PermissionsGuard.
// AuditModule — PersonasService пишет persona.* события.
// DepartmentsModule/PositionsModule/AccessGroupsModule — их репозитории
// нужны для проверки ссылок и для /personas/reference.
// Карты (шаг 65) — в этом же модуле, а не в отдельном: им нужны
// PersonasRepository.lockById, а PersonasService.remove отзывает карты.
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
  controllers: [PersonasController, PersonaCardsController],
  providers: [PersonasRepository, PersonasService, PersonaFilterService, PersonaCardsRepository, PersonaCardsService],
  exports: [PersonasService, PersonasRepository, PersonaFilterService],
})
export class PersonasModule {}
