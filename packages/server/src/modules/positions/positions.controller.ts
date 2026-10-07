import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Req } from '@nestjs/common';
import {
  entityIdSchema,
  savePositionSchema,
  type PositionItem,
  type SavePositionDto,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { PositionsService } from './positions.service';

@Controller('positions')
export class PositionsController {
  constructor(private readonly positions: PositionsService) {}

  @Get()
  @RequirePermissions('positions.view')
  list(): Promise<PositionItem[]> {
    return this.positions.list();
  }

  @Get(':id')
  @RequirePermissions('positions.view')
  get(@Param('id', new ZodValidationPipe(entityIdSchema)) id: string): Promise<PositionItem> {
    return this.positions.get(id);
  }

  @Post()
  @RequirePermissions('positions.manage')
  create(
    @Body(new ZodValidationPipe(savePositionSchema)) dto: SavePositionDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<PositionItem> {
    return this.positions.create(dto, request.user);
  }

  @Put(':id')
  @RequirePermissions('positions.manage')
  update(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(savePositionSchema)) dto: SavePositionDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<PositionItem> {
    return this.positions.update(id, dto, request.user);
  }

  @Delete(':id')
  @RequirePermissions('positions.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.positions.remove(id, request.user);
  }
}
