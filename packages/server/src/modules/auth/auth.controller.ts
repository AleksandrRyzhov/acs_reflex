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
  UseGuards,
} from '@nestjs/common';
import {
  type CurrentUser,
  type LoginRequestDto,
  type LoginResponse,
  type SessionInfo,
  loginRequestSchema,
} from '@reflex/shared';
import type { Request, Response } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { PermissionsService } from '../permissions/permissions.service';
import { AuthService } from './auth.service';
import { CsrfGuard } from './csrf.guard';
import type { AuthenticatedRequest } from './session.guard';
import { SessionGuard } from './session.guard';
import { SkipCsrf } from './skip-csrf.decorator';

/** Имя cookie сессии — то же, что читают SessionGuard и CsrfGuard. */
const SESSION_COOKIE = 'Authorization';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly permissions: PermissionsService,
  ) {}

  /**
   * Вход. CSRF ещё не проверяем — на момент запроса сессии (а значит
   * и CSRF-токена) не существует.
   */
  @Post('login')
  @SkipCsrf()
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

    setSessionCookie(request, response, result.sessionId);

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
  @UseGuards(SessionGuard)
  async me(@Req() request: AuthenticatedRequest): Promise<CurrentUser> {
    const { id, login, displayName, isSuperadmin } = request.user;
    const effective = await this.permissions.getEffectivePermissions(request.user);
    // Сортировка — иначе TanStack Query считал бы ответ изменившимся
    // при каждом запросе из-за произвольного порядка Set.
    const permissions = [...effective].sort();
    return { id, login, displayName, isSuperadmin, permissions };
  }

  /** Выход. Требует действующей сессии — иначе нечего отзывать. */
  @Post('logout')
  @UseGuards(SessionGuard, CsrfGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const sessionId: unknown = request.cookies?.[SESSION_COOKIE];
    if (typeof sessionId === 'string' && sessionId.length > 0) {
      await this.auth.logout(sessionId, request.user);
    }
    response.clearCookie(SESSION_COOKIE);
  }

  /** Список сессий текущего пользователя, отсортирован по последней активности. */
  @Get('sessions')
  @UseGuards(SessionGuard)
  sessions(@Req() request: AuthenticatedRequest): Promise<SessionInfo[]> {
    return this.auth.listSessions(request.user.id, request.session.id);
  }

  /** Закрывает другую свою сессию. Закрытие текущей — через /auth/logout. */
  @Delete('sessions/:id')
  @UseGuards(SessionGuard, CsrfGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  revokeSession(@Req() request: AuthenticatedRequest, @Param('id') id: string): Promise<void> {
    return this.auth.revokeSession(request.user, id, request.session.id);
  }
}

function setSessionCookie(request: Request, response: Response, sessionId: string): void {
  response.cookie(SESSION_COOKIE, sessionId, {
    httpOnly: true,
    sameSite: 'lax',
    // За HTTPS (nginx, X-Forwarded-Proto) — только по защищённому соединению:
    // браузер не отправит сессию открытым текстом, даже если оператора
    // увели на http://. В разработке соединение — http, флаг снят.
    secure: request.secure,
    maxAge: SESSION_TTL_MS,
  });
}
