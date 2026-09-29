import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import {
  entityIdSchema,
  probeDeviceSchema,
  saveDeviceConnectionSchema,
  saveDeviceSchema,
  setDeviceEnabledSchema,
  setPassagePhotosModeSchema,
  type DeviceItem,
  type DeviceProbeResult,
  type DeviceStatus,
  type ProbeDeviceDto,
  type SaveDeviceConnectionDto,
  type SaveDeviceDto,
  type ServerClockStatus,
  type SetDeviceEnabledDto,
  type SetPassagePhotosModeDto,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { CsrfGuard } from '../auth/csrf.guard';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { SessionGuard } from '../auth/session.guard';
import { PermissionsGuard } from '../permissions/permissions.guard';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { DeviceConnectionService } from './connection/device-connection.service';
import { DeviceConnections } from './connection/device-connections';
import { DevicesService } from './devices.service';
import { DeviceClocks } from './runtime/device-clocks';

@Controller('devices')
export class DevicesController {
  constructor(
    private readonly devices: DevicesService,
    private readonly connection: DeviceConnectionService,
    private readonly connections: DeviceConnections,
    private readonly clocks: DeviceClocks,
  ) {}

  @Get()
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('devices.view')
  list(): Promise<DeviceItem[]> {
    return this.devices.list();
  }

  /**
   * Connection state of every device — the list's status column (step 96).
   * Declared before `:id`, or the router would take `statuses` for an id.
   */
  @Get('statuses')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('devices.view')
  statuses(): Promise<DeviceStatus[]> {
    return this.connections.statuses();
  }

  /**
   * The server's clock as the device runtime sees it (step 97): trusted or
   * not, and whether the terminals' clocks suggest it is wrong. Under
   * `devices`: it is what the operator of devices needs, the banner of
   * `devices.view` holders. Declared before `:id`.
   */
  @Get('clock')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('devices.view')
  clock(): ServerClockStatus {
    return this.clocks.serverStatus();
  }

  /**
   * «Время верное». `devices.manage`: after it the server sets every
   * terminal's clock — a change to devices, not a view.
   */
  @Post('clock/confirm')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('devices.manage')
  @HttpCode(HttpStatus.OK)
  confirmClock(@Req() request: AuthenticatedRequest): Promise<ServerClockStatus> {
    return this.clocks.confirm(request.user);
  }

  @Get(':id')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('devices.view')
  get(@Param('id', new ZodValidationPipe(entityIdSchema)) id: string): Promise<DeviceItem> {
    return this.devices.get(id);
  }

  /**
   * Connection state (step 94). From the server's memory: nothing is sent to
   * the device for it, so `devices.view` is enough.
   */
  @Get(':id/status')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('devices.view')
  status(@Param('id', new ZodValidationPipe(entityIdSchema)) id: string): Promise<DeviceStatus> {
    return this.connections.status(id);
  }

  @Post()
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('devices.manage')
  create(
    @Body(new ZodValidationPipe(saveDeviceSchema)) dto: SaveDeviceDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<DeviceItem> {
    return this.devices.create(dto, request.user);
  }

  @Put(':id')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('devices.manage')
  update(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(saveDeviceSchema)) dto: SaveDeviceDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<DeviceItem> {
    return this.devices.update(id, dto, request.user);
  }


  /** Connection parameters (step 92). The password is write-only. */
  @Put(':id/connection')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('devices.manage')
  updateConnection(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(saveDeviceConnectionSchema)) dto: SaveDeviceConnectionDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<DeviceItem> {
    return this.connection.updateConnection(id, dto, request.user);
  }

  /**
   * Check connection: identity, capability summary, certificate to confirm.
   * `devices.manage`, not `view`: it sends the password (each refusal counts
   * toward the terminal's IP lock) and may pin a certificate.
   */
  @Post(':id/probe')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('devices.manage')
  @HttpCode(HttpStatus.OK)
  probe(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(probeDeviceSchema)) dto: ProbeDeviceDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<DeviceProbeResult> {
    return this.connection.probe(id, dto, request.user);
  }

  /** Enable / disable (step 96): maintenance, nothing is revoked on the terminal. */
  @Put(':id/enabled')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('devices.manage')
  setEnabled(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(setDeviceEnabledSchema)) dto: SetDeviceEnabledDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<DeviceItem> {
    return this.connection.setEnabled(id, dto, request.user);
  }

  /**
   * Passage photos: none / refusals only / all, or `null` — not managed (step
   * 102). The terminal follows on the next tick.
   */
  @Put(':id/passage-photos')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('devices.manage')
  setPassagePhotosMode(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(setPassagePhotosModeSchema)) dto: SetPassagePhotosModeDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<DeviceItem> {
    return this.devices.setPassagePhotosMode(id, dto, request.user);
  }

  /** The quarantined device is now another terminal — confirmed by the operator (step 96). */
  @Post(':id/confirm-replacement')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('devices.manage')
  @HttpCode(HttpStatus.OK)
  confirmReplacement(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<DeviceItem> {
    return this.connection.confirmReplacement(id, request.user);
  }

  @Delete(':id')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('devices.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.devices.remove(id, request.user);
  }
}
