import { Injectable } from '@nestjs/common';
import type { IntervalLike } from '@reflex/shared';
import { Prisma } from '../../../../generated/prisma/client';
import type { PrismaLike } from '../../../database/transaction.types';
import { effectiveGrantsSql } from '../../access-groups/effective-grants.sql';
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

/** A successful write ends the person's error on the device. */
const NO_ERROR = { errorClass: null, errorCode: null, errorText: null, errorInputHash: null, retryAt: null } as const;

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

/** A person whose last write to the device failed (`device_personas.error_*`, step 112). */
export interface PersonaFailure {
  readonly personaId: string;
  /** `IsapiErrorClass` of the refusal: `data` (a) or `conflict` (b). */
  readonly errorClass: string;
  readonly errorInputHash: string | null;
  readonly retryAt: Date | null;
  /** Код ошибки (`AppException.code`) и момент её записи — по ним растёт пауза повтора лица (`previousFaceRetries`). */
  readonly errorCode: string | null;
  readonly updatedAt: Date;
}

/** A person's refusal on a device, for the operator (step 118). */
export interface PersonaErrorRow {
  readonly personaId: string;
  readonly errorClass: 'data' | 'conflict';
  readonly errorCode: string;
  /** The message as rendered when the refusal was recorded (`personFailureException`). */
  readonly errorText: string;
  readonly retryAt: Date | null;
  readonly updatedAt: Date;
}

/**
 * An applied part «written, but not as the system wants it now» — «Перезалить
 * всё» (step 118). No md5 is this string, and no face key (`sha256:version`).
 */
export const REWRITE_MARK = 'rewrite';

/** Строк `device_personas` за один INSERT у `recordKeptPersons`. */
const KEPT_BATCH = 1000;

