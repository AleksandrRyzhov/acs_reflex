import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Query, Req } from '@nestjs/common';
import {
  listTerritoriesQuerySchema,
  saveTerritorySchema,
  territoryIdParamSchema,
  type ListTerritoriesQuery,
  type SaveTerritoryDto,
  type TerritoryIdParam,
  type TerritoryItem,
  type TerritoryLayout,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { TerritoriesService } from './territories.service';

// Номер зоны — Int (ADR-0025, п. 2): параметр пути разбирается своей схемой,
// а не entityIdSchema (UUID).
@Controller('territories')
export class TerritoriesController {
  constructor(private readonly territories: TerritoriesService) {}

  @Get()
  @RequirePermissions('territories.view')
  list(@Query(new ZodValidationPipe(listTerritoriesQuerySchema)) query: ListTerritoriesQuery): Promise<TerritoryItem[]> {
    return this.territories.list(query);
  }

  /** Экран «Территории» одним запросом (шаг 132): зоны и все двери. */
  // Раньше `:id`: иначе `layout` ушёл бы в разбор номера и получил 400 (как `reference` у групп доступа, шаг 54).
  @Get('layout')
  @RequirePermissions('territories.view')
  layout(): Promise<TerritoryLayout> {
    return this.territories.layout();
  }

  @Get(':id')
  @RequirePermissions('territories.view')
  get(@Param(new ZodValidationPipe(territoryIdParamSchema)) { id }: TerritoryIdParam): Promise<TerritoryItem> {
    return this.territories.get(id);
  }

  @Post()
  @RequirePermissions('territories.manage')
  create(
    @Body(new ZodValidationPipe(saveTerritorySchema)) dto: SaveTerritoryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<TerritoryItem> {
    return this.territories.create(dto, request.user);
  }

  @Put(':id')
  @RequirePermissions('territories.manage')
  update(
    @Param(new ZodValidationPipe(territoryIdParamSchema)) { id }: TerritoryIdParam,
    @Body(new ZodValidationPipe(saveTerritorySchema)) dto: SaveTerritoryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<TerritoryItem> {
    return this.territories.update(id, dto, request.user);
  }

  /** Скрыть, а не удалить (ADR-0025, п. 3). */
  @Delete(':id')
  @RequirePermissions('territories.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param(new ZodValidationPipe(territoryIdParamSchema)) { id }: TerritoryIdParam,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.territories.remove(id, request.user);
  }

  @Post(':id/restore')
  @RequirePermissions('territories.manage')
  @HttpCode(HttpStatus.OK)
  restore(
    @Param(new ZodValidationPipe(territoryIdParamSchema)) { id }: TerritoryIdParam,
    @Req() request: AuthenticatedRequest,
  ): Promise<TerritoryItem> {
    return this.territories.restore(id, request.user);
  }
}
