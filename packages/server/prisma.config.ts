import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, env } from 'prisma/config';

// В монорепозитории .env один и лежит в корне, а не рядом с этим конфигом,
// поэтому Prisma сама его не находит — загружаем явно.
//
// fileURLToPath, а не URL.pathname: на Windows pathname даёт "/D:/..."
// с ведущим слэшем, и файл не открывается.
//
// Файла может не быть: чистая копия (сборка выпуска, CI) — `prisma generate`
// база не нужна, а переменные окружения задаёт сама среда (аудит 2026-10:
// раньше без .env не работал даже generate).
const rootEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

export default defineConfig({
  schema: 'prisma/schema.prisma',
  // Без DATABASE_URL — только generate (сборка выпуска, CI): ему база не нужна,
  // а env() бросил бы ошибку при чтении конфига. Команды с базой без адреса
  // откажут сами, со своим сообщением.
  ...(process.env.DATABASE_URL ? { datasource: { url: env('DATABASE_URL') } } : {}),
});
