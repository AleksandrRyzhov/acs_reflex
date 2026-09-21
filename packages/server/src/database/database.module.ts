import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';

/**
 * Доступ к базе данных.
 *
 * Глобальный: PrismaService нужен почти каждому модулю,
 * импортировать DatabaseModule в каждый было бы шумом.
 */
@Global()
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class DatabaseModule {}
