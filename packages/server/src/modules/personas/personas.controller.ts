import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import {
  cardOwnerQuerySchema,
  deletedPersonaListQuerySchema,
  entityIdSchema,
  personaListQuerySchema,
  restorePersonaSchema,
  savePersonaSchema,
  type CardOwnerQueryDto,
  type DeletedPersonaListQueryDto,
  type DeletedPersonaPage,
  type PersonaDepartmentCounts,
  type PersonaCardOwner,
  type PersonaDetail,
  type PersonaListPage,
  type PersonaListQueryDto,
  type PersonaReference,
  type PersonaRestoreResult,
  type PhotoRejectionNotice,
  type RestorePersonaDto,
  type SavePersonaDto,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { CsrfGuard } from '../auth/csrf.guard';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { SessionGuard } from '../auth/session.guard';
import { PermissionsGuard } from '../permissions/permissions.guard';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { PersonaCardsService } from './cards/persona-cards.service';
import { PersonasService } from './personas.service';

@Controller('personas')
export class PersonasController {
  constructor(
    private readonly personas: PersonasService,
    private readonly cards: PersonaCardsService,
  ) {}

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

  /**
   * Свежие отказы терминалов по фото — для уведомления на любом экране. Под
   * правом просмотра сотрудников, как и сама пометка у фото в карточке.
   */
  @Get('photo-rejections')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('personas.view')
  photoRejections(): Promise<PhotoRejectionNotice[]> {
    return this.personas.photoRejections();
  }

  /**
   * Поиск по карте над списком: чья это карта. Под правом просмотра —
   * то же самое видно в колонке «Карты» списка. 404 `persona.cardNotFound`,
   * если карта никому не выдана. Выше `:id` по той же причине, что и `reference`.
   */
  @Get('by-card')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('personas.view')
  byCard(@Query(new ZodValidationPipe(cardOwnerQuerySchema)) query: CardOwnerQueryDto): Promise<PersonaCardOwner> {
    return this.cards.findOwner(query.number);
  }

  /**
   * Корзина (шаг 78) — под правом просмотра: то же самое видно в журнале событий.
   * Выше `:id` по той же причине, что и `reference`.
   */
  @Get('deleted')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('personas.view')
  listDeleted(
    @Query(new ZodValidationPipe(deletedPersonaListQuerySchema)) query: DeletedPersonaListQueryDto,
  ): Promise<DeletedPersonaPage> {
    return this.personas.listDeleted(query);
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

  /** Под правом удаления: кто вправе убрать сотрудника, тот вправе и вернуть (шаг 78). */
  @Post(':id/restore')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('personas.delete')
  @HttpCode(HttpStatus.OK)
  restore(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(restorePersonaSchema)) dto: RestorePersonaDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<PersonaRestoreResult> {
    return this.personas.restore(id, dto, request.user);
  }
}
