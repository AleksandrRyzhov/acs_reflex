import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import type { HealthResponse } from '@reflex/shared';
import type { Response } from 'express';
import { Public } from '../access/access.decorators';
import { AllowWithoutLicense } from '../license/allow-without-license.decorator';
import { HealthService } from './health.service';

/**
 * Проверка состояния сервера (шаг 81).
 *
 * Для systemd-таймера проверки, мониторинга и экрана «Система». `down` —
 * 503: база недоступна или кончается место. `degraded` — 200 со списком
 * проблем: сервер работает, но кому-то пора вмешаться.
 */
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  // Доступен без лицензии и без сессии: systemd и мониторинг должны видеть
  // состояние, в том числе до активации. Поэтому — только числа и признаки.
  @Get()
  @AllowWithoutLicense()
  @Public()
  async check(@Res({ passthrough: true }) response: Response): Promise<HealthResponse> {
    const result = await this.health.check();
    if (result.status === 'down') response.status(HttpStatus.SERVICE_UNAVAILABLE);
    // Состояние меняется от запроса к запросу — не кэшировать ни браузеру, ни nginx.
    response.setHeader('Cache-Control', 'no-store');
    return result;
  }
}
