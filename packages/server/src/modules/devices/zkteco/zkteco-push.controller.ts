import { Controller, Get, Header, HttpCode, Post, Query, Req } from '@nestjs/common';
import { Public } from '../../access/access.decorators';
import { ZktecoEvents } from './zkteco-events';
import { ZktecoPushHub } from './zkteco-push-hub';
import { parsePushRecords } from './push-protocol';

/**
 * Входящий HTTP от терминалов ZKTeco Push (ADR-0053).
 * Без сессии UI: право — знание SN устройства, заведённого в системе.
 */
@Controller('iclock')
export class ZktecoPushController {
  constructor(
    private readonly hub: ZktecoPushHub,
    private readonly events: ZktecoEvents,
  ) {}

  @Public()
  @Get('cdata')
  @HttpCode(200)
  @Header('Content-Type', 'text/plain; charset=UTF-8')
  async cdataGet(@Query() query: Record<string, string | undefined>): Promise<string> {
    const sn = query.SN ?? query.sn ?? '';
    return this.hub.handleCdataGet(sn, query);
  }

  @Public()
  @Post('cdata')
  @HttpCode(200)
  @Header('Content-Type', 'text/plain; charset=UTF-8')
  async cdataPost(
    @Query() query: Record<string, string | undefined>,
    @Req() req: { body?: unknown },
  ): Promise<string> {
    const sn = query.SN ?? query.sn ?? '';
    const table = (query.table ?? '').toLowerCase();
    const body = bodyText(req);
    if (table === 'rtlog') {
      await this.events.ingestRtlog(sn, body);
      return 'OK';
    }
    if (table === 'rtstate' || table === 'options') {
      await this.hub.handlePing(sn);
      return 'OK';
    }
    await this.hub.handlePing(sn);
    if (table === 'tabledata') {
      const name = (query.tablename ?? '').toLowerCase();
      const count = parsePushRecords(body).length || Number(query.count ?? 0) || 1;
      return `${name}=${count}`;
    }
    return 'OK';
  }

  @Public()
  @Get('getrequest')
  @HttpCode(200)
  @Header('Content-Type', 'text/plain; charset=UTF-8')
  async getrequest(@Query() query: Record<string, string | undefined>): Promise<string> {
    return this.hub.handleGetRequest(query.SN ?? query.sn ?? '');
  }

  @Public()
  @Get('ping')
  @HttpCode(200)
  @Header('Content-Type', 'text/plain; charset=UTF-8')
  async ping(@Query() query: Record<string, string | undefined>): Promise<string> {
    return this.hub.handlePing(query.SN ?? query.sn ?? '');
  }

  @Public()
  @Post('devicecmd')
  @HttpCode(200)
  @Header('Content-Type', 'text/plain; charset=UTF-8')
  async deviceCmd(
    @Query() query: Record<string, string | undefined>,
    @Req() req: { body?: unknown },
  ): Promise<string> {
    return this.hub.handleDeviceCmd(query.SN ?? query.sn ?? '', bodyText(req));
  }

  @Public()
  @Post('registry')
  @HttpCode(200)
  @Header('Content-Type', 'text/plain; charset=UTF-8')
  async registry(@Query() query: Record<string, string | undefined>): Promise<string> {
    return this.hub.handleRegistry(query.SN ?? query.sn ?? '');
  }

  @Public()
  @Get('push')
  @HttpCode(200)
  @Header('Content-Type', 'text/plain; charset=UTF-8')
  async pushGet(@Query() query: Record<string, string | undefined>): Promise<string> {
    return this.hub.handlePushConfig(query.SN ?? query.sn ?? '');
  }

  @Public()
  @Post('push')
  @HttpCode(200)
  @Header('Content-Type', 'text/plain; charset=UTF-8')
  async pushPost(@Query() query: Record<string, string | undefined>): Promise<string> {
    return this.hub.handlePushConfig(query.SN ?? query.sn ?? '');
  }
}

function bodyText(req: { body?: unknown }): string {
  if (typeof req.body === 'string') return req.body;
  if (Buffer.isBuffer(req.body)) return req.body.toString('utf8');
  return '';
}
