import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { AppException, encodeMediaFrame, MEDIA_FRAME_TYPES, type JournalEventType } from '@reflex/shared';
import type { Device } from '../../../../generated/prisma/client';
import type { AuditCommittedEntry } from '../../../common/events/audit-committed';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { AppConfigService } from '../../../config/app-config.service';
import { PrismaService } from '../../../database/prisma.service';
import { connectionGap } from '../../devices/connection/device-clients';
import { DEVICE_SECRET_CIPHER, type DeviceSecretCipher } from '../../devices/credentials/device-secret-cipher';
import { DevicesRepository } from '../../devices/devices.repository';
import { DeviceMediaSession } from './device-media-session';
import type { IntercomMediaSource } from './intercom-media-source';
import {
  INTERCOM_MEDIA_SETTINGS,
  MAX_VIEWERS,
  MAX_VIEWERS_PER_DEVICE,
  type IntercomMediaSettings,
} from './intercom-media.settings';
import { MediaViewer, type MediaSink } from './media-viewer';
import { DEFAULT_RTSP_PORT, rtspEndpointOf, videoChannelOf, type RtspEndpoint } from './rtsp-session';

/**
 * Записи журнала, после которых видео устройства закрывается: выключено,
 * удалено, сменились адрес, порт, логин или пароль, терминал не принял пароль
 * или по адресу отвечает другой терминал. Пароль RTSP — пароль устройства
 * (ADR-0033, «Последствия»). Открытие двери (`device.doorControlled`) и прочие
 * настройки видео не трогают: дверь открывают и во время разговора (Д3).
 * Те же записи закрывают разговор через устройство (шаг 176).
 */
export const CLOSING_ENTRIES: ReadonlySet<JournalEventType> = new Set<JournalEventType>([
  'device.disabled',
  'device.deleted',
  'device.connectionChanged',
  'device.networkChanged',
  'device.authFailed',
  'device.identityMismatch',
  'device.certificateMismatch',
]);

const HEARTBEAT = encodeMediaFrame(MEDIA_FRAME_TYPES.heartbeat, 0);

/** Место под зрителя, занятое на время проверок и записи в журнал: лимит не обгоняют параллельные запросы. */
export interface MediaReservation {
  readonly deviceId: string;
  released: boolean;
}

type Unsubscribe = () => void;

/** Пользователь больше не смотрит видео устройства: закрыл последний поток или поток закрыт сервером. */
export type ViewerLeftListener = (deviceId: string, userId: string) => void;

/**
 * Видео терминалов в браузер (ADR-0033, п. 2, 5, 6; шаг 175): реестр сессий по
 * устройствам, лимит зрителей, heartbeat, закрытие по событиям.
 *
 * - Одна сессия RTSP на устройство (`DeviceMediaSession`), не больше
 *   `MAX_VIEWERS_PER_DEVICE` зрителей на устройство и `MAX_VIEWERS` всего —
 *   `intercom.tooManyViewers`. Терминал держит 6 сессий RTSP (разведка 173), мы
 *   берём одну.
 * - Медиа идёт мимо `DeviceLane` (ADR-0033, п. 5): долгое соединение заняло бы
 *   очередь, и дверь ждала бы конца просмотра.
 * - Закрытие: записи журнала устройства из `CLOSING_ENTRIES` (`audit.committed`),
 *   отзыв прав пользователя (как у потока мониторинга, ADR-0028, п. 3), остановка
 *   сервера.
 *
 * Состояние — только в памяти: ни сессии, ни зрители, ни кадры в БД и на диск
 * не попадают (износ SD).
 */
