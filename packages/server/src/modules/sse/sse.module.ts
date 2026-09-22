import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { SseController } from './sse.controller';
import { SseHub } from './sse.hub';
import { DEFAULT_SSE_HEARTBEAT_INTERVAL_MS, SSE_HEARTBEAT_INTERVAL_MS } from './sse.constants';

@Module({
  imports: [AuthModule, PermissionsModule],
  controllers: [SseController],
  providers: [
    SseHub,
    { provide: SSE_HEARTBEAT_INTERVAL_MS, useValue: DEFAULT_SSE_HEARTBEAT_INTERVAL_MS },
  ],
  exports: [SseHub],
})
export class SseModule {}
