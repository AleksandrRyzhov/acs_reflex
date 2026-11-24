import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  type CurrentUser,
  type LoginRequestDto,
  type LoginResponse,
  type ServerClock,
  type SessionInfo,
  loginRequestSchema,
  withoutDisabledFeatures,
} from '@reflex/shared';
import type { Request, Response } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AppConfigService } from '../../config/app-config.service';
import { Public, SessionOnly } from '../access/access.decorators';
import { serverFeatures } from '../access/features';
import { PermissionsService } from '../permissions/permissions.service';
import { AuthService } from './auth.service';
import type { AuthenticatedRequest } from './session.guard';
import { SESSION_COOKIE, SESSION_TTL_MS, sessionCookieOptions } from './session-cookie';
import { AllowInRestrictedMode } from '../license/allow-in-restricted-mode.decorator';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly permissions: PermissionsService,
    private readonly config: AppConfigService,
  ) {}

  /**
   * Вход. CSRF ещё не проверяем — на момент запроса сессии (а значит
   * и CSRF-токена) не существует.
   */
  @Post('login')
  @AllowInRestrictedMode()
  @Public()
  @HttpCode(HttpStatus.OK)
  async login(
    @Body(new ZodValidationPipe(loginRequestSchema)) dto: LoginRequestDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LoginResponse> {
    const result = await this.auth.login(dto.login, dto.password, {
      userAgent: request.headers['user-agent'],
      ipAddress: request.ip,
    });

    response.cookie(SESSION_COOKIE, result.sessionId, { ...this.cookieOptions(request), maxAge: SESSION_TTL_MS });

    // sessionId уходит только в httpOnly cookie: телу отдаём лишь
    // csrfToken, который клиенту нужно читать и подставлять в заголовок.
    return { csrfToken: result.csrfToken };
  }

  /**
   * Текущий пользователь. Источник истины для клиента о том, что
   * сессия действует — не полагаемся на клиентское хранилище,
   * которое не узнает об истечении или принудительном отзыве сессии.
   *
   * Права отдаются вместе с пользователем одним запросом, а не отдельным
   * эндпоинтом: личность и права всегда нужны клиенту вместе, а два
   * запроса означали бы два разных момента времени и окно, в котором
   * клиент уже знает пользователя, но ещё не знает его прав.
   *
   * Отдаём эффективные права (раскрытые по implies) — клиент не должен
   * повторять логику раскрытия, иначе она разойдётся с серверной.
   */
  @Get('me')
  @SessionOnly()
  async me(@Req() request: AuthenticatedRequest): Promise<CurrentUser> {
    const { id, login, displayName, isSuperadmin } = request.user;
    const effective = await this.permissions.getEffectivePermissions(request.user);
    const features = serverFeatures(this.config);
    // Сортировка — иначе TanStack Query считал бы ответ изменившимся
    // при каждом запросе из-за произвольного порядка Set. Права выключенной
    // функции не отдаются (ADR-0052): клиент прячет их экраны так же, как
    // неимеющиеся. В ролях права остаются, PermissionsGuard их не фильтрует —
    // маршруты функции и так закрыты `@RequireFeature`.
    const permissions = withoutDisabledFeatures([...effective].sort(), features);
    // CSRF-токен — для вкладки, открытой уже после входа: её sessionStorage пуст.
    return { id, login, displayName, isSuperadmin, permissions, features, csrfToken: request.session.csrfToken };
  }

  /**
   * Время сервера (шаг 81): клиент сравнивает его со своим и предупреждает
   * о расхождении больше 5 минут — у Pi нет часов с батарейкой. Только с
   * сессией: публично время не отдаётся (ADR-0014).
   */
  @Get('clock')
  @SessionOnly()
  clock(): ServerClock {
    return { serverTime: new Date().toISOString() };
  }

  /** Выход. Требует действующей сессии — иначе нечего отзывать. */
  @Post('logout')
  @AllowInRestrictedMode()
  @SessionOnly()
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const sessionId: unknown = request.cookies?.[SESSION_COOKIE];
    if (typeof sessionId === 'string' && sessionId.length > 0) {
      await this.auth.logout(sessionId, request.user);
    }
    response.clearCookie(SESSION_COOKIE, this.cookieOptions(request));
  }

  /** Список сессий текущего пользователя, отсортирован по последней активности. */
  @Get('sessions')
  @SessionOnly()
  sessions(@Req() request: AuthenticatedRequest): Promise<SessionInfo[]> {
    return this.auth.listSessions(request.user.id, request.session.id);
  }

  /** Закрывает другую свою сессию. Закрытие текущей — через /auth/logout. */
  @Delete('sessions/:id')
  @AllowInRestrictedMode()
  @SessionOnly()
  @HttpCode(HttpStatus.NO_CONTENT)
  revokeSession(@Req() request: AuthenticatedRequest, @Param('id') id: string): Promise<void> {
    return this.auth.revokeSession(request.user, id, request.session.id);
  }

  private cookieOptions(request: Request) {
    return sessionCookieOptions({ production: this.config.isProduction, requestSecure: request.secure });
  }
}
