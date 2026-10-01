import { Inject, Injectable, Logger } from '@nestjs/common';
import { UI_MESSAGES, faceRejectReasonOf, personaFullName } from '@reflex/shared';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import { PrismaService } from '../../../database/prisma.service';
import type { PrismaLike } from '../../../database/transaction.types';
import { AuditWriter } from '../../audit/audit.writer';
import { PersonaHistoryWriter } from '../../personas/history/persona-history.writer';
import { PersonasRepository } from '../../personas/personas.repository';
import { PersonaPhotosRepository } from '../../personas/photo/persona-photos.repository';

/** A face the terminal wrote: the photo it was made of. */
export type AcceptedFace = { readonly personaId: string; readonly sha256: string };

/** A face the terminal refused (class a on `FDSetUp`): the photo, and the terminal's code. */
export type RejectedFace = { readonly personaId: string; readonly sha256: string; readonly code: string | null };

/**
 * What the terminals said about a photo — the mark next to it in the card
 * (`persona_photos.terminal_verdict`). Written by the sync, never by the
 * operator: the verdict is the terminal's, the system only keeps it.
 *
 * - Accepted — in the executor's own transaction of the applied state: one
 *   UPDATE at most per photo (only `unchecked` turns), and no journal entry —
 *   a photo that fits is what is expected, an entry per photo of a first fill
 *   would be thousands of writes to the SD card saying nothing.
 * - Rejected — after the round, in a transaction of its own through
 *   `withDomainEvents` (it writes the journal): the verdict, the entry
 *   `persona.photoRejected` and the employee's history. Once per file: the
 *   same photo refused again (another terminal, a retry after a change of the
 *   person) is already marked, nothing is written a second time.
 *
 * The photo is kept: a refusal is not a reason to delete what the operator
 * uploaded, and the rest of the person is on the terminal anyway.
 */
@Injectable()
export class PhotoVerdicts {
  private readonly logger = new Logger(PhotoVerdicts.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly photos: PersonaPhotosRepository,
    private readonly personas: PersonasRepository,
    private readonly audit: AuditWriter,
    private readonly history: PersonaHistoryWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
  ) {}

  /** Inside the caller's transaction — the one recording the faces as applied. */
  async accept(db: PrismaLike, faces: readonly AcceptedFace[], at: Date = new Date()): Promise<void> {
    for (const face of faces) await this.photos.markAccepted(db, face.personaId, face.sha256, at);
  }

  /**
   * After the round, out of the device's lane. A person deleted since the
   * refusal is skipped: there is nobody to show the mark to.
   *
   * @returns how many photos turned `rejected` now — the entries written.
   */
  async reject(device: { readonly id: string; readonly name: string }, faces: readonly RejectedFace[]): Promise<number> {
    if (faces.length === 0) return 0;
    const at = new Date();
    const marked = await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      let count = 0;
      for (const face of faces) {
        const reason = faceRejectReasonOf(face.code);
        const turned = await this.photos.markRejected(tx, face.personaId, face.sha256, {
          reason,
          code: face.code,
          deviceId: device.id,
          deviceName: device.name,
          at,
        });
        if (!turned) continue;
        const persona = await this.personas.findById(tx, face.personaId);
        if (persona === null) continue;
        const fio = personaFullName(persona);
        await this.audit.write(tx, {
          type: 'persona.photoRejected',
          actor: null,
          target: { persona: { id: persona.id, fio }, device: { id: device.id, name: device.name } },
          params: { fio, name: device.name, reason: UI_MESSAGES.photoCheck.reasons[reason] },
        });
        await this.history.write(tx, { personaId: persona.id, type: 'persona.photoRejected', actor: null });
        count += 1;
      }
      return { result: count };
    });
    // Ids and counts only (CLAUDE.md, «Устройства», п. 1): no names, no bodies.
    if (marked > 0) this.logger.log(`Device ${device.id} refused ${marked} photo(s) — marked as unfit`);
    return marked;
  }
}
