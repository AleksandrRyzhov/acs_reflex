import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Query, Req, Res, StreamableFile, UseGuards } from '@nestjs/common';
import {
  adoptDeviceSchema,
  copyDeviceSchema,
  type CopyDeviceDto,
  doorCommandSchema,
  entityIdSchema,
  probeDeviceSchema,
  removeDeviceQuerySchema,
  saveDeviceConnectionSchema,
  saveDeviceSchema,
  saveDeviceSettingsSchema,
  changeDeviceNetworkSchema,
  type ChangeDeviceNetworkDto,
  type DeviceNetworkChangeStatus,
  type DeviceNetworkView,
  setDeviceEnabledSchema,
  setPassagePhotosSchema,
  type AdoptDeviceDto,
  type CapturedCard,
  type DeviceCaptureSource,
  type UnknownCard,
  type DoorCommandDto,
  type DeviceAdoptionInspection,
  type DeviceDiagnostics,
  type DeviceItem,
  type DeviceProbeResult,
  type DeviceStatus,
  type DeviceSyncOverview,
  type ProbeDeviceDto,
  type RemoveDeviceQuery,
  type SaveDeviceConnectionDto,
  type SaveDeviceDto,
  type SaveDeviceSettingsDto,
  type DeviceSettingsReading,
  type DeviceSettingsView,
  type ServerClockStatus,
  type SetDeviceEnabledDto,
  type SetPassagePhotosDto,
} from '@reflex/shared';
import type { Response } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { CsrfGuard } from '../auth/csrf.guard';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { SessionGuard } from '../auth/session.guard';
import { PermissionsGuard } from '../permissions/permissions.guard';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { DeviceAdoptionService } from './adoption/device-adoption.service';
import { DeviceCaptureService } from './capture/device-capture.service';
import { DeviceConnectionService } from './connection/device-connection.service';
import { DeviceCopyService } from './copy/device-copy.service';
import { DeviceConnections } from './connection/device-connections';
import { DevicesService } from './devices.service';
import { DeviceDiagnosticsService } from './diagnostics/device-diagnostics.service';
import { DeviceClocks } from './runtime/device-clocks';
import { DeviceControlService } from './settings/device-control.service';
import { DeviceNetworkService } from './settings/device-network.service';
import { DeviceSettingsService } from './settings/device-settings.service';
import { DeepReconcileService } from './sync/deep-reconcile.service';
import { DeviceSyncService } from './sync/device-sync.service';

