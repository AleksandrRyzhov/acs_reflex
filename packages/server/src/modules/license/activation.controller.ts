import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import {
  type ActivateDto,
  type ActivationStatus,
  type ReplaceLicenseDto,
  type SetupDto,
  activateSchema,
  replaceLicenseSchema,
  setupSchema,
} from '@reflex/shared';
import type { Request } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { Public } from '../access/access.decorators';
import { AllowWithoutLicense } from './allow-without-license.decorator';
import { ActivationService, type ActivationRequestContext } from './activation.service';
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
  @Public()
  async status(): Promise<ActivationStatus> {
    const state = this.license.getState();
    const stage = await this.activation.stage();

    const response: ActivationStatus = {
      stage,
      activated: state.activated,
      degraded: state.degraded,
      restricted: state.restricted,
      ...(state.graceDaysLeft !== undefined ? { graceDaysLeft: state.graceDaysLeft } : {}),
    };

    // Отпечаток нужен только для запроса ключа у вендора: лицензии нет,
    // она не подходит к оборудованию или скоро перестанет (grace-период).
    // Действующая лицензия его не публикует.
    if (stage === 'activation' || stage === 'relicense' || state.restricted || state.degraded) {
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
   * Первоначальная настройка фабрично активированного устройства:
   * только администратор, ключ уже записан на производстве. Право на
   * настройку подтверждает код с наклейки устройства.
   */
  @Post('setup')
  @AllowWithoutLicense()
  @Public()
  @HttpCode(HttpStatus.NO_CONTENT)
  async setup(@Body(new ZodValidationPipe(setupSchema)) dto: SetupDto, @Req() request: Request): Promise<void> {
    await this.activation.setup(dto, contextOf(request));
  }

  /** Активация: ключ, учётная запись администратора, сидирование. */
  @Post()
  @AllowWithoutLicense()
  @Public()
  @HttpCode(HttpStatus.NO_CONTENT)
  async activate(@Body(new ZodValidationPipe(activateSchema)) dto: ActivateDto, @Req() request: Request): Promise<void> {
    await this.activation.activate(dto, contextOf(request));
  }

  /**
   * Замена ключа (ADR-0027): оборудование заменено, grace-период истёк
   * или SD-карта перенесена на новую плату. Без сессии: в ограниченном
   * режиме до неё может быть не добраться, а подтверждение права — сам
   * ключ, подписанный вендором на это оборудование.
   */
  @Post('replace')
  @AllowWithoutLicense()
  @Public()
  @HttpCode(HttpStatus.NO_CONTENT)
  async replace(
    @Body(new ZodValidationPipe(replaceLicenseSchema)) dto: ReplaceLicenseDto,
    @Req() request: Request,
  ): Promise<void> {
    await this.activation.replace(dto, contextOf(request));
  }
}

function contextOf(request: Request): ActivationRequestContext {
  return { ipAddress: request.ip, userAgent: request.headers['user-agent'] };
}
