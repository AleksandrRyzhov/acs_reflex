import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../../generated/prisma/client';
import type { PrismaLike } from '../../../database/transaction.types';
import { PersonasRepository } from '../../personas/personas.repository';
import { payloadProfileKey, type TerminalPayloadProfile } from '../payload/payload-profile';
import { FACE_PROFILE_VERSION, PAYLOAD_VERSION } from '../payload/payload-versions';
import type { TemplateAllocationPlan, TemplateRow, TemplateState } from './template-allocation';

/** The versions the hashes are made with. A parameter only so tests can show each is in its hash. */
export interface ReconciliationVersions {
  readonly payload: number;
  readonly faceProfile: number;
}

const CURRENT_VERSIONS: ReconciliationVersions = { payload: PAYLOAD_VERSION, faceProfile: FACE_PROFILE_VERSION };

/** What must be on the terminal for one person (`desiredTerminalStateSql`). */
export interface DesiredPersona {
  readonly terminalNo: number;
  /** The group's template number on this device — goes into `RightPlan`. */
  readonly templateNo: number;
  readonly userHash: string;
  readonly cardsHash: string;
  /** `sha256:FACE_PROFILE_VERSION`; `null` — no photo, no face on the terminal. */
  readonly faceKey: string | null;
}

/** A `device_personas` row: what was written. Each part `null` — not written. */
export interface AppliedPersona {
  readonly userHash: string | null;
  readonly cardsHash: string | null;
  readonly faceKey: string | null;
  readonly templateNo: number | null;
}

/**
 * One person whose terminal state differs from the desired one (stage2 plan,
 * «Сверка в SQL»). The phases of a round (step 111) are built from these:
 * - `add` — not on the terminal: no row, or the user part was never written
 *   (the first attempt failed);
 * - `change` — on it, some parts differ; which ones is in the flags — cards
 *   are rewritten as a whole on `cards`, the face on `face`;
 * - `delete` — must not be on it: deleted, the group left the device, the
 *   group has no template number here.
 */
export type PersonaDivergence =
  | {
      readonly kind: 'add';
      readonly personaId: string;
      readonly desired: DesiredPersona;
      readonly applied: AppliedPersona | null;
    }
  | {
      readonly kind: 'change';
      readonly personaId: string;
      readonly desired: DesiredPersona;
      readonly applied: AppliedPersona;
      readonly user: boolean;
      readonly cards: boolean;
      readonly face: boolean;
    }
  | {
      readonly kind: 'delete';
      readonly personaId: string;
      /** employeeNo to erase by; the person may be deleted — the number stays. */
      readonly terminalNo: number;
      readonly applied: AppliedPersona;
    };

/**
 * One template to act on:
 * - `write` — active, and its content (the schedule's intervals on this
 *   device, the payload version) differs from what was written;
 * - `retire` — retiring: to be switched off on the terminal (if it was ever
 *   written) and released once nobody applied references it (phase 7).
 */
export type TemplateDivergence =
  | {
      readonly kind: 'write';
      readonly templateNo: number;
      readonly accessGroupId: string;
      /** Whose intervals make the week plan. */
      readonly scheduleId: string;
      readonly desiredHash: string;
      readonly appliedHash: string | null;
    }
  | {
      readonly kind: 'retire';
      readonly templateNo: number;
      /** It was written to the terminal — there is something to switch off. */
      readonly written: boolean;
      /** Some `device_personas.applied_template_no` still points here. */
      readonly referenced: boolean;
    };

interface PersonaDiffRow {
  persona_id: string;
  terminal_no: number | null;
  template_no: number | null;
  user_hash: string | null;
  cards_hash: string | null;
  face_key: string | null;
  has_row: boolean;
  applied_user_hash: string | null;
  applied_cards_hash: string | null;
  applied_face_key: string | null;
  applied_template_no: number | null;
}

interface TemplateDiffRow {
  template_no: number;
  access_group_id: string | null;
  state: TemplateState;
  applied_hash: string | null;
  schedule_id: string | null;
  desired_hash: string | null;
  referenced: boolean;
}

/**
 * `device_templates` and `device_personas` — what is on each terminal (step 106;
 * stage2 plan, «Состояние синхронизации»), and the reconciliation of it with
 * the desired state (step 108; ADR-0019).
 *
 * Methods take `PrismaLike` first: the transaction belongs to the caller
 * (_PATTERNS.md, «Транзакции и аудит»).
 */
@Injectable()
export class DeviceSyncRepository {
  constructor(private readonly personas: PersonasRepository) {}

