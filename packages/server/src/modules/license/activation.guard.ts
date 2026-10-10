import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppException } from '@reflex/shared';
import type { Request } from 'express';
import { LicenseService } from './license.service';
import { ALLOW_IN_RESTRICTED_MODE } from './allow-in-restricted-mode.decorator';
import { ALLOW_WITHOUT_LICENSE } from './allow-without-license.decorator';

/** Методы, которые ничего не меняют: в ограниченном режиме открыты все. */
const READ_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Пока система не готова к работе, доступны только эндпоинты
 * активации, настройки и проверки состояния.
 *
 * Первая проверка глобального AccessGuard: новый эндпоинт закрыт по
 * умолчанию, и о защите не нужно помнить отдельно. Открыть его можно только
 * явно — декоратором @AllowWithoutLicense.
 *
 * Лицензия записана, но недействительна (ограниченный режим, ADR-0027) —
 * открыто чтение и изменения с @AllowInRestrictedMode: вход, двери и
 * отзыв доступа.
 *
 * Состояние — из памяти LicenseService, без запросов к БД на каждый запрос.
 */
@Injectable()
export class ActivationGuard implements CanActivate {
  constructor(
    private readonly license: LicenseService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.flag(context, ALLOW_WITHOUT_LICENSE)) return true;

    const state = this.license.getState();
    if (!state.licensed) {
      throw new AppException('license.notActivated');
    }

    // Лицензия есть, но администратор ещё не создан: на фабрично
    // подготовленном устройстве до первой настройки система не должна
    // отвечать на обычные запросы — иначе данные можно было бы менять
    // вообще без учётной записи.
    if (!state.hasSuperadmin) {
      throw new AppException(state.activated ? 'license.setupRequired' : 'license.notActivated');
    }

    // Чтение «роста» системы не даёт — открыто всё; из изменений — только
    // объявленные @AllowInRestrictedMode (вход, двери, отзыв доступа).
    if (state.restricted && !READ_METHODS.has(this.method(context)) && !this.flag(context, ALLOW_IN_RESTRICTED_MODE)) {
      throw new AppException('license.restricted');
    }

    return true;
  }

  private method(context: ExecutionContext): string {
    return context.switchToHttp().getRequest<Request>().method.toUpperCase();
  }

  private flag(context: ExecutionContext, key: string): boolean {
    return this.reflector.getAllAndOverride<boolean>(key, [context.getHandler(), context.getClass()]) === true;
  }
}
