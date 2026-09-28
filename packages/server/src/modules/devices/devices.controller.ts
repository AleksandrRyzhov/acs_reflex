import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import {
  entityIdSchema,
  probeDeviceSchema,
  saveDeviceConnectionSchema,
  saveDeviceSchema,
  type DeviceItem,
  type DeviceProbeResult,
  type DeviceStatus,
  type ProbeDeviceDto,
  type SaveDeviceConnectionDto,
  type SaveDeviceDto,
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

@Controller('devices')
export class DevicesController {
  constructor(
    private readonly devices: DevicesService,
    private readonly connection: DeviceConnectionService,
    private readonly connections: DeviceConnections,
  ) {}

  @Get()
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('devices.view')
  list(): Promise<DeviceItem[]> {
    return this.devices.list();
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
