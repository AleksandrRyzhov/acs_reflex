import { Controller, Get, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common';
import {
  AppException,
  REPORT_VERIFY_MAX_BYTES,
  parseDocumentNumber,
  type ReportDocumentPublic,
  type ReportVerifyResult,
} from '@reflex/shared';
import type { Request } from 'express';
import { readRawBody } from '../../../common/http/read-raw-body';
import { FixedWindowLimiter } from '../../../common/rate-limit/fixed-window-limiter';
import { Public } from '../../access/access.decorators';
import { AllowInRestrictedMode } from '../../license/allow-in-restricted-mode.decorator';
import { ReportDocumentsService } from './report-documents.service';

const WINDOW_MS = 60_000;
/** Запросов в минуту с адреса (ADR-0030, п. 7): по номеру — 30, по файлу (до 25 МБ) — 10. */
const GET_PER_MINUTE = 30;
const POST_PER_MINUTE = 10;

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
}

/** Адрес — `request.ip`: за nginx — из X-Forwarded-For, которому верим только от loopback (app.setup.ts). */
function limit(limiter: FixedWindowLimiter, request: Request): void {
  if (!limiter.take(request.ip ?? 'unknown')) throw new AppException('common.tooManyRequests');
}
