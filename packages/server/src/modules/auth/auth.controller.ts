import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res, UseGuards } from '@nestjs/common';
import { type CurrentUser, type LoginRequestDto, type LoginResponse, loginRequestSchema } from '@reflex/shared';
import type { Request, Response } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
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
  constructor(private readonly auth: AuthService) {}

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

    setSessionCookie(response, result.sessionId);

    // sessionId уходит только в httpOnly cookie: телу отдаём лишь
    // csrfToken, который клиенту нужно читать и подставлять в заголовок.
    return { csrfToken: result.csrfToken };
  }

  /**
   * Текущий пользователь. Источник истины для клиента о том, что
   * сессия действует — не полагаемся на клиентское хранилище,
   * которое не узнает об истечении или принудительном отзыве сессии.
   */
  @Get('me')
  @UseGuards(SessionGuard)
  me(@Req() request: AuthenticatedRequest): CurrentUser {
    const { id, login, displayName, isSuperadmin } = request.user;
    return { id, login, displayName, isSuperadmin };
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
      await this.auth.logout(sessionId);
    }
    response.clearCookie(SESSION_COOKIE);
  }
}

function setSessionCookie(response: Response, sessionId: string): void {
  response.cookie(SESSION_COOKIE, sessionId, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: SESSION_TTL_MS,
  });
}