  /**
   * People of one device whose terminal state differs from the desired one;
   * in sync — not listed. Ordered by id: stable between runs, the round picks
   * its own order (hot people first, step 111).
   *
   * `device_personas` is cut to the device (and to `personaIds`) BEFORE the
   * FULL JOIN: a row of another device, or of a person outside the targeted
   * list, would otherwise come out as «must not be here» — a deletion.
   *
   * @param personaIds only these people — the targeted run on a signal. A
   *   deleted person in the list comes out as `delete`, as in the full run.
   */
  async reconcilePersonas(
    db: PrismaLike,
    deviceId: string,
    profile: TerminalPayloadProfile,
    personaIds?: readonly string[],
    versions: ReconciliationVersions = CURRENT_VERSIONS,
  ): Promise<PersonaDivergence[]> {
    const desired = this.personas.desiredTerminalStateSql({
      deviceId,
      profileKey: payloadProfileKey(profile),
      payloadVersion: versions.payload,
      faceProfileVersion: versions.faceProfile,
      personaIds,
    });
    const scope = personaIds === undefined ? Prisma.empty : Prisma.sql`AND persona_id = ANY(${[...personaIds]}::uuid[])`;
    const rows = await db.$queryRaw<PersonaDiffRow[]>`
      WITH d AS (${desired}),
      a AS (
        SELECT persona_id, applied_user_hash, applied_cards_hash, applied_face_key, applied_template_no
        FROM device_personas WHERE device_id = ${deviceId}::uuid ${scope}
      )
      SELECT coalesce(d.persona_id, a.persona_id) AS persona_id, d.terminal_no, d.template_no,
        d.user_hash, d.cards_hash, d.face_key, a.persona_id IS NOT NULL AS has_row,
        a.applied_user_hash, a.applied_cards_hash, a.applied_face_key, a.applied_template_no
      FROM d FULL JOIN a ON a.persona_id = d.persona_id
      WHERE d.persona_id IS NULL OR a.persona_id IS NULL
        OR d.user_hash IS DISTINCT FROM a.applied_user_hash
        OR d.cards_hash IS DISTINCT FROM a.applied_cards_hash
        OR d.face_key IS DISTINCT FROM a.applied_face_key
      ORDER BY 1`;

    // Erased people have no row in the desired state, so no terminal number
    // either; `personas` is read in its repository only.
    const erased = rows.filter((row) => row.user_hash === null).map((row) => row.persona_id);
    const terminalNos = await this.personas.findTerminalNosByIdsIncludingDeleted(db, erased);

    return rows.map((row): PersonaDivergence => {
      const applied: AppliedPersona | null = row.has_row
        ? {
            userHash: row.applied_user_hash,
            cardsHash: row.applied_cards_hash,
            faceKey: row.applied_face_key,
            templateNo: row.applied_template_no,
          }
        : null;
      if (row.user_hash === null) {
        // A physically deleted person takes the row with it (CASCADE) — a row
        // without a person cannot be here.
        return { kind: 'delete', personaId: row.persona_id, terminalNo: terminalNos.get(row.persona_id)!, applied: applied! };
      }
      const desired: DesiredPersona = {
        terminalNo: row.terminal_no!,
        templateNo: row.template_no!,
        userHash: row.user_hash,
        cardsHash: row.cards_hash!,
        faceKey: row.face_key,
      };
      if (applied === null || applied.userHash === null) {
        return { kind: 'add', personaId: row.persona_id, desired, applied };
      }
      return {
        kind: 'change',
        personaId: row.persona_id,
        desired,
        applied,
        user: desired.userHash !== applied.userHash,
        cards: desired.cardsHash !== applied.cardsHash,
        face: desired.faceKey !== applied.faceKey,
      };
    });
  }

