import type { AccessGroupZoneDto } from '@reflex/shared';
import type { PrismaClient } from '../../generated/prisma/client';

/** Клиент Prisma теста или приложения (`e2e.prisma`) — нужны только эти таблицы. */
type GrantsDb = Pick<PrismaClient, 'device' | 'territory' | 'accessGroupZone' | 'accessGroupZoneDoor'>;

/**
 * Дверь в зоне: неразмещённое устройство встаёт в свою зону `t-<первые 8 символов id>`.
 * Своя зона на устройство — чтобы тесты, писавшие «устройство + расписание», не
 * получали чужие двери через строку «все двери».
 */
export async function placeDevice(prisma: GrantsDb, deviceId: string): Promise<number> {
  const device = await prisma.device.findUniqueOrThrow({ where: { id: deviceId }, select: { territoryId: true } });
  if (device.territoryId !== null) return device.territoryId;

  const name = `t-${deviceId.slice(0, 8)}`;
  const zone =
    (await prisma.territory.findFirst({ where: { name, deletedAt: null }, select: { id: true } })) ??
    (await prisma.territory.create({ data: { name }, select: { id: true } }));
  await prisma.device.update({ where: { id: deviceId }, data: { territoryId: zone.id } });
  return zone.id;
}

/**
 * Группа пускает через устройство с расписанием — то, что раньше было строкой
 * «устройство + расписание»: строка зоны устройства с выбранными дверями и сама дверь
 * (или дверь в уже существующую строку той же зоны).
 */
export async function grantDeviceAccess(
  prisma: GrantsDb,
  grant: { accessGroupId: string; deviceId: string; scheduleId: string },
): Promise<void> {
  const territoryId = await placeDevice(prisma, grant.deviceId);
  const key = { accessGroupId_territoryId: { accessGroupId: grant.accessGroupId, territoryId } };
  const row = await prisma.accessGroupZone.findUnique({ where: key });
  if (!row) {
    await prisma.accessGroupZone.create({
      data: { accessGroupId: grant.accessGroupId, territoryId, scheduleId: grant.scheduleId, allDoors: false },
    });
  } else if (row.scheduleId !== grant.scheduleId) {
    throw new Error('grantDeviceAccess: the zone row of this group already has another schedule');
  }
  await prisma.accessGroupZoneDoor.createMany({
    data: [{ accessGroupId: grant.accessGroupId, territoryId, deviceId: grant.deviceId }],
    skipDuplicates: true,
  });
}

/**
 * То же для HTTP: размещает устройства и возвращает `zones` для
 * `POST/PUT /access-groups` — строку «выбранные двери» на зону.
 */
export async function zonesPayload(
  prisma: GrantsDb,
  items: ReadonlyArray<{ deviceId: string; scheduleId: string }>,
): Promise<AccessGroupZoneDto[]> {
  const zones = new Map<number, AccessGroupZoneDto>();
  for (const item of items) {
    const territoryId = await placeDevice(prisma, item.deviceId);
    const zone = zones.get(territoryId);
    if (!zone) {
      zones.set(territoryId, { territoryId, scheduleId: item.scheduleId, allDoors: false, deviceIds: [item.deviceId] });
    } else if (zone.scheduleId !== item.scheduleId) {
      throw new Error('zonesPayload: two doors of one zone with different schedules');
    } else {
      zone.deviceIds.push(item.deviceId);
    }
  }
  return [...zones.values()];
}