@Injectable()
export class IntercomMediaHub implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(IntercomMediaHub.name);
  private readonly sessions = new Map<string, DeviceMediaSession>();
  /** На время SIP-вызова сессия устройства берёт кадры отсюда, а не из RTSP. */
  private readonly sources = new Map<string, IntercomMediaSource>();
  private readonly reserved = new Map<string, number>();
  private readonly unsubscribes: Unsubscribe[] = [];
  private readonly viewerLeftListeners = new Set<ViewerLeftListener>();
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly devices: DevicesRepository,
    @Inject(DEVICE_SECRET_CIPHER) private readonly cipher: DeviceSecretCipher,
    private readonly domainEvents: DomainEventsService,
    @Inject(INTERCOM_MEDIA_SETTINGS) private readonly settings: IntercomMediaSettings,
    private readonly config: AppConfigService,
  ) {}

  onModuleInit(): void {
    // Домофония выключена (ADR-0052): видео не открывается — и подписки не нужны.
    if (!this.config.intercomEnabled) return;
    const endUser = ({ userId }: { userId: string }): void => {
      for (const session of this.sessions.values()) session.endUser(userId, 'forbidden');
    };
    this.unsubscribes.push(
      this.domainEvents.on('user.permissionsChanged', endUser),
      this.domainEvents.on('user.deactivated', endUser),
      this.domainEvents.on('user.deleted', endUser),
      this.domainEvents.on('audit.committed', ({ entries }) => this.onAuditCommitted(entries)),
    );
  }

  async onModuleDestroy(): Promise<void> {
    for (const unsubscribe of this.unsubscribes) unsubscribe();
    await Promise.all([...this.sessions.values()].map((session) => session.stop('shutdown')));
  }

  /** Бросает `intercom.tooManyViewers` до открытия потока — ответ уйдёт обычным JSON. */
  reserve(device: Pick<Device, 'id' | 'name'>): MediaReservation {
    const onDevice = (this.sessions.get(device.id)?.viewerCount ?? 0) + (this.reserved.get(device.id) ?? 0);
    if (onDevice >= MAX_VIEWERS_PER_DEVICE) {
      throw new AppException('intercom.tooManyViewers', { name: device.name, deviceId: device.id, max: MAX_VIEWERS_PER_DEVICE });
    }
    if (this.totalViewers() >= MAX_VIEWERS) {
      throw new AppException('intercom.tooManyViewers', { name: device.name, deviceId: device.id, max: MAX_VIEWERS });
    }
    this.reserved.set(device.id, (this.reserved.get(device.id) ?? 0) + 1);
    return { deviceId: device.id, released: false };
  }

  release(reservation: MediaReservation): void {
    if (reservation.released) return;
    reservation.released = true;
    const left = (this.reserved.get(reservation.deviceId) ?? 1) - 1;
    if (left > 0) this.reserved.set(reservation.deviceId, left);
    else this.reserved.delete(reservation.deviceId);
  }

  /**
   * Зритель занимает зарезервированное место; заголовки ответа уже отправлены.
   * Сессии устройства нет — открывается (или переиспользуется, пока живёт после
   * ухода последнего зрителя). Возвращает id зрителя для `detach`.
   */
  attach(reservation: MediaReservation, userId: string, sink: MediaSink, hearsAudio?: () => boolean): string {
    this.release(reservation);
    const { deviceId } = reservation;
    const session = this.sessionOf(deviceId);
    const viewer = new MediaViewer(randomUUID(), userId, sink, this.settings, hearsAudio);
    session.add(viewer);
    this.heartbeatTimer ??= setInterval(() => this.heartbeat(), this.settings.heartbeatMs);
    this.logger.log(`Intercom media device ${deviceId}: viewer opened (${session.viewerCount} on device)`);
    return viewer.id;
  }

  /**
   * Соединение зрителя закрылось — клиентом или сервером (`end` закрывает
   * ответ, и его `close` приходит сюда же). Последний поток пользователя на
   * устройстве — слушателям `onViewerLeft` (разговор закрывается, шаг 176).
   */
  detach(deviceId: string, viewerId: string, userId: string): void {
    const session = this.sessions.get(deviceId);
    session?.remove(viewerId);
    if (session?.hasViewerOf(userId)) return;
    for (const listener of this.viewerLeftListeners) listener(deviceId, userId);
  }

  onViewerLeft(listener: ViewerLeftListener): Unsubscribe {
    this.viewerLeftListeners.add(listener);
    return () => {
      this.viewerLeftListeners.delete(listener);
    };
  }

  /**
   * SIP-вызов подменяет RTSP. Источник кладёт кадры в ту же сессию: один буфер
   * на всех зрителей, без второй копии.
   */
  useSource(deviceId: string, source: IntercomMediaSource): void {
    const previous = this.sources.get(deviceId);
    this.sources.set(deviceId, source);
    if (previous && previous !== source) previous.stop();
    const session = this.sessionOf(deviceId, false);
    session.adoptExternal();
    if (this.sources.get(deviceId) !== source) return;
    source.start({
      video: (unit) => session.ingestVideo(unit),
      audio: (chunk) => session.ingestAudio(chunk),
    });
  }

  /**
   * Конец подмены. Чужой источник не снимается: в хабе должен лежать именно
   * этот. Зрителей не осталось — сессия закрывается, иначе снова RTSP.
   */
  clearSource(deviceId: string, source: IntercomMediaSource): void {
    if (this.sources.get(deviceId) !== source) return;
    this.sources.delete(deviceId);
    source.stop();
    const session = this.sessions.get(deviceId);
    if (!session) return;
    session.leaveExternal();
    if (session.viewerCount === 0) void session.stop(null);
  }

  /** Открытых потоков видео устройства — `GET /intercom/:deviceId/status`. */
  viewersOf(deviceId: string): number {
    return this.sessions.get(deviceId)?.viewerCount ?? 0;
  }

  /** Сессии и зрители — для тестов. */
  get state(): { sessions: number; viewers: number; playing: (deviceId: string) => boolean } {
    return {
      sessions: this.sessions.size,
      viewers: this.totalViewers(),
      playing: (deviceId) => this.sessions.get(deviceId)?.playing ?? false,
    };
  }

  private sessionOf(deviceId: string, startRtsp = true): DeviceMediaSession {
    let session = this.sessions.get(deviceId);
    if (!session) {
      session = new DeviceMediaSession(
        deviceId,
        { endpoint: () => this.endpointOf(deviceId), ended: (ended) => this.onSessionEnded(ended) },
        this.settings,
        this.logger,
      );
      this.sessions.set(deviceId, session);
      if (startRtsp) session.start();
    }
    return session;
  }

  private totalViewers(): number {
    let total = 0;
    for (const session of this.sessions.values()) total += session.viewerCount;
    for (const count of this.reserved.values()) total += count;
    return total;
  }

  private onAuditCommitted(entries: readonly AuditCommittedEntry[]): void {
    for (const entry of entries) {
      if (entry.deviceId === null || !CLOSING_ENTRIES.has(entry.type)) continue;
      void this.sessions.get(entry.deviceId)?.stop('deviceChanged');
    }
  }

  private onSessionEnded(session: DeviceMediaSession): void {
    if (this.sessions.get(session.deviceId) === session) this.sessions.delete(session.deviceId);
    if (this.sessions.size === 0 && this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private heartbeat(): void {
    const now = performance.now();
    for (const session of this.sessions.values()) session.heartbeat(HEARTBEAT, now);
  }

  /**
   * Свежая строка устройства на каждое подключение: порт RTSP и канал — из возможностей
   * терминала (`Security/adminAccesses`, `Streaming/channels`), не прочитаны — 554 и 101.
   */
  private async endpointOf(deviceId: string): Promise<RtspEndpoint | null> {
    const device = await this.devices.findRuntimeDevice(this.prisma, deviceId);
    if (!device || !device.enabled || connectionGap(device) !== null) return null;
    return rtspEndpointOf(device, this.cipher, device.capabilities?.rtspPort ?? DEFAULT_RTSP_PORT, videoChannelOf(device));
  }
}
