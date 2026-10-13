import { Injectable } from '@nestjs/common';
import type { ReportDocument } from '../../../../generated/prisma/client';
import type { PrismaLike } from '../../../database/transaction.types';

export type NewReportDocument = Omit<ReportDocument, 'signature'> & { signature: Uint8Array };

/**
 * `report_documents` (шаг 143, ADR-0030): только `INSERT` и чтение —
 * ни `update`, ни `delete` здесь нет и не будет (запрет №4).
 */
@Injectable()
export class ReportDocumentsRepository {
  async create(db: PrismaLike, data: NewReportDocument): Promise<void> {
    await db.reportDocument.create({ data: { ...data, signature: Buffer.from(data.signature) } });
  }

  findByNumber(db: PrismaLike, number: string): Promise<ReportDocument | null> {
    return db.reportDocument.findUnique({ where: { id: number } });
  }

  findBySha256(db: PrismaLike, sha256: string): Promise<ReportDocument | null> {
    return db.reportDocument.findUnique({ where: { fileSha256: sha256 } });
  }
}
