import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  AppException,
  REPORT_MESSAGES,
  formatDocumentNumber,
  generateDocumentNumber,
  type ReportDocumentPublic,
  type ReportDocumentSource,
  type ReportQueryDto,
  type ReportResult,
  type ReportType,
  type ReportVerifyResult,
} from '@reflex/shared';
import type { ReportDocument, User } from '../../../../generated/prisma/client';
import { isUniqueViolation, violatedConstraint } from '../../../common/database/prisma-errors';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import { fromDbDate, toDbDate } from '../../../common/time/date-only';
import { AppConfigService } from '../../../config/app-config.service';
import { PrismaService } from '../../../database/prisma.service';
import { AuditWriter, type AuditRequestContext } from '../../audit/audit.writer';
import { QR_FACTORY, type QrFactory } from '../pdf/qr';
import { ReportPdfRenderer } from '../pdf/report-pdf-renderer';
import { ReportsService } from '../reports.service';
import { REPORT_SIGNER, type ReportSigner } from './report-signer';
import { ReportDocumentsRepository } from './report-documents.repository';

/** Первичный ключ `report_documents` — совпадение номера (ADR-0030, 60 бит: почти никогда). */
const NUMBER_CONSTRAINT = 'report_documents_pkey';

/** Откуда пришла выгрузка: Origin, уже прошедший проверку CSRF, и данные для журнала. */
export interface ExportRequestContext extends AuditRequestContext {
  /** `null` — Origin не из `ALLOWED_ORIGINS` и не свой хост. */
  readonly trustedOrigin: string | null;
}

/**
 * Выгрузка по расписанию (шаг 166): «сейчас» отчёта — плановый момент, а не
 * момент сборки; `generatedAt` — когда документ на самом деле собран (в PDF и
 * `report_documents`); строки подзаголовка — пометка «сформирован с опозданием».
 */
export interface ExportOptions {
  readonly now?: Date;
  readonly generatedAt?: Date;
  readonly extraSubtitle?: readonly string[];
  /** Мимо лимитера отчётов: эвакуационный список при пожаре (шаг 168). */
  readonly bypassLimiter?: boolean;
}

export interface ExportedDocument {
  readonly bytes: Uint8Array;
  /** Номер без дефисов. */
  readonly number: string;
  readonly result: ReportResult;
}

/**
 * Документы отчётов (шаг 143, ADR-0030): каждый выгруженный PDF — запись в
 * `report_documents` с SHA-256 файла и подписью Ed25519; сам файл не хранится.
 * Проверка — по номеру (метаданные) или по файлу (хэш), без входа в систему.
 */
