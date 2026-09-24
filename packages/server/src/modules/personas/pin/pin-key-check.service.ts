import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import { PersonaPinsRepository } from './persona-pins.repository';
import { PIN_CIPHER, type PinCipher } from './pin-cipher';

/**
 * Сверяет PIN_MASTER_KEY с ключом, которым зашифрованы сохранённые пины
 * (ADR-0009). Сценарий: БД восстановили из бэкапа без `.env`, ключ
 * сгенерирован новый. Без проверки HMAC новых пинов перестал бы совпадать
 * со старыми (уникальность ломается молча), а старые пины нечем расшифровать.
 *
 * При несовпадении сервер стартует и работает — из-за пин-кодов не должна
 * вставать вся проходная; отключается только установка пинов.
 *
 * Флаг выставляется только при старте: новые строки пишутся текущим ключом,
 * исправить состояние может лишь перезапуск с верным ключом. Шаг 81 выведет
 * флаг в health-check.
 */
@Injectable()
export class PinKeyCheckService implements OnModuleInit {
  private readonly logger = new Logger(PinKeyCheckService.name);
  private mismatchDetected = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly pins: PersonaPinsRepository,
    @Inject(PIN_CIPHER) private readonly cipher: PinCipher,
  ) {}

  get mismatch(): boolean {
    return this.mismatchDetected;
  }

  async onModuleInit(): Promise<void> {
    await this.check();
  }

  /** Публичный: тест вызывает его после подготовки данных, как EventsPartitionService.maintain(). */
  async check(): Promise<void> {
    const foreign = await this.pins.countWithOtherKey(this.prisma, this.cipher.keyId);
    this.mismatchDetected = foreign > 0;
    if (this.mismatchDetected) {
      this.logger.error(
        `PIN_MASTER_KEY не совпадает с ключом, которым зашифровано ${foreign} пин-кодов: установка пин-кодов отключена. Верните ключ из резервной копии (ADR-0009)`,
      );
    }
  }
}
