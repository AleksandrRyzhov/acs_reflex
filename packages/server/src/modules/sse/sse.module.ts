import { Global, Module } from '@nestjs/common';
import { OUTBOX_POKER } from '../../common/events/outbox-poker';
import { AuthModule } from '../auth/auth.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { OutboxDispatcher } from './outbox.dispatcher';
import { SseController } from './sse.controller';
import { SseConnectionKeeper } from './sse-connection-keeper';
import { SseHub } from './sse.hub';
import { TransientEventsPublisher } from './transient-events.publisher';
import {
  DEFAULT_SSE_HEARTBEAT_INTERVAL_MS,
  DEFAULT_SSE_OUTBOX_CLEANUP_INTERVAL_MS,
  DEFAULT_SSE_OUTBOX_POLL_INTERVAL_MS,
  DEFAULT_SSE_TRANSIENT_THROTTLE_MS,
  SSE_HEARTBEAT_INTERVAL_MS,
  SSE_OUTBOX_CLEANUP_INTERVAL_MS,
  SSE_OUTBOX_POLL_INTERVAL_MS,
  SSE_TRANSIENT_THROTTLE_MS,
} from './sse.constants';

// Global(): withDomainEvents (шаг 37/39) нужен сервисам в других
// feature-модулях (Users, Auth, License), которым сейчас OUTBOX_POKER
// пришлось бы иначе импортировать по отдельности — тот же приём, что
// и у DomainEventsModule.
@Global()
@Module({
  imports: [AuthModule, PermissionsModule],
  controllers: [SseController],
  providers: [
    SseHub,
    SseConnectionKeeper,
    OutboxDispatcher,
    TransientEventsPublisher,
    { provide: SSE_HEARTBEAT_INTERVAL_MS, useValue: DEFAULT_SSE_HEARTBEAT_INTERVAL_MS },
    { provide: SSE_OUTBOX_POLL_INTERVAL_MS, useValue: DEFAULT_SSE_OUTBOX_POLL_INTERVAL_MS },
    { provide: SSE_OUTBOX_CLEANUP_INTERVAL_MS, useValue: DEFAULT_SSE_OUTBOX_CLEANUP_INTERVAL_MS },
    { provide: SSE_TRANSIENT_THROTTLE_MS, useValue: DEFAULT_SSE_TRANSIENT_THROTTLE_MS },
    // useExisting, не useClass: тот же экземпляр, что держит таймер —
    // с useClass Nest создал бы второй OutboxDispatcher со своим
    // интервалом, и записи рассылались бы дважды.
    { provide: OUTBOX_POKER, useExisting: OutboxDispatcher },
  ],
  exports: [SseHub, OutboxDispatcher, OUTBOX_POKER, TransientEventsPublisher],
})
export class SseModule {}
