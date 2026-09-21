import { fileURLToPath } from 'node:url';
import { defineConfig, env } from 'prisma/config';

// В монорепозитории .env один и лежит в корне, а не рядом с этим конфигом,
// поэтому Prisma сама его не находит — загружаем явно.
//
// fileURLToPath, а не URL.pathname: на Windows pathname даёт "/D:/..."
// с ведущим слэшем, и файл не открывается.
const rootEnv = fileURLToPath(new URL('../../.env', import.meta.url));
process.loadEnvFile?.(rootEnv);

export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    url: env('DATABASE_URL'),
  },
});
