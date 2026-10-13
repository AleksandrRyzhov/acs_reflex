import { randomUUID } from 'node:crypto';
import { Controller, Get, Req, Res } from '@nestjs/common';
import type { SystemInfo } from '@reflex/shared';
import type { Response } from 'express';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { SystemMetricsStream } from './metrics/system-metrics.stream';
import { SystemService } from './system.service';

@Controller('system')
export class SystemController {
  constructor(
    private readonly system: SystemService,
    private readonly metrics: SystemMetricsStream,
  ) {}

  @Get()
  @RequirePermissions('system.view')
  info(): Promise<SystemInfo> {
    return this.system.info();
  }

  /**
   * Поток мониторинга (ADR-0028): кадр `system.metrics` раз в
   * SYSTEM_METRICS_INTERVAL_MS, пока вкладка открыта. Кадры идут сами —
   * heartbeat не нужен.
   */
  @Get('metrics/stream')
  @RequirePermissions('system.view')
  stream(@Req() request: AuthenticatedRequest, @Res() response: Response): void {
    this.metrics.assertCapacity(request.user.id);

    response.setHeader('Content-Type', 'text/event-stream');
    response.setHeader('Cache-Control', 'no-cache');
    response.setHeader('Connection', 'keep-alive');
    // Как у общего потока: без него nginx копит кадры в буфере.
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders();
    request.socket.setTimeout(0);

    const id = randomUUID();
    this.metrics.add(id, { userId: request.user.id, response });

    const cleanup = (): void => this.metrics.remove(id);
    request.on('close', cleanup);
    response.on('error', cleanup);
  }
}
