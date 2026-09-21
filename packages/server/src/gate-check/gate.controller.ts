import { Controller, Get, Param, Query } from '@nestjs/common';
import { GateService } from './gate.service';

@Controller('gate')
export class GateController {
  constructor(private readonly gateService: GateService) {}

  @Get('probe')
  probe(): { di: string; contract: string } {
    return { di: this.gateService.probe(), contract: 'ok' };
  }

  /** Проверяет декораторы параметров — маршрут и извлечение аргументов. */
  @Get('echo/:id')
  echo(@Param('id') id: string, @Query('q') q?: string): { id: string; q: string | null } {
    return { id, q: q ?? null };
  }
}
