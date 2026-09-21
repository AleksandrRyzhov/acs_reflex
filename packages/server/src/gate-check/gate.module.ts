import { Module } from '@nestjs/common';
import { GateController } from './gate.controller';
import { GateRepository, GateService } from './gate.service';

@Module({
  controllers: [GateController],
  providers: [GateService, GateRepository],
})
export class GateModule {}