/** What the executor records of a round (step 112), in the order it happened. */
export type AppliedChange =
  /** The person is off the terminal: the row goes. */
  | { readonly kind: 'erased'; readonly personaId: string }
  /** `UserInfo` written: the user part and its template; an earlier error is over. */
  | { readonly kind: 'user'; readonly personaId: string; readonly userHash: string; readonly templateNo: number }
  /**
   * The person's cards on the terminal (step 113): `cardsHash` — written to
   * this hash, and an earlier error is over; `null` — taken off (phase 2) and
   * not written yet. The trim is recorded too: if the desired cards came back
   * to the old hash before phase 5 ran, the reconcile would see nothing to do
   * while the terminal holds no card.
   */
  | {
      readonly kind: 'cards';
      readonly personaId: string;
      readonly cardsHash: string | null;
      /** `false` — another write of the person failed in this round: its error stays. */
      readonly clearsError: boolean;
    }
  /**
   * The person's face on the terminal (step 114), as the cards: `faceKey` —
   * written from this photo and profile, an earlier error is over; `null` —
   * taken off (phase 2) and not written yet.
   */
  | {
      readonly kind: 'face';
      readonly personaId: string;
      readonly faceKey: string | null;
      /**
       * The photo the written face was made of — the executor marks it accepted
       * by the terminal (`PhotoVerdicts`) in the same transaction; `null` with
       * `faceKey` `null`.
       */
      readonly photoSha256: string | null;
      /** `false` — another write of the person failed in this round: its error stays. */
      readonly clearsError: boolean;
    }
  /** The terminal refused the person — kept at the pair for the next rounds and the operator. */
  | {
      readonly kind: 'failed';
      readonly personaId: string;
      readonly errorClass: 'data' | 'conflict';
      readonly errorCode: string;
      readonly errorText: string;
      readonly errorInputHash: string;
      readonly retryAt: Date | null;
    }
  /** Week plan and template N written with this content. */
  | { readonly kind: 'template'; readonly templateNo: number; readonly hash: string }
  /** Template N switched off on the terminal: the number is free unless somebody still points at it. */
  | { readonly kind: 'retired'; readonly templateNo: number };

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
 * (docs/PATTERNS.md, «Транзакции и аудит»).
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
      SELECT t.template_no, t.access_group_id, t.state, t.applied_hash, g.schedule_id,
        CASE WHEN g.schedule_id IS NULL THEN NULL
          ELSE md5(jsonb_build_array(${versions.payload}::int, coalesce(s.intervals, '[]'::jsonb))::text) END AS desired_hash,
        EXISTS (
          SELECT 1 FROM device_personas dp WHERE dp.device_id = t.device_id AND dp.applied_template_no = t.template_no
        ) AS referenced
      FROM device_templates t
      LEFT JOIN (${effectiveGrantsSql({ deviceId })}) g ON g.access_group_id = t.access_group_id
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_array(si.weekday, si.start_minute, si.end_minute)
          ORDER BY si.weekday, si.start_minute, si.end_minute) AS intervals
        FROM schedule_intervals si WHERE si.schedule_id = g.schedule_id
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

  /** People of the device with an error recorded — the pauses the round planner must respect (step 112). */
  async findPersonaFailures(db: PrismaLike, deviceId: string): Promise<PersonaFailure[]> {
    const rows = await db.devicePersona.findMany({
      where: { deviceId, errorClass: { not: null } },
      select: { personaId: true, errorClass: true, errorInputHash: true, retryAt: true, errorCode: true, updatedAt: true },
    });
    return rows.map((row) => ({ ...row, errorClass: row.errorClass! }));
  }

  /** Drops the errors of these people on the device: the terminal holds what they need (step 114). */
  async clearPersonaErrors(db: PrismaLike, deviceId: string, personaIds: readonly string[]): Promise<void> {
    if (personaIds.length === 0) return;
    await db.devicePersona.updateMany({
      where: { deviceId, personaId: { in: [...personaIds] }, errorClass: { not: null } },
      data: NO_ERROR,
    });
  }

  /** The intervals of the schedules, by schedule — what a week plan is built from when it is sent. */
  async findScheduleIntervals(db: PrismaLike, scheduleIds: readonly string[]): Promise<Map<string, IntervalLike[]>> {
    const result = new Map<string, IntervalLike[]>(scheduleIds.map((id) => [id, []]));
    if (scheduleIds.length === 0) return result;
    const rows = await db.scheduleInterval.findMany({
      where: { scheduleId: { in: [...new Set(scheduleIds)] } },
      select: { scheduleId: true, weekday: true, startMinute: true, endMinute: true },
    });
    for (const { scheduleId, ...interval } of rows) result.get(scheduleId)!.push(interval);
    return result;
  }

  /**
   * Records what a round did on the terminal (step 112). The caller cuts the
   * changes into batches — one transaction each (plan: «≤ 20 строк»).
   *
   * - `user` keeps the parts not written in this round as they were (cards
   *   and faces are written by their own phases);
   * - `cards` and `face` update an existing row only: a person gets them
   *   after its `UserInfo`, whose row is made by the `user` change before it;
   * - `failed` on a person without a row (a first `add` refused) makes the row
   *   with nothing applied: the reconcile still sees an `add`;
   * - `template` updates the row by its number whatever its state: numbers are
   *   given out only by the round's own preparation, so the number is still
   *   the one the plan wrote — and a row retired in the meantime must know
   *   that the terminal holds it, or it would never be switched off.
   */
  async applyChanges(db: PrismaLike, deviceId: string, changes: readonly AppliedChange[]): Promise<void> {
    for (const change of changes) {
      switch (change.kind) {
        case 'erased':
          await db.devicePersona.deleteMany({ where: { deviceId, personaId: change.personaId } });
          break;
        case 'user': {
          const applied = { appliedUserHash: change.userHash, appliedTemplateNo: change.templateNo, ...NO_ERROR };
          await db.devicePersona.upsert({
            where: { deviceId_personaId: { deviceId, personaId: change.personaId } },
            create: { deviceId, personaId: change.personaId, ...applied },
            update: applied,
          });
          break;
        }
        case 'cards': {
          // Cards are written only to a person on the terminal — the row is
          // there (its `user` change is recorded earlier in the same list).
          const applied = { appliedCardsHash: change.cardsHash, ...(change.clearsError && NO_ERROR) };
          await db.devicePersona.updateMany({ where: { deviceId, personaId: change.personaId }, data: applied });
          break;
        }
        case 'face': {
          // The same as the cards: a face goes only to a person already on the terminal.
          const applied = { appliedFaceKey: change.faceKey, ...(change.clearsError && NO_ERROR) };
          await db.devicePersona.updateMany({ where: { deviceId, personaId: change.personaId }, data: applied });
          break;
        }
        case 'failed': {
          const error = {
            errorClass: change.errorClass,
            errorCode: change.errorCode,
            errorText: change.errorText,
            errorInputHash: change.errorInputHash,
            retryAt: change.retryAt,
          };
          await db.devicePersona.upsert({
            where: { deviceId_personaId: { deviceId, personaId: change.personaId } },
            create: { deviceId, personaId: change.personaId, ...error },
            update: error,
          });
          break;
        }
        case 'template':
          await db.deviceTemplate.updateMany({ where: { deviceId, templateNo: change.templateNo }, data: { appliedHash: change.hash } });
          break;
        case 'retired':
          await this.releaseRetiredTemplate(db, deviceId, change.templateNo);
          break;
      }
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

  /**
   * People the system wrote to the terminal and did not take off yet — what
   * it keeps admitting when the device is deleted (step 116). A row whose
   * first write failed (`applied_user_hash` NULL) is not on the terminal.
   */
  async countAppliedPersonas(db: PrismaLike, deviceId: string): Promise<number> {
    return db.devicePersona.count({ where: { deviceId, appliedUserHash: { not: null } } });
  }

  /**
   * Сколько записанных людей останется на терминале, если удалить `leaving`.
   * `0` — уходят все, кого система считает записанными: раунд удаляет их
   * `mode: all` (разведка В22). Строка с неудачной первой записью не в счёт —
   * человека на терминале нет, а ряд добавит его снова.
   */
  async countWrittenStaying(db: PrismaLike, deviceId: string, leaving: readonly string[]): Promise<number> {
    return db.devicePersona.count({ where: { deviceId, appliedUserHash: { not: null }, personaId: { notIn: [...leaving] } } });
  }

  /**
   * Every person the system has a row for on the device, with the number it
   * is on the terminal by — for the deep reconcile (step 117). `written` — the
   * user part got through (`applied_user_hash`): the system believes the
   * person is on the terminal. A row whose first write failed is not, but its
   * number is still ours: the person may be there after all (a write whose
   * answer was lost), and the regular round owns it.
   */
  async findAppliedPersonas(
    db: PrismaLike,
    deviceId: string,
  ): Promise<Array<{ personaId: string; terminalNo: number; written: boolean }>> {
    const rows = await db.devicePersona.findMany({
      where: { deviceId },
      select: { personaId: true, appliedUserHash: true },
    });
    const terminalNos = await this.personas.findTerminalNosByIdsIncludingDeleted(
      db,
      rows.map((row) => row.personaId),
    );
    // A physically deleted person takes the row with it (CASCADE): every row has a number.
    return rows.map((row) => ({
      personaId: row.personaId,
      terminalNo: terminalNos.get(row.personaId)!,
      written: row.appliedUserHash !== null,
    }));
  }

  /**
   * The deep reconcile found these people missing from the terminal (step
   * 117): their rows go, and the next reconcile sees them as `add` — or as
   * nothing, if they are not desired either. Only rows still written: a row
   * that got an error meanwhile is the round's.
   */
  async forgetMissingPersonas(db: PrismaLike, deviceId: string, personaIds: readonly string[]): Promise<number> {
    if (personaIds.length === 0) return 0;
    const { count } = await db.devicePersona.deleteMany({
      where: { deviceId, personaId: { in: [...personaIds] }, appliedUserHash: { not: null } },
    });
    return count;
  }

  /**
   * The next round writes every active template of the device again (step
   * 117): people vanished from the terminal, and whatever took them (a reset,
   * another program) may have taken the templates too — the terminal cannot
   * be asked cheaply, and without its template a person written back would
   * have `RightPlan` to nothing. Retiring rows are left alone: resetting them
   * would read as «never written» and they would never be switched off.
   */
  async forgetWrittenTemplates(db: PrismaLike, deviceId: string): Promise<void> {
    await db.deviceTemplate.updateMany({ where: { deviceId, state: 'active' }, data: { appliedHash: null } });
  }

  /**
   * People of the device the terminal refused (step 118), for the operator:
   * the latest first, at most `limit`, and how many there are in all — a
   * terminal refusing 5000 faces is a page, not an export.
   */
  async findPersonaErrorsPage(
    db: PrismaLike,
    deviceId: string,
    limit: number,
  ): Promise<{ total: number; rows: PersonaErrorRow[] }> {
    const where = { deviceId, errorClass: { not: null } };
    const [total, rows] = await Promise.all([
      db.devicePersona.count({ where }),
      db.devicePersona.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { personaId: 'asc' }],
        take: limit,
        select: { personaId: true, errorClass: true, errorCode: true, errorText: true, retryAt: true, updatedAt: true },
      }),
    ]);
    return {
      total,
      rows: rows.map((row) => ({
        personaId: row.personaId,
        errorClass: row.errorClass as PersonaErrorRow['errorClass'],
        errorCode: row.errorCode ?? '',
        errorText: row.errorText ?? '',
        retryAt: row.retryAt,
        updatedAt: row.updatedAt,
      })),
    };
  }

  /** Devices of an access group — where its people are to be (step 118). */
  async findGroupDeviceIds(db: PrismaLike, accessGroupId: string): Promise<string[]> {
    const rows = await db.$queryRaw<Array<{ device_id: string }>>`
      SELECT g.device_id FROM (${effectiveGrantsSql({ accessGroupId })}) g`;
    return rows.map((row) => row.device_id);
  }

  /** One person's rows on every device (step 118, the card's «на устройствах»). */
  async findPersonaRows(
    db: PrismaLike,
    personaId: string,
  ): Promise<Array<{ deviceId: string; written: boolean; error: PersonaErrorRow | null }>> {
    const rows = await db.devicePersona.findMany({
      where: { personaId },
      select: {
        deviceId: true,
        appliedUserHash: true,
        errorClass: true,
        errorCode: true,
        errorText: true,
        retryAt: true,
        updatedAt: true,
      },
    });
    return rows.map((row) => ({
      deviceId: row.deviceId,
      written: row.appliedUserHash !== null,
      error:
        row.errorClass === null
          ? null
          : {
              personaId,
              errorClass: row.errorClass as PersonaErrorRow['errorClass'],
              errorCode: row.errorCode ?? '',
              errorText: row.errorText ?? '',
              retryAt: row.retryAt,
              updatedAt: row.updatedAt,
            },
    }));
  }

  /**
   * «Перезалить всё» (step 118): every part the system wrote to the terminal
   * is marked as written by something else — `REWRITE_MARK`, a value no hash
   * of the reconcile has. The next rounds then see every person on the
   * terminal as a `change` of all their written parts: cards and the face come
   * off and go on again (phase 2, then 5–6), `UserInfo` is set up again.
   *
   * Not «forget the rows» (`forgetTerminal`): a person who must leave the
   * terminal would lose the row that says so, and stay there until the deep
   * reconcile. Not `NULL` either: a `NULL` user part is «never written» — an
   * `add`, whose cards are not taken off first; a `NULL` face is «no face»,
   * not trimmed. Parts that are `NULL` stay `NULL`: nothing of them is there.
   *
   * Errors are dropped: a refusal «until the data change» (class a) is tried
   * again — that is what the operator asks for. Returns the rows marked.
   */
  async markWrittenForRewrite(db: PrismaLike, deviceId: string): Promise<number> {
    return db.$executeRaw`
      UPDATE device_personas SET
        applied_user_hash = CASE WHEN applied_user_hash IS NULL THEN NULL ELSE ${REWRITE_MARK} END,
        applied_cards_hash = CASE WHEN applied_cards_hash IS NULL THEN NULL ELSE ${REWRITE_MARK} END,
        applied_face_key = CASE WHEN applied_face_key IS NULL THEN NULL ELSE ${REWRITE_MARK} END,
        error_class = NULL, error_code = NULL, error_text = NULL, error_input_hash = NULL, retry_at = NULL,
        updated_at = now()
      WHERE device_id = ${deviceId}::uuid`;
  }

  /**
   * The terminal was wiped (adoption, step 116): nothing of what was written
   * is there any more, every number is free. Without this a replaced
   * terminal would be taken for the old one — «already written», nothing sent.
   * People first: their rows point at the template numbers.
   */
  async forgetTerminal(db: PrismaLike, deviceId: string): Promise<void> {
    await db.devicePersona.deleteMany({ where: { deviceId } });
    await db.deviceTemplate.deleteMany({ where: { deviceId } });
  }

  /**
   * Свои, оставленные при принятии и ещё не переписанные (шаг 221): пока они
   * есть, раунд не пишет шаблоны (`planRound`, `holdTemplates`). Отказ по данным
   * (класс a) не держит: такого человека раунд снимает с терминала.
   */
  async countKeptPending(db: PrismaLike, deviceId: string): Promise<number> {
    return db.devicePersona.count({
      where: {
        deviceId,
        appliedUserHash: { not: null },
        appliedTemplateNo: null,
        OR: [{ errorClass: null }, { errorClass: { not: 'data' } }],
      },
    });
  }

  /**
   * Принятие «Оставить сотрудников системы» (шаг 221, ADR-0044, п. 12): свои
   * на терминале — с картами и лицами, но с шаблоном, которого там уже нет
   * (`ClearPlansCfg`), и номером шаблона из чужой раздачи. Строка «записано
   * чем-то другим» (`REWRITE_MARK`, как «Перезалить всё») без номера шаблона:
   * сверка видит `change` всех частей, а планировщик раунда сначала пишет таким
   * людям только `UserInfo` — всем раньше любых лиц (`round-planner.ts`).
   *
   * Не «забыть» их: строка говорит, что человек на терминале — ушёл из группы
   * до раунда — удаляется, удаление устройства спрашивает подтверждение,
   * глубокая сверка не считает его чужим. Вызывается после `forgetTerminal`.
   */
  async recordKeptPersons(db: PrismaLike, deviceId: string, personaIds: readonly string[]): Promise<void> {
    // Пачками: 6 параметров на строку, у Postgres их не больше 65535 на запрос.
    for (let start = 0; start < personaIds.length; start += KEPT_BATCH) {
      await db.devicePersona.createMany({
        data: personaIds.slice(start, start + KEPT_BATCH).map((personaId) => ({
          deviceId,
          personaId,
          appliedUserHash: REWRITE_MARK,
          appliedCardsHash: REWRITE_MARK,
          appliedFaceKey: REWRITE_MARK,
          appliedTemplateNo: null,
        })),
      });
    }
  }
}
