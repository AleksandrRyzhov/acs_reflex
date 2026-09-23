/**
 * Наименьший свободный номер из диапазона 1..max — для ресурсов с лимитом
 * по количеству, где освободившийся номер (после удаления) должен снова
 * стать доступным: группы доступа (шаг 55), позже — карты, автономера, пин-код.
 *
 * `null`, если весь диапазон занят.
 */
export function firstFreeSlot(used: Iterable<number>, max: number): number | null {
  const usedSet = new Set(used);
  for (let slot = 1; slot <= max; slot++) {
    if (!usedSet.has(slot)) return slot;
  }
  return null;
}
