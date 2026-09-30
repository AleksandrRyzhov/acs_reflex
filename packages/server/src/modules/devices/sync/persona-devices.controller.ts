import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { entityIdSchema, type PersonaDeviceSync } from '@reflex/shared';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import { SessionGuard } from '../../auth/session.guard';
import { PermissionsGuard } from '../../permissions/permissions.guard';
import { RequirePermissions } from '../../permissions/require-permissions.decorator';
import { DeviceSyncService } from './device-sync.service';

/**
 * The employee's card, «на устройствах» (step 118): where the employee is
 * written, waits or was refused.
 *
 * Here, not in PersonasController: the answer is the devices module's state,
 * and PersonasModule cannot import DevicesModule (it already does through
 * AccessGroupsModule — see devices.module.ts).
 *
 * Both rights: the card's viewer sees the employee, but the devices, their
 * names and the terminals' refusals belong to `devices.view` — an operator of
 * personnel without it gets 403, and the card hides the section.
 */
@Controller('personas')
export class PersonaDevicesController {
  constructor(private readonly sync: DeviceSyncService) {}

  @Get(':id/devices')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('personas.view', 'devices.view')
  devices(@Param('id', new ZodValidationPipe(entityIdSchema)) id: string): Promise<PersonaDeviceSync[]> {
    return this.sync.personaDevices(id);
  }
}
