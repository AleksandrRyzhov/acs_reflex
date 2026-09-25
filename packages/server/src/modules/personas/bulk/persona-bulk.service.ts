import { Injectable } from '@nestjs/common';
import {
  BULK_PREVIEW_SAMPLE_SIZE,
  localDateString,
  personaFullName,
  type BulkPreview,
  type BulkPreviewDto,
} from '@reflex/shared';
import { PrismaService } from '../../../database/prisma.service';
import { PersonaFilterService } from '../persona-filter.service';
import { PersonaBulkPlanner } from './persona-bulk.planner';

@Injectable()
export class PersonaBulkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly filters: PersonaFilterService,
    private readonly planner: PersonaBulkPlanner,
  ) {}

  /**
   * Кого и как изменит операция — ничего не пишет и транзакцию не открывает.
   * `today` и `fingerprint` возвращаются клиенту: применение (шаг 76)
   * пересчитает план на ту же дату и сверит отпечаток.
   */
  async preview(dto: BulkPreviewDto): Promise<BulkPreview> {
    const today = localDateString(new Date());
    const where = await this.filters.toBulkWhere(this.prisma, dto.conditions, today);
    const plan = await this.planner.plan(this.prisma, where, dto.operation);

    const revoked =
      dto.operation.kind === 'delete'
        ? plan.affected.reduce(
            (sum, { persona }) => ({
              cards: sum.cards + persona.cards.length,
              plates: sum.plates + persona.plates.length,
              pins: sum.pins + (persona._count.pins > 0 ? 1 : 0),
            }),
            { cards: 0, plates: 0, pins: 0 },
          )
        : null;

    return {
      today,
      fingerprint: plan.fingerprint,
      matchedCount: plan.matched,
      affectedCount: plan.affected.length,
      unchangedCount: plan.unchanged,
      conflictCount: plan.conflicts.length,
      sample: plan.affected.slice(0, BULK_PREVIEW_SAMPLE_SIZE).map(({ persona, changes }) => ({
        id: persona.id,
        fio: personaFullName(persona),
        department: plan.labels.department(persona.departmentId),
        changes,
      })),
      conflictSample: plan.conflicts.slice(0, BULK_PREVIEW_SAMPLE_SIZE).map(({ persona, after }) => ({
        id: persona.id,
        fio: personaFullName(persona),
        // Конфликт по определению — обе даты заданы (см. PersonaBulkPlanner.plan).
        validFrom: after.validFrom!,
        validUntil: after.validUntil!,
      })),
      revoked,
    };
  }
}