@Injectable()
export class ReportDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: ReportDocumentsRepository,
    private readonly reports: ReportsService,
    private readonly renderer: ReportPdfRenderer,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
    private readonly config: AppConfigService,
    @Inject(REPORT_SIGNER) private readonly signer: ReportSigner,
    @Inject(QR_FACTORY) private readonly qr: QrFactory,
  ) {}

  /**
   * Отчёт → PDF с номером и QR → `report_documents` + `report.exported` одной
   * транзакцией. Совпадение номера — один повтор с новым номером (и новым
   * PDF: номер стоит в QR и подвале). Отчёт при повторе не перестраивается.
   */
  export(
    type: ReportType,
    query: ReportQueryDto,
    actor: User,
    context: ExportRequestContext,
    source: ReportDocumentSource = 'manual',
    options: ExportOptions = {},
  ): Promise<ExportedDocument> {
    return this.reports.document(
      type,
      query,
      async (built) => {
        const result = adjustResult(built, options);
        try {
          return await this.register(result, actor, context, source);
        } catch (error) {
          if (!isUniqueViolation(error) || violatedConstraint(error) !== NUMBER_CONSTRAINT) throw error;
          return this.register(result, actor, context, source);
        }
      },
      options.now,
      { bypassLimiter: options.bypassLimiter },
    );
  }

  /** `GET /verify/:number` — номер уже разобран (`parseDocumentNumber`). */
  async byNumber(number: string): Promise<ReportDocumentPublic> {
    const document = await this.repository.findByNumber(this.prisma, number);
    if (!document) throw new AppException('reports.documentNotFound');
    return this.toPublic(document);
  }

  /** `POST /verify` — файл совпадает с выданным документом байт в байт или нет. */
  async byFile(bytes: Uint8Array): Promise<ReportVerifyResult> {
    const document = await this.repository.findBySha256(this.prisma, sha256Hex(bytes));
    return document ? { match: true, document: this.toPublic(document) } : { match: false };
  }

  /** Ключ подписи для раздела «Система». */
  get publicKey(): string {
    return this.signer.publicKey;
  }

  private async register(
    result: ReportResult,
    actor: User,
    context: ExportRequestContext,
    source: ReportDocumentSource,
  ): Promise<ExportedDocument> {
    const number = generateDocumentNumber(randomBytes(8));
    const { bytes, pageCount } = await this.renderer.render(result, {
      operatorName: actor.displayName,
      documentNumber: formatDocumentNumber(number),
      qr: this.qr(this.qrText(number, context.trustedOrigin)),
    });
    const fileSha256 = sha256Hex(bytes);
    const signature = this.signer.sign(number, fileSha256);

    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      await this.repository.create(tx, {
        id: number,
        reportType: result.reportType,
        title: result.title,
        periodFrom: result.period && toDbDate(result.period.from),
        periodTo: result.period && toDbDate(result.period.to),
        generatedAt: new Date(result.generatedAt),
        generatedByUserId: actor.id,
        generatedByName: actor.displayName,
        source,
        pageCount,
        rowCount: result.rowCount,
        fileSha256,
        signature,
      });
      // Без списков сотрудников и строк отчёта — только что за документ (ADR-0030, п. 8).
      await this.audit.write(tx, {
        type: 'report.exported',
        actor,
        context,
        target: { reportDocument: { number } },
        params: {
          title: result.title,
          period: REPORT_MESSAGES.periodShort(result.period),
          number: formatDocumentNumber(number),
        },
      });
      return { result: undefined };
    });

    return { bytes, number, result };
  }

  /**
   * Адрес проверки документа вне запроса (письмо рассылки, шаг 170): как у QR,
   * но без Origin — только `PUBLIC_BASE_URL`; нет его — `null`.
   */
  verificationUrl(number: string): string | null {
    const base = this.config.publicBaseUrl;
    return base ? `${base}/verify/${number}` : null;
  }

  /**
   * Куда ведёт QR (ADR-0030, п. 6): `PUBLIC_BASE_URL`, иначе проверенный Origin
   * запроса, иначе — просто номер (`reflex:doc:…`), без адреса.
   */
  private qrText(number: string, trustedOrigin: string | null): string {
    const base = this.config.publicBaseUrl ?? trustedOrigin;
    return base ? `${base}/verify/${number}` : `reflex:doc:${number}`;
  }

  private toPublic(document: ReportDocument): ReportDocumentPublic {
    const from = fromDbDate(document.periodFrom);
    const to = fromDbDate(document.periodTo);
    return {
      number: document.id,
      reportType: document.reportType,
      title: document.title,
      period: from !== null && to !== null ? { from, to } : null,
      generatedAt: document.generatedAt.toISOString(),
      generatedByName: document.generatedByName,
      source: document.source as ReportDocumentSource,
      pageCount: document.pageCount,
      rowCount: document.rowCount,
      sha256: document.fileSha256,
      signatureValid: this.signer.verify(document.id, document.fileSha256, document.signature),
      publicKey: this.signer.publicKey,
    };
  }
}

/** Момент сборки и строки в конец подзаголовка — до сборки PDF, чтобы они попали в документ. */
export function adjustResult(
  result: ReportResult,
  options: Pick<ExportOptions, 'generatedAt' | 'extraSubtitle'>,
): ReportResult {
  const extra = options.extraSubtitle ?? [];
  return {
    ...result,
    subtitle: extra.length > 0 ? [...result.subtitle, ...extra] : result.subtitle,
    generatedAt: options.generatedAt ? options.generatedAt.toISOString() : result.generatedAt,
  };
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}
