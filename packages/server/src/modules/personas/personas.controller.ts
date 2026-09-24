import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import {
  entityIdSchema,
  personaListQuerySchema,
  savePersonaSchema,
  type PersonaDepartmentCounts,
  type PersonaDetail,
  type PersonaListPage,
  type PersonaListQueryDto,
  type PersonaReference,
  type SavePersonaDto,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { CsrfGuard } from '../auth/csrf.guard';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { SessionGuard } from '../auth/session.guard';
import { PermissionsGuard } from '../permissions/permissions.guard';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { PersonasService } from './personas.service';

@Controller('personas')
export class PersonasController {
  constructor(private readonly personas: PersonasService) {}

  @Get()
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('personas.view')
  list(@Query(new ZodValidationPipe(personaListQuerySchema)) query: PersonaListQueryDto): Promise<PersonaListPage> {
    return this.personas.list(query);
  }

  // Статические маршруты объявлены раньше `:id` (см. шаг 54): `:id` с
  // проверкой UUID иначе ответил бы на них ошибкой 400.
  @Get('reference')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('personas.view')
  reference(): Promise<PersonaReference> {
    return this.personas.reference();
  }

  @Get('department-counts')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('personas.view')
  departmentCounts(): Promise<PersonaDepartmentCounts> {
    return this.personas.departmentCounts();
  }

  @Get(':id')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('personas.view')
  get(@Param('id', new ZodValidationPipe(entityIdSchema)) id: string): Promise<PersonaDetail> {
    return this.personas.get(id);
  }

  @Post()
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('personas.create')
  create(
    @Body(new ZodValidationPipe(savePersonaSchema)) dto: SavePersonaDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<PersonaDetail> {
    return this.personas.create(dto, request.user);
  }

  @Put(':id')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('personas.update')
  update(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(savePersonaSchema)) dto: SavePersonaDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<PersonaDetail> {
    return this.personas.update(id, dto, request.user);
  }

  @Delete(':id')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('personas.delete')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.personas.remove(id, request.user);
  }
}
