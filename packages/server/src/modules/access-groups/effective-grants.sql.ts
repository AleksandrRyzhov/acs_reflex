import { Prisma } from '../../../generated/prisma/client';

/**
 * Who is let in where, now (ADR-0026, п. 4): rows (access_group_id, device_id, schedule_id),
 * at most one per (group, device). The single source for the reconciliation, the templates,
 * the counters and the device's groups — never JOIN the grant tables anywhere else.
 * A subquery, not a WITH: callers embed it into their own WITH. No VIEW: the test schema
 * snapshot does not copy views.
 */
export function effectiveGrantsSql(scope: { deviceId?: string; accessGroupId?: string } = {}): Prisma.Sql {
  const conditions: Prisma.Sql[] = [];
  if (scope.deviceId !== undefined) conditions.push(Prisma.sql`i.device_id = ${scope.deviceId}::uuid`);
  if (scope.accessGroupId !== undefined) conditions.push(Prisma.sql`i.access_group_id = ${scope.accessGroupId}::uuid`);
  const where = conditions.length === 0 ? Prisma.empty : Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`;
  return Prisma.sql`SELECT i.access_group_id, i.device_id, i.schedule_id FROM access_group_items i ${where}`;
}
