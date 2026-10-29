import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Req, Res, StreamableFile } from '@nestjs/common';
import {
  AppException,
  REPORT_VERIFY_MAX_BYTES,
  formatDocumentNumber,
  parseDocumentNumber,
  reportOriginalRequestSchema,
  type ReportDocumentPublic,
  type ReportOriginalRequest,
  type ReportVerifyResult,
} from '@reflex/shared';
import type { Request, Response } from 'express';
import { readRawBody } from '../../../common/http/read-raw-body';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import { FixedWindowLimiter } from '../../../common/rate-limit/fixed-window-limiter';
import { Public } from '../../access/access.decorators';
import { AllowInRestrictedMode } from '../../license/allow-in-restricted-mode.decorator';
import { ReportDocumentsService } from './report-documents.service';

const WINDOW_MS = 60_000;
/**
 * Запросов в минуту с адреса (ADR-0030, п. 7): по номеру — 30, по файлу (до 25 МБ) — 10;
 * оригинал (ADR-0041) — 10: расшифровка и ответ размером с документ.
 */
const GET_PER_MINUTE = 30;
const POST_PER_MINUTE = 10;
const ORIGINAL_PER_MINUTE = 10;

/** Тело `POST /verify` — PDF как есть; тип браузер ставит по файлу или `octet-stream`. */
const ACCEPTED_TYPES: ReadonlySet<string> = new Set(['application/pdf', 'application/octet-stream']);

/**
 * Проверка подлинности документа (шаг 143, ADR-0030, п. 7) — без входа в
 * систему: аудитору учётка не нужна. Ответ — только метаданные документа;
 * перебором номеров (60 бит) ничего другого не узнать. Частота — в памяти.
 *
 * `POST` открыт и в ограниченном режиме лицензии: это чтение, а документы,
 * выгруженные в этом режиме (п. 8), тоже должны проверяться.
 */
@Controller('verify')
export class VerifyController {
  private readonly byNumberLimiter = new FixedWindowLimiter(GET_PER_MINUTE, WINDOW_MS);
  private readonly byFileLimiter = new FixedWindowLimiter(POST_PER_MINUTE, WINDOW_MS);
  private readonly originalLimiter = new FixedWindowLimiter(ORIGINAL_PER_MINUTE, WINDOW_MS);

  constructor(private readonly documents: ReportDocumentsService) {}

  @Get(':number')
  @Public()
  byNumber(@Param('number') input: string, @Req() request: Request): Promise<ReportDocumentPublic> {
    limit(this.byNumberLimiter, request);
    const number = parseDocumentNumber(input);
    if (number === null) throw new AppException('reports.documentNumberInvalid');
    return this.documents.byNumber(number);
  }

  @Post()
  @Public()
  @AllowInRestrictedMode()
  @HttpCode(HttpStatus.OK)
  async byFile(@Req() request: Request): Promise<ReportVerifyResult> {
    limit(this.byFileLimiter, request);
    const declared = (request.headers['content-type'] ?? '').split(';', 1)[0]!.trim().toLowerCase();
    if (!ACCEPTED_TYPES.has(declared)) throw new AppException('reports.verifyUnsupportedType');
    return this.documents.byFile(await readRawBody(request, REPORT_VERIFY_MAX_BYTES));
  }

  /**
   * Оригинал по ключу из QR (шаг 208, ADR-0041, п. 6). Ключ — в теле, а не в
   * адресе: адреса пишутся в журнал nginx. `POST`, но ничего не меняет —
   * поэтому открыт в ограниченном режиме, как сверка файла.
   */
  @Post(':number/original')
  @Public()
  @AllowInRestrictedMode()
  @HttpCode(HttpStatus.OK)
  async original(
    @Param('number') input: string,
    @Body(new ZodValidationPipe(reportOriginalRequestSchema)) body: ReportOriginalRequest,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    limit(this.originalLimiter, request);
    const number = parseDocumentNumber(input);
    if (number === null) throw new AppException('reports.documentNumberInvalid');
    const { bytes, fileName } = await this.documents.original(number, body.key);
    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'no-store');
    // Как у выгрузки (reports.controller.ts): ASCII-имя и `filename*` по-русски (RFC 6266).
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="report-${formatDocumentNumber(number)}.pdf"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    );
    return new StreamableFile(bytes, { type: 'application/pdf', length: bytes.byteLength });
  }
}

/** Адрес — `request.ip`: за nginx — из X-Forwarded-For, которому верим только от loopback (app.setup.ts). */
function limit(limiter: FixedWindowLimiter, request: Request): void {
  if (!limiter.take(request.ip ?? 'unknown')) throw new AppException('common.tooManyRequests');
}
