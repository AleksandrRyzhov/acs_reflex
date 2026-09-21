import { Controller, Get } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { AllowWithoutLicense } from '../license/allow-without-license.decorator';

interface HealthResponse {
  status: 'ok';
  environment: string;
  uptimeSeconds: number;
}

/**
 * Проверка живости сервиса.
 *
 * Используется systemd и nginx для контроля состояния.
 * Полная проверка зависимостей (БД, каталог фото, свободное место,
 * наличие vips) добавляется на шаге 81.
 */
@Controller('health')
export class HealthController {
  constructor(private readonly config: AppConfigService) {}

  // Доступен без лицензии: systemd и nginx должны видеть,
  // что процесс жив, в том числе до активации.
  @Get()
  @AllowWithoutLicense()
  check(): HealthResponse {
    return {
      status: 'ok',
      environment: this.config.nodeEnv,
      uptimeSeconds: Math.floor(process.uptime()),
    };
  }
}
