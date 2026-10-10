import { Module } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../../database/database.module';
import { AccessGroupsModule } from '../access-groups/access-groups.module';
import { AuditModule } from '../audit/audit.module';
import { DepartmentsModule } from '../departments/departments.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { PositionsModule } from '../positions/positions.module';
import { PersonaBulkController } from './bulk/persona-bulk.controller';
import { PersonaBulkPlanner } from './bulk/persona-bulk.planner';
import { PersonaBulkService } from './bulk/persona-bulk.service';
import { PersonaCardsController } from './cards/persona-cards.controller';
import { PersonaCardsRepository } from './cards/persona-cards.repository';
import { PersonaCardsService } from './cards/persona-cards.service';
import { PersonaFilterService } from './persona-filter.service';
import { PersonaHistoryController } from './history/persona-history.controller';
import { PersonaHistoryRepository } from './history/persona-history.repository';
import { PersonaHistoryService } from './history/persona-history.service';
import { PersonaHistoryWriter } from './history/persona-history.writer';
import { PersonaLabelsLoader } from './history/persona-labels';
import { PersonasController } from './personas.controller';
import { PersonasRepository } from './personas.repository';
import { PersonasService } from './personas.service';
import { PersonaPhotosController } from './photo/persona-photos.controller';
import { PersonaPhotosRepository } from './photo/persona-photos.repository';
import { PersonaPhotosService } from './photo/persona-photos.service';
import { PHOTO_PREVIEW_GENERATOR, VipsPreviewGenerator } from './photo/photo-preview';
import { PhotoFiles } from './photo/photo-files';
import { PhotoStorage } from './photo/photo-storage';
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
// Фото (шаг 68) — тоже здесь: ему нужен lockById. Генератор превью — под
// DI-токеном, e2e подменяет его, чтобы не зависеть от vips на машине.
// История (шаг 71) — здесь же и не экспортируется: всю её пишут сервисы
// сотрудников и идентификаторов этого модуля (шаги 72–73).
// Массовые операции (шаг 75) — здесь же: им нужны репозиторий, фильтр и подписи истории.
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
  controllers: [
    PersonasController,
    PersonaCardsController,
    PersonaPlatesController,
    PersonaPinsController,
    PersonaPhotosController,
    PersonaHistoryController,
    PersonaBulkController,
  ],
  providers: [
    // Фабрика, а не useClass: параметры конструктора — только для unit-теста, DI их не знает.
    { provide: PHOTO_PREVIEW_GENERATOR, useFactory: () => new VipsPreviewGenerator() },
    PhotoStorage,
    PersonaPhotosRepository,
    PersonaPhotosService,
    PhotoFiles,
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
    PersonaHistoryWriter,
    PersonaLabelsLoader,
    PersonaHistoryRepository,
    PersonaHistoryService,
    PersonaBulkPlanner,
    PersonaBulkService,
  ],
  // PersonaPhotosService — фото из базы на экране фотоконтроля.
  // PinKeyCheckService и генератор превью — для health-check (шаг 81).
  exports: [
    PersonasService,
    PersonasRepository,
    PersonaFilterService,
    PersonaPhotosService,
    PinKeyCheckService,
    PHOTO_PREVIEW_GENERATOR,
  ],
})
export class PersonasModule {}
