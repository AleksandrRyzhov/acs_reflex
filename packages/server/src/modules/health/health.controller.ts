import { Controller, Get } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { DeviceClocks } from '../devices/runtime/device-clocks';
import { AllowWithoutLicense } from '../license/allow-without-license.decorator';

interface HealthResponse {
  status: 'ok';
  environment: string;
  uptimeSeconds: number;
  /**
   * Часы сервера (шаг 97): `trusted: false` — время терминалам не выставляется;
   * `suspect` — часы терминалов в среднем расходятся с сервером больше чем на 2 мин.
   * Только признаки: без сессии подробности (время, расхождения) не отдаются.
   */
  clock: { trusted: boolean; suspect: boolean };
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
  constructor(
    private readonly config: AppConfigService,
    private readonly clocks: DeviceClocks,
  ) {}

  // Доступен без лицензии: systemd и nginx должны видеть,
  // что процесс жив, в том числе до активации.
  @Get()
  @AllowWithoutLicense()
  check(): HealthResponse {
    const clock = this.clocks.serverStatus();
    return {
      status: 'ok',
      environment: this.config.nodeEnv,
      uptimeSeconds: Math.floor(process.uptime()),
      clock: { trusted: clock.trusted, suspect: clock.suspect },
    };
  }
}
