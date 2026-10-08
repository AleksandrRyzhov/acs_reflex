import { Prisma } from '../../../generated/prisma/client';

/**
 * Who is let in where, now (ADR-0026, п. 4): rows (access_group_id, device_id, schedule_id),
 * at most one per (group, device). The single source for the reconciliation, the templates,
 * the counters and the device's groups — never JOIN the grant tables anywhere else.
 * A subquery, not a WITH: callers embed it into their own WITH. No VIEW: the test schema
 * snapshot does not copy views.
 *
 * Строка группы пускает через все двери своей зоны (`all_doors`) или только через выбранные;
 * дверь без зоны не пускает никого. Одна строка на (группа, зона), дверь — в одной зоне:
 * отсюда «не больше одной строки на пару группа-дверь».
 */
export function effectiveGrantsSql(scope: { deviceId?: string; accessGroupId?: string } = {}): Prisma.Sql {
  const conditions: Prisma.Sql[] = [
    Prisma.sql`(z.all_doors OR EXISTS (
      SELECT 1 FROM access_group_zone_doors zd
      WHERE zd.access_group_id = z.access_group_id AND zd.territory_id = z.territory_id AND zd.device_id = d.id))`,
  ];
  if (scope.deviceId !== undefined) conditions.push(Prisma.sql`d.id = ${scope.deviceId}::uuid`);
  if (scope.accessGroupId !== undefined) conditions.push(Prisma.sql`z.access_group_id = ${scope.accessGroupId}::uuid`);
  return Prisma.sql`SELECT z.access_group_id, d.id AS device_id, z.schedule_id
    FROM access_group_zones z
    JOIN devices d ON d.territory_id = z.territory_id
    WHERE ${Prisma.join(conditions, ' AND ')}`;
}