@Controller('devices')
export class DevicesController {
  constructor(
    private readonly devices: DevicesService,
    private readonly connection: DeviceConnectionService,
    private readonly connections: DeviceConnections,
    private readonly clocks: DeviceClocks,
    private readonly adoption: DeviceAdoptionService,
    private readonly deepReconciliation: DeepReconcileService,
    private readonly sync: DeviceSyncService,
    private readonly control: DeviceControlService,
    private readonly settings: DeviceSettingsService,
    private readonly network: DeviceNetworkService,
    private readonly diagnosticsService: DeviceDiagnosticsService,
    private readonly capture: DeviceCaptureService,
    private readonly copier: DeviceCopyService,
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

  /**
   * Terminals that can capture a face or a card now (step 124) — the picker
   * of the employee card and of the search by card. `personas.view`: the
   * card capture is open to viewers (see `captureCard`); the face capture
   * itself stays under `personas.update`. Declared before `:id`.
   */
  @Get('capture/sources')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('personas.view')
  captureSources(): Promise<DeviceCaptureSource[]> {
    return this.capture.sources();
  }

  /** Cards refused as unknown lately (0x5/0x09) — the fallback of the card capture (step 124). */
  @Get('capture/unknown-cards')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('personas.update')
  unknownCards(): Promise<UnknownCard[]> {
    return this.capture.unknownCards();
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

  /**
   * Diagnostics (step 125): response time, the latest exchange errors, the
   * event stream. From the server's memory, like the status — `devices.view`.
   */
  @Get(':id/diagnostics')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('devices.view')
  diagnostics(@Param('id', new ZodValidationPipe(entityIdSchema)) id: string): Promise<DeviceDiagnostics> {
    return this.diagnosticsService.diagnostics(id);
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

  /** A new device set up like this one: own name, address and password, the rest copied. */
  @Post(':id/copy')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('devices.manage')
  copy(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(copyDeviceSchema)) dto: CopyDeviceDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<DeviceItem> {
    return this.copier.copy(id, dto, request.user);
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
   * Passage photos on / off, or `null` — not managed (step 102). The terminal
   * follows on the next tick.
   */
  @Put(':id/passage-photos')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('devices.manage')
  setPassagePhotos(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(setPassagePhotosSchema)) dto: SetPassagePhotosDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<DeviceItem> {
    return this.devices.setPassagePhotos(id, dto, request.user);
  }

  /**
   * Door and terminal parameters (step 121): what the terminal offers for
   * them (capabilities of its last connect) and how the last bringing of the
   * terminal went. Nothing is sent to the terminal.
   */
  @Get(':id/settings')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('devices.view')
  getSettings(@Param('id', new ZodValidationPipe(entityIdSchema)) id: string): Promise<DeviceSettingsView> {
    return this.settings.get(id);
  }

  /**
   * The parameters as the terminal has them now — the device page shows these.
   * A POST: it talks to the terminal (as the network's inspect, step 123);
   * `devices.view`: it only reads, and the page is open to that right.
   */
  @Post(':id/settings/read')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('devices.view')
  @HttpCode(HttpStatus.OK)
  readSettings(@Param('id', new ZodValidationPipe(entityIdSchema)) id: string): Promise<DeviceSettingsReading> {
    return this.settings.read(id);
  }

  /**
   * Whole settings, written to the terminal at once and then to the database;
   * `null` only where the terminal does not have the setting.
   */
  @Put(':id/settings')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('devices.manage')
  saveSettings(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(saveDeviceSettingsSchema)) dto: SaveDeviceSettingsDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<DeviceSettingsView> {
    return this.settings.save(id, dto, request.user);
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

  /**
   * What is on the terminal before adoption (step 116). `devices.manage`, a
   * POST: it talks to the terminal, and its answer is what the operator then
   * confirms deleting.
   */
  @Post(':id/adoption/inspect')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('devices.manage')
  @HttpCode(HttpStatus.OK)
  inspectForAdoption(@Param('id', new ZodValidationPipe(entityIdSchema)) id: string): Promise<DeviceAdoptionInspection> {
    return this.adoption.inspect(id);
  }

  /** Adopt: wipe the terminal as inspected and hand it to the sync (step 116). */
  @Post(':id/adoption')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('devices.manage')
  @HttpCode(HttpStatus.OK)
  adopt(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(adoptDeviceSchema)) dto: AdoptDeviceDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<DeviceItem> {
    return this.adoption.adopt(id, dto, request.user);
  }

  /**
   * Deep reconcile now (step 117): the terminal's people listed and compared
   * with what the system wrote, strangers deleted. `devices.manage`: it
   * deletes people from the terminal. 202 — queued, it runs in the device's
   * sync slot.
   */
  @Post(':id/deep-reconcile')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('devices.manage')
  @HttpCode(HttpStatus.ACCEPTED)
  deepReconcile(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.deepReconciliation.request(id, request.user);
  }

  /**
   * The sync of the device (step 118): the round in flight, the queue by
   * phases, the refusals with their employees. What the system recorded —
   * nothing is sent to the terminal, `devices.view` is enough. Employees'
   * names in the refusals are the device's operators' to see: they are the
   * people the device admits.
   */
  @Get(':id/sync')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('devices.view')
  syncOverview(@Param('id', new ZodValidationPipe(entityIdSchema)) id: string): Promise<DeviceSyncOverview> {
    return this.sync.overview(id);
  }

  /**
   * «Синхронизировать» (step 118): a full round now, paused kinds of work
   * included. 202 — queued in the device's sync slot.
   */
  @Post(':id/sync')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('devices.manage')
  @HttpCode(HttpStatus.ACCEPTED)
  syncNow(@Param('id', new ZodValidationPipe(entityIdSchema)) id: string): Promise<void> {
    return this.deepReconciliation.requestSync(id);
  }

  /**
   * «Перезалить всё» (step 118): everything written is marked for rewriting,
   * the rounds work through it. 202 — the upload takes as long as the first
   * one (plan: 30–40 min for 5000 people without photos).
   */
  @Post(':id/full-resync')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('devices.manage')
  @HttpCode(HttpStatus.ACCEPTED)
  fullResync(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.sync.fullResync(id, request.user);
  }

  /**
   * Open / hold open / hold closed / back to normal (step 120). Its own
   * permission: opening a door is more dangerous than renaming a device
   * (plan, «Права»). 204 — the terminal accepted the command.
   */
  @Post(':id/door')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('devices.control')
  @HttpCode(HttpStatus.NO_CONTENT)
  controlDoor(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(doorCommandSchema)) dto: DoorCommandDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.control.door(id, dto.command, request.user);
  }

  /**
   * The face in front of the terminal's camera (step 124): the JPEG itself,
   * for a preview — the browser saves it with `PUT /personas/:id/photo`, the
   * server keeps nothing. `no-store`: a face, and a new one each time.
   */
  @Post(':id/capture/face')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('personas.update')
  @HttpCode(HttpStatus.OK)
  async captureFace(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const jpeg = await this.capture.face(id);
    response.setHeader('Content-Type', 'image/jpeg');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(jpeg, { type: 'image/jpeg' });
  }

  /**
   * The number of the card presented to the terminal (step 124) — for the
   * «Выдать карту» form and the search by card above the employee list.
   * `personas.view`: reading a card changes nothing, and the guard who only
   * views employees must be able to find the owner of a card in hand.
   */
  @Post(':id/capture/card')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('personas.view')
  @HttpCode(HttpStatus.OK)
  async captureCard(@Param('id', new ZodValidationPipe(entityIdSchema)) id: string): Promise<CapturedCard> {
    return { cardNo: await this.capture.card(id) };
  }

  /** Reboot the terminal (step 120). 204 — it accepted and is going down. */
  @Post(':id/reboot')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('devices.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  reboot(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.control.reboot(id, request.user);
  }

  /**
   * The terminal's network as it reports it (step 123) — the IP change dialog
   * warns of DHCP. `devices.manage`, a POST: it talks to the terminal, as the
   * adoption's inspect (step 116).
   */
  @Post(':id/network/inspect')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('devices.manage')
  @HttpCode(HttpStatus.OK)
  inspectNetwork(@Param('id', new ZodValidationPipe(entityIdSchema)) id: string): Promise<DeviceNetworkView> {
    return this.network.read(id);
  }

  /**
   * Change the terminal's IP address (step 123). 202: the terminal took the
   * new address, the check that it answers there goes on in the background —
   * its course and outcome in the device status (`network`).
   */
  @Post(':id/network')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('devices.manage')
  @HttpCode(HttpStatus.ACCEPTED)
  changeNetwork(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(changeDeviceNetworkSchema)) dto: ChangeDeviceNetworkDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<DeviceNetworkChangeStatus> {
    return this.network.change(id, dto, request.user);
  }

  /**
   * `?notCleared=true` — delete although the terminal keeps people the system wrote (step 116).
   * `?detachAccessGroups=true` — take the device out of its access groups as part of the delete.
   */
  @Delete(':id')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('devices.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Query(new ZodValidationPipe(removeDeviceQuerySchema)) query: RemoveDeviceQuery,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.devices.remove(id, request.user, {
      notCleared: query.notCleared === 'true',
      detachAccessGroups: query.detachAccessGroups === 'true',
    });
  }
}
