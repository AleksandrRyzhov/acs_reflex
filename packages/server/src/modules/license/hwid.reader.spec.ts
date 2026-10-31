import { describe, expect, it } from 'bun:test';
import { rootMmcDevice } from './hwid.reader';

describe('rootMmcDevice — носитель, с которого загружена система', () => {
  it('Armbian на SD-карте, которая стала mmcblk1 (mmcblk0 — eMMC или SDIO)', () => {
    const mountinfo = [
      '23 28 0:21 / /sys rw,nosuid,nodev,noexec,relatime shared:7 - sysfs sysfs rw',
      '28 1 179:1 / / rw,noatime shared:1 - ext4 /dev/mmcblk1p1 rw,errors=remount-ro',
      '29 28 0:5 / /dev rw,nosuid,relatime shared:2 - devtmpfs udev rw',
    ].join('\n');

    expect(rootMmcDevice(mountinfo)).toBe('mmcblk1');
  });

  it('eMMC с разделами boot0/boot1 — номер устройства без раздела', () => {
    expect(rootMmcDevice('28 1 179:2 / / rw shared:1 - ext4 /dev/mmcblk2p2 rw')).toBe('mmcblk2');
  });

  it('корень не на SD/eMMC (USB-диск, NVMe, overlay) — null: запасной путь по списку', () => {
    expect(rootMmcDevice('28 1 8:1 / / rw shared:1 - ext4 /dev/sda1 rw')).toBeNull();
    // Последнее монтирование в / перекрывает предыдущие.
    const overlay = [
      '28 1 179:1 / / rw shared:1 - ext4 /dev/mmcblk0p1 rw',
      '40 28 0:30 / / rw shared:20 - overlay overlay rw,lowerdir=/x',
    ].join('\n');
    expect(rootMmcDevice(overlay)).toBeNull();
    expect(rootMmcDevice('')).toBeNull();
  });

  it('поле с необязательными метками (shared:1 master:2) не сбивает разбор', () => {
    expect(rootMmcDevice('28 1 179:1 / / rw shared:1 master:2 - ext4 /dev/mmcblk0p1 rw')).toBe('mmcblk0');
  });
});
