import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';
import { GateModule } from './gate-check/gate.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(GateModule);
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  console.log(`listening on http://localhost:${port}`);
}

void bootstrap();
