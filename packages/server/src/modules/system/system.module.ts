import { Module } from '@nestjs/common';
import { SYSTEM_METRICS_INTERVAL_MS } from '@reflex/shared';
import { ReportsModule } from '../reports/reports.module';
import { BackupStatusService } from './backup-status.service';
import { DEFAULT_EVENT_LOOP_LAG_SETTINGS, EVENT_LOOP_LAG_SETTINGS, EventLoopLagMonitor } from './event-loop/event-loop-lag-monitor';
import { SYSTEM_METRICS_INTERVAL, SystemMetricsStream } from './metrics/system-metrics.stream';
import { OS_SYSTEM_METRICS_SOURCE, SYSTEM_METRICS_SOURCE } from './metrics/system-metrics.source';
import { SystemController } from './system.controller';
import { SystemService } from './system.service';

// LicenseModule — глобальный: LicenseService доступен без импорта.
// BackupStatusService и EventLoopLagMonitor — и для health (HealthModule импортирует этот модуль).
// ReportsModule — ключ подписи документов (шаг 143).
@Module({
  imports: [ReportsModule],
  controllers: [SystemController],
  providers: [
    SystemService,
    BackupStatusService,
    SystemMetricsStream,
    { provide: SYSTEM_METRICS_SOURCE, useValue: OS_SYSTEM_METRICS_SOURCE },
    { provide: SYSTEM_METRICS_INTERVAL, useValue: SYSTEM_METRICS_INTERVAL_MS },
    EventLoopLagMonitor,
    { provide: EVENT_LOOP_LAG_SETTINGS, useValue: DEFAULT_EVENT_LOOP_LAG_SETTINGS },
  ],
  exports: [BackupStatusService, EventLoopLagMonitor],
})
export class SystemModule {}
