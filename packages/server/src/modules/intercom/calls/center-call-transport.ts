import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { CenterCallCommand } from '../../devices/events/event-stream';
import { AppConfigService } from '../../../config/app-config.service';
import { DeviceEventStreams } from '../../devices/events/device-event-streams';
import { IntercomCalls } from './intercom-calls';

/**
 * Кнопка «Центр» (шаг 178): приходит не по SIP, а частью `voiceTalkEvent` потока
 * `subscribeEvent` — и при включённой станции тоже (разведка 210, С4). Здесь только
 * вход: `request` → звонок движка 215, `cancel` → посетитель ушёл или ~60 с без ответа.
 * Ответ и отбой (`callSignal`) шлёт движок через `IntercomTalks`, отказа «Центру» нет.
 *
 * Досланное при переподключении потока (`currentEvent: false`) звонок не начинает:
 * посетитель давно мог уйти. Досланный `cancel` закрывает висящий вызов. Без потока
 * событий у терминала «ошибка вызова» (разведка 173) — это `DeviceEventStreams`.
 */
@Injectable()
export class CenterCallTransport implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CenterCallTransport.name);
  private unsubscribe: (() => void) | null = null;

  constructor(
    private readonly streams: DeviceEventStreams,
    private readonly calls: IntercomCalls,
    private readonly config: AppConfigService,
  ) {}

  onModuleInit(): void {
    // Домофония выключена (ADR-0052): «Центр» от терминала не слушаем — звонка нет.
    if (!this.config.intercomEnabled) return;
    this.unsubscribe = this.streams.onCenterCall((deviceId, cmdType, current) => this.signal(deviceId, cmdType, current));
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private signal(deviceId: string, cmdType: CenterCallCommand, current: boolean | null): void {
    if (cmdType === 'cancel') {
      this.calls.cancelCenter(deviceId);
      return;
    }
    if (current === false) {
      this.logger.log(`Intercom center call on device ${deviceId}: re-sent request ignored`);
      return;
    }
    this.calls.ringCenter(deviceId);
  }
}
