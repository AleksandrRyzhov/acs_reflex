import { readFile } from 'node:fs/promises';
import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { readHwidFromSystem } from './hwid.reader';
import {
  HWID_COMPONENTS,
  HWID_UNAVAILABLE,
  type Hwid,
  type HwidComponent,
  type HwidMatch,
} from './hwid.types';

@Injectable()
export class HwidService {
  private readonly logger = new Logger(HwidService.name);
  private cached?: Hwid;

  constructor(private readonly config: AppConfigService) {}

  /**
   * Текущий отпечаток оборудования.
   *
   * Значение кэшируется: железо не меняется во время работы процесса,
   * а чтение файлов на каждый запрос было бы лишней нагрузкой на SD.
   */
  async current(): Promise<Hwid> {
    if (this.cached) return this.cached;

    const hwid = await this.read();
    this.cached = hwid;

    const unavailable = HWID_COMPONENTS.filter((c) => hwid[c] === HWID_UNAVAILABLE);
    if (unavailable.length > 0) {
      // Важно видеть в логе: если недоступны два компонента из трёх,
      // лицензия не сможет подтвердиться даже на «родном» железе.
      this.logger.warn(`Недоступны компоненты отпечатка: ${unavailable.join(', ')}`);
    }

    return hwid;
  }

  /** Сбрасывает кэш. Нужен в тестах. */
  resetCache(): void {
    this.cached = undefined;
  }

  private async read(): Promise<Hwid> {
    // В разработке железо подменяется файлом: на Windows нужных
    // путей нет вовсе. В production подмена запрещена — AppConfigService
    // возвращает undefined независимо от переменной окружения.
    const devFile = this.config.devHwidFile;
    if (devFile) {
      const fromFile = await this.readDevFile(devFile);
      if (fromFile) {
        this.logger.warn(`Отпечаток оборудования взят из файла ${devFile} (режим разработки)`);
        return fromFile;
      }
    }

    return readHwidFromSystem();
  }

  private async readDevFile(path: string): Promise<Hwid | undefined> {
    try {
      const raw = await readFile(path, 'utf8');
      const parsed = JSON.parse(raw) as Partial<Hwid>;

      return {
        cpuSerial: parsed.cpuSerial ?? HWID_UNAVAILABLE,
        mac: parsed.mac ?? HWID_UNAVAILABLE,
        sdCid: parsed.sdCid ?? HWID_UNAVAILABLE,
      };
    } catch {
      return undefined;
    }
  }

  /**
   * Сверяет отпечаток из лицензии с текущим оборудованием.
   *
   * Совпадение считается по компонентам, а не по общему хэшу:
   *  - 3/3 — работаем молча;
   *  - 2/3 — работаем с предупреждением и grace-периодом (заменили
   *    SD-карту или сетевую плату — проходная не должна вставать);
   *  - ≤1/3 — это другое устройство, требуется активация.
   */
  compare(licensed: Hwid, actual: Hwid): HwidMatch {
    const matchedComponents: HwidComponent[] = [];
    const changedComponents: HwidComponent[] = [];

    for (const component of HWID_COMPONENTS) {
      const expected = licensed[component];
      const got = actual[component];

      // Недоступный компонент никогда не совпадает: иначе на железе
      // без SD-карты отпечаток подошёл бы к любой лицензии.
      const matches = expected !== HWID_UNAVAILABLE && got !== HWID_UNAVAILABLE && expected === got;

      if (matches) {
        matchedComponents.push(component);
      } else {
        changedComponents.push(component);
      }
    }

    const matched = matchedComponents.length;

    return {
      matched,
      matchedComponents,
      changedComponents,
      verdict: matched === 3 ? 'exact' : matched === 2 ? 'degraded' : 'mismatch',
    };
  }
}
