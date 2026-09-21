import { Body, Controller, Get, HttpCode, HttpStatus, Post, Put } from '@nestjs/common';
import {
  type ActivateDto,
  type ActivationStatus,
  type SetupDto,
  type UpdateOrganizationDto,
  activateSchema,
  setupSchema,
  updateOrganizationSchema,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AllowWithoutLicense } from './allow-without-license.decorator';
import { ActivationService } from './activation.service';
import { LicenseService } from './license.service';

@Controller('activation')
export class ActivationController {
  constructor(
    private readonly activation: ActivationService,
    private readonly license: LicenseService,
  ) {}

  /**
   * Состояние системы.
   *
   * Клиент запрашивает его до всего остального, чтобы решить,
   * показывать страницу активации или обычный интерфейс.
   */
  @Get('status')
  @AllowWithoutLicense()
  async status(): Promise<ActivationStatus> {
    const state = this.license.getState();
    const stage = await this.activation.stage();

    const response: ActivationStatus = {
      stage,
      activated: state.activated,
      degraded: state.degraded,
      ...(state.organization ? { organization: state.organization } : {}),
      ...(state.graceDaysLeft !== undefined ? { graceDaysLeft: state.graceDaysLeft } : {}),
    };

    // Отпечаток нужен только для запроса ключа у вендора, поэтому
    // активированная система его не публикует.
    if (stage === 'activation') {
      const hwid = await this.license.currentHwid();
      response.hwid = {
        ...hwid,
        // Одна строка удобнее для копирования в письмо и диктовки
        // по телефону, чем три поля по отдельности.
        display: `${hwid.cpuSerial}|${hwid.mac}|${hwid.sdCid}`,
      };
    }

    return response;
  }

  /**
   * Изменение названия организации.
   *
   * Доступно после активации. Права появятся вместе с модулем
   * пользователей — до тех пор эндпоинт закрыт только лицензией.
   */
  @Put('organization')
  @HttpCode(HttpStatus.NO_CONTENT)
  async setOrganization(
    @Body(new ZodValidationPipe(updateOrganizationSchema)) dto: UpdateOrganizationDto,
  ): Promise<void> {
    await this.license.setOrganization(dto.organization);
  }

  /**
   * Первоначальная настройка фабрично активированного устройства:
   * только администратор, ключ уже записан на производстве.
   */
  @Post('setup')
  @AllowWithoutLicense()
  @HttpCode(HttpStatus.NO_CONTENT)
  async setup(@Body(new ZodValidationPipe(setupSchema)) dto: SetupDto): Promise<void> {
    await this.activation.setup(dto);
  }

  /** Активация: ключ, учётная запись администратора, сидирование. */
  @Post()
  @AllowWithoutLicense()
  @HttpCode(HttpStatus.NO_CONTENT)
  async activate(@Body(new ZodValidationPipe(activateSchema)) dto: ActivateDto): Promise<void> {
    await this.activation.activate(dto);
  }
}