  /**
   * Templates of one device to write or retire. The hash is over the content
   * of the intervals (`weekday, start, end`), not their ids or the schedule's
   * `updated_at`: the editor recreates every interval on each save, so those
   * change without the week plan changing. Sorted — the order of rows is not
   * the content. The template number is not in the hash: a row never changes
   * its number, and reactivation resets `applied_hash` (step 106).
   *
   * An active row whose group no longer has this device is not listed: the
   * allocator of the same round retires it first (step 111 runs both in one
   * transaction); on its own it would have no schedule to write.
   */
  async reconcileTemplates(
    db: PrismaLike,
    deviceId: string,
    versions: ReconciliationVersions = CURRENT_VERSIONS,
  ): Promise<TemplateDivergence[]> {
    const rows = await db.$queryRaw<TemplateDiffRow[]>`
      SELECT t.template_no, t.access_group_id, t.state, t.applied_hash, i.schedule_id,
        CASE WHEN i.schedule_id IS NULL THEN NULL
          ELSE md5(jsonb_build_array(${versions.payload}::int, coalesce(s.intervals, '[]'::jsonb))::text) END AS desired_hash,
        EXISTS (
          SELECT 1 FROM device_personas dp WHERE dp.device_id = t.device_id AND dp.applied_template_no = t.template_no
        ) AS referenced
      FROM device_templates t
      LEFT JOIN access_group_items i ON i.access_group_id = t.access_group_id AND i.device_id = t.device_id
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_array(si.weekday, si.start_minute, si.end_minute)
          ORDER BY si.weekday, si.start_minute, si.end_minute) AS intervals
        FROM schedule_intervals si WHERE si.schedule_id = i.schedule_id
      ) s ON true
      WHERE t.device_id = ${deviceId}::uuid
      ORDER BY t.template_no`;

    const result: TemplateDivergence[] = [];
    for (const row of rows) {
      if (row.state === 'retiring') {
        result.push({
          kind: 'retire',
          templateNo: row.template_no,
          written: row.applied_hash !== null,
          referenced: row.referenced,
        });
      } else if (row.desired_hash !== null && row.desired_hash !== row.applied_hash) {
        result.push({
          kind: 'write',
          templateNo: row.template_no,
          accessGroupId: row.access_group_id!,
          scheduleId: row.schedule_id!,
          desiredHash: row.desired_hash,
          appliedHash: row.applied_hash,
        });
      }
    }
    return result;
  }

  /**
   * Serializes template allocation of one device: two allocations reading the
   * same free number would collide on the primary key. `NO KEY UPDATE`, not
   * `UPDATE`: it does not wait for inserts into `device_personas` (their FK
   * takes `KEY SHARE` on the device row). `false` — no such device.
   */
  async lockDeviceTemplates(db: PrismaLike, deviceId: string): Promise<boolean> {
    const rows = await db.$queryRaw<unknown[]>`SELECT 1 FROM devices WHERE id = ${deviceId}::uuid FOR NO KEY UPDATE`;
    return rows.length === 1;
  }

  async findTemplates(db: PrismaLike, deviceId: string): Promise<TemplateRow[]> {
    const rows = await db.deviceTemplate.findMany({
      where: { deviceId },
      orderBy: { templateNo: 'asc' },
      select: {
        templateNo: true,
        accessGroupId: true,
        state: true,
        appliedHash: true,
        _count: { select: { appliedPersonas: true } },
      },
    });
    return rows.map((row) => ({
      templateNo: row.templateNo,
      accessGroupId: row.accessGroupId,
      state: row.state as TemplateState,
      applied: row.appliedHash !== null,
      referenced: row._count.appliedPersonas > 0,
    }));
  }

  /**
   * Updates first — a row that lets its group go must do so before the group's
   * new row appears (unique `(device_id, access_group_id)`) — then deletes, then
   * inserts into the numbers the deletes freed.
   */
  async applyTemplatePlan(db: PrismaLike, deviceId: string, plan: TemplateAllocationPlan): Promise<void> {
    for (const row of plan.update) {
      await db.deviceTemplate.update({
        where: { deviceId_templateNo: { deviceId, templateNo: row.templateNo } },
        data: { state: row.state, accessGroupId: row.accessGroupId, ...(row.resetApplied && { appliedHash: null }) },
      });
    }
    if (plan.release.length > 0) {
      await db.deviceTemplate.deleteMany({ where: { deviceId, templateNo: { in: [...plan.release] } } });
    }
    if (plan.create.length > 0) {
      await db.deviceTemplate.createMany({ data: plan.create.map((row) => ({ deviceId, ...row })) });
    }
  }

  /**
   * The end of retirement (step 112, phase 7): the template is switched off on
   * the terminal — the number is free unless somebody applied still points at
   * it. `false` — the row is not retiring (the group came back) or referenced.
   * The foreign key from `device_personas` guards the same fact against a
   * concurrent write.
   */
  async releaseRetiredTemplate(db: PrismaLike, deviceId: string, templateNo: number): Promise<boolean> {
    const { count } = await db.deviceTemplate.deleteMany({
      where: { deviceId, templateNo, state: 'retiring', appliedPersonas: { none: {} } },
    });
    return count === 1;
  }
}
