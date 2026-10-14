import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { DepartmentsModule } from '../departments/departments.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { PersonasRepository } from '../personas/personas.repository';
import { AbsencesController } from './absences.controller';
import { AbsencesRepository } from './absences.repository';
import { AbsencesService } from './absences.service';
import { HolidaysController } from './holidays.controller';
import { HolidaysRepository } from './holidays.repository';
import { HolidaysService } from './holidays.service';
import { WorkScheduleAssignmentsController } from './work-schedule-assignments.controller';
import { WorkScheduleAssignmentsRepository } from './work-schedule-assignments.repository';
import { WorkScheduleAssignmentsService } from './work-schedule-assignments.service';
import { WorkScheduleResolver } from './work-schedule-resolver';
import { WorkSchedulesController } from './work-schedules.controller';
import { WorkSchedulesRepository } from './work-schedules.repository';
import { WorkSchedulesService } from './work-schedules.service';

// Рабочее время (этап 4, ADR-0031): графики работы — шаг 148; праздники и
// отсутствия — шаг 149; назначения графиков с даты и WorkScheduleResolver
// для отчётов — шаг 150. AuditModule — сервисы пишут события в журнал.
// PersonasRepository — провайдером, как у отчётов: репозиторий без состояния
// (блокировка строки сотрудника, ФИО и подразделение).
@Module({
  imports: [DatabaseModule, AuthModule, PermissionsModule, AuditModule, DepartmentsModule],
  controllers: [WorkSchedulesController, HolidaysController, AbsencesController, WorkScheduleAssignmentsController],
  providers: [
    WorkSchedulesRepository,
    WorkSchedulesService,
    HolidaysRepository,
    HolidaysService,
    AbsencesRepository,
    AbsencesService,
    WorkScheduleAssignmentsRepository,
    WorkScheduleAssignmentsService,
    WorkScheduleResolver,
    PersonasRepository,
  ],
  // Табель (шаг 154) читает смены, графики, отсутствия и праздники периода.
  exports: [WorkSchedulesService, WorkSchedulesRepository, WorkScheduleResolver, AbsencesRepository, HolidaysRepository],
})
export class WorkTimeModule {}
