import { Controller, Get } from '@nestjs/common';
import type { SystemInfo } from '@reflex/shared';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { SystemService } from './system.service';

@Controller('system')
export class SystemController {
  constructor(private readonly system: SystemService) {}

  @Get()
  @RequirePermissions('system.view')
  info(): Promise<SystemInfo> {
    return this.system.info();
  }
}
