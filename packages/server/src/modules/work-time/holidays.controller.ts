import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Query, Req } from '@nestjs/common';
import {
  addFixedHolidaysSchema,
  dateOnlySchema,
  holidayYearQuerySchema,
  saveHolidaySchema,
  type AddFixedHolidaysResult,
  type HolidayItem,
  type SaveHolidayDto,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { HolidaysService } from './holidays.service';

/** Производственный календарь (шаг 149). `fixed` объявлен до `:date` — иначе его съел бы параметр. */
@Controller('holidays')
export class HolidaysController {
  constructor(private readonly holidays: HolidaysService) {}

  @Get()
  @RequirePermissions('workTime.view')
  list(@Query(new ZodValidationPipe(holidayYearQuerySchema)) query: { year: number }): Promise<HolidayItem[]> {
    return this.holidays.listYear(query.year);
  }

  @Post('fixed')
  @RequirePermissions('workTime.manage')
  @HttpCode(HttpStatus.OK)
  addFixed(
    @Body(new ZodValidationPipe(addFixedHolidaysSchema)) dto: { year: number },
    @Req() request: AuthenticatedRequest,
  ): Promise<AddFixedHolidaysResult> {
    return this.holidays.addFixed(dto.year, request.user);
  }

  @Put(':date')
  @RequirePermissions('workTime.manage')
  save(
    @Param('date', new ZodValidationPipe(dateOnlySchema)) date: string,
    @Body(new ZodValidationPipe(saveHolidaySchema)) dto: SaveHolidayDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<HolidayItem> {
    return this.holidays.save(date, dto, request.user);
  }

  @Delete(':date')
  @RequirePermissions('workTime.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('date', new ZodValidationPipe(dateOnlySchema)) date: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.holidays.remove(date, request.user);
  }
}
