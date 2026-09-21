import 'reflect-metadata';

import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { Controller, Get, type INestApplication, Module, UseGuards } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type ErrorResponse, setupZodLocale } from '@reflex/shared';
import cookieParser from 'cookie-parser';
import { AppModule } from '../../app.module';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../database/prisma.service';
import { AuthModule } from '../auth/auth.module';
import { PasswordService } from '../auth/password.service';
import { SessionGuard } from '../auth/session.guard';
import { LicenseService } from '../license/license.service';
import { signLicense, type LicensePayload } from '../license/license.format';
import { PermissionsGuard } from './permissions.guard';
import { PermissionsModule } from './permissions.module';
import { RequirePermissions } from './require-permissions.decorator';

setupZodLocale();

const DEV_HWID = {
  cpuSerial: '10000000abcd1234',
  mac: 'dc:a6:32:11:22:33',
  sdCid: '035344534c33324780a1b2c3d400e1f2',
};

const vendor = generateKeyPairSync('ed25519');
const vendorPublicBase64 = (
  vendor.publicKey.export({ type: 'spki', format: 'der' }) as Buffer
).toString('base64');

function issueKey(overrides: Partial<LicensePayload> = {}): string {
  return signLicense(
    { v: 1, id: 'LIC-TEST-PERM-0001', hwid: DEV_HWID, issued: new Date().toISOString(), ...overrides },
    vendor.privateKey,
  );
}

/**
 * Тестовый контроллер: в проекте пока нет ни одного постоянного эндпоинта
 * с @RequirePermissions (шаг 28 не трогает существующие /auth и /health,
 * см. «Ограничения» в задании). Два маршрута, закрытых разными правами,
 * живут только в этой спеке и не попадают в AppModule.
 */
@Controller('__test-permissions')
class TestPermissionsController {
  @Get('view')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('personas.view')
  view() {
    return { ok: true };
  }

  @Get('bulk')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('personas.bulk')
  bulk() {
    return { ok: true };
  }
}

@Module({
  imports: [PermissionsModule, AuthModule],
  controllers: [TestPermissionsController],
})
class TestPermissionsModule {}

describe('PermissionsGuard (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let baseUrl: string;
  const passwordService = new PasswordService();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule, TestPermissionsModule],
    })
      .overrideProvider(AppConfigService)
      .useValue(
        new (class {
          readonly licensePublicKey = vendorPublicBase64;
          readonly nodeEnv = 'test';
          readonly isProduction = false;
          readonly isTest = true;
          readonly databaseUrl = process.env.DATABASE_URL ?? '';
          readonly port = 0;
          readonly devHwidFile = process.env.DEV_HWID_FILE ?? '.hwid.dev.json';
          readonly allowedOrigins = ['http://localhost:5173'];
        })(),
      )
      .compile();

    app = moduleRef.createNestApplication({ logger: false });
    app.use(cookieParser());
    app.setGlobalPrefix('api');
    await app.init();
    await app.listen(0);

    baseUrl = `${await app.getUrl()}/api`;
    prisma = moduleRef.get(PrismaService);

    // Активация нужна один раз, по образцу auth.controller.e2e.spec.ts:
    // если параллельный e2e-файл уже занял единственную строку лицензии,
    // достаточно подхватить её состояние и завести администратора напрямую.
    const activationResponse = await fetch(`${baseUrl}/activation`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        licenseKey: issueKey(),
        login: `admin-perm-${Date.now()}`,
        password: 'Passw0rd!',
        passwordConfirm: 'Passw0rd!',
      }),
    });

    if (!activationResponse.ok) {
      const body = (await activationResponse.json()) as ErrorResponse;
      if (body.code !== 'license.alreadyActivated' && activationResponse.status !== 500) {
        throw new Error(`Активация не удалась: ${activationResponse.status} ${JSON.stringify(body)}`);
      }

      await app.get(LicenseService).refresh();
      await prisma.user.create({
        data: {
          login: `admin-perm-${Date.now()}`,
          passwordHash: await passwordService.hash('Passw0rd!'),
          displayName: 'Test Administrator',
          isSuperadmin: true,
          isActive: true,
        },
      });
    }
  });

  afterAll(async () => {
    await cleanup();
    await app?.close();
  });

  afterEach(async () => {
    await prisma.session.deleteMany();
    await prisma.userPermission.deleteMany();
  });

  async function cleanup(): Promise<void> {
    await prisma.session.deleteMany();
    await prisma.userPermission.deleteMany();
    await prisma.loginAttempt.deleteMany();
  }

  function hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  /** Сессия в БД напрямую, минуя /auth/login — см. auth.controller.e2e.spec.ts. */
  async function createSessionFor(userId: string): Promise<string> {
    const token = randomUUID();
    await prisma.session.create({
      data: {
        userId,
        tokenHash: hashToken(token),
        csrfToken: randomUUID(),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
    return token;
  }

  async function createOperator(): Promise<{ id: string }> {
    return prisma.user.create({
      data: {
        login: `operator-perm-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        passwordHash: await passwordService.hash('Passw0rd!'),
        displayName: 'Тестовый оператор',
        isActive: true,
      },
    });
  }

  it('без права — 403 permission.denied', async () => {
    const user = await createOperator();
    const sessionCookie = await createSessionFor(user.id);

    const response = await fetch(`${baseUrl}/__test-permissions/view`, {
      headers: { cookie: `Authorization=${sessionCookie}` },
    });

    expect(response.status).toBe(403);
    const body = (await response.json()) as ErrorResponse;
    expect(body.code).toBe('permission.denied');
  });

  it('с правом — 200', async () => {
    const user = await createOperator();
    await prisma.userPermission.create({
      data: { userId: user.id, permission: 'personas.view' },
    });
    const sessionCookie = await createSessionFor(user.id);

    const response = await fetch(`${baseUrl}/__test-permissions/view`, {
      headers: { cookie: `Authorization=${sessionCookie}` },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it('право, выданное через implies (personas.bulk), пускает на маршрут personas.view', async () => {
    const user = await createOperator();
    await prisma.userPermission.create({
      data: { userId: user.id, permission: 'personas.bulk' },
    });
    const sessionCookie = await createSessionFor(user.id);

    const response = await fetch(`${baseUrl}/__test-permissions/view`, {
      headers: { cookie: `Authorization=${sessionCookie}` },
    });

    expect(response.status).toBe(200);
  });

  it('personas.view не даёт доступ на маршрут, закрытый personas.bulk', async () => {
    const user = await createOperator();
    await prisma.userPermission.create({
      data: { userId: user.id, permission: 'personas.view' },
    });
    const sessionCookie = await createSessionFor(user.id);

    const response = await fetch(`${baseUrl}/__test-permissions/bulk`, {
      headers: { cookie: `Authorization=${sessionCookie}` },
    });

    expect(response.status).toBe(403);
    const body = (await response.json()) as ErrorResponse;
    expect(body.code).toBe('permission.denied');
  });

  it('без сессии — 401 auth.sessionExpired', async () => {
    const response = await fetch(`${baseUrl}/__test-permissions/view`);

    expect(response.status).toBe(401);
    const body = (await response.json()) as ErrorResponse;
    expect(body.code).toBe('auth.sessionExpired');
  });
});
