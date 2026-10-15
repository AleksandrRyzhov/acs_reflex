import type { JournalEventType } from '@reflex/shared';
import type { TransactionClient } from '../../database/transaction.types';

/**
 * What one journal entry says about the entities it touched — the part of an
 * `AuditWriter.write` that the device sync needs to know what to reconcile
 * (stage2 plan, «Когда запускается сверка»; ADR-0020). Ids only: names and
 * params stay in the journal.
 */
export interface AuditCommittedEntry {
  readonly type: JournalEventType;
  readonly personaId: string | null;
  readonly accessGroupId: string | null;
  readonly deviceId: string | null;
  readonly scheduleId: string | null;
  /**
   * The journal row itself (step 168): the notification router reads its
   * ready `summary` by this key — one query per batch. SyncTrigger ignores it.
   */
  readonly eventKey: { readonly occurredAt: Date; readonly id: bigint };
}

/**
 * Entries written in a transaction, keyed by its client. A WeakMap and not a
 * field of AuditWriter: the key is the transaction itself, so a rolled-back
 * transaction needs no cleanup — nobody takes its entries, and they go with
 * the client to the garbage collector.
 *
 * Module state, not a Nest provider: the writer (modules/audit) and the only
 * reader (withDomainEvents, a plain function in common/) must meet on the
 * same map without either taking the other as a dependency — and the key
 * makes transactions of different callers impossible to mix.
 */
const collected = new WeakMap<TransactionClient, AuditCommittedEntry[]>();

/** Called by AuditWriter for every entry it writes into `tx`. */
export function collectAuditEntry(tx: TransactionClient, entry: AuditCommittedEntry): void {
  const entries = collected.get(tx);
  if (entries) entries.push(entry);
  else collected.set(tx, [entry]);
}

/**
 * Takes (and forgets) what was written into `tx` — withDomainEvents, after the
 * commit. Empty for a transaction without journal entries.
 */
export function takeAuditEntries(tx: TransactionClient): readonly AuditCommittedEntry[] {
  const entries = collected.get(tx) ?? [];
  collected.delete(tx);
  return entries;
}
