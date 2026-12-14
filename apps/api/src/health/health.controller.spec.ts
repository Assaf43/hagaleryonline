import { ServiceUnavailableException } from '@nestjs/common';
import { HealthController } from './health.controller.js';
import type { PrismaService } from '../prisma/prisma.service.js';

const okPrisma = () => ({ $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]) }) as unknown as PrismaService;

describe('HealthController', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('reports ok when the database answers', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    await expect(new HealthController(okPrisma()).check()).resolves.toEqual({ status: 'ok', db: 'up' });
  });

  it('returns 503 when the database is down', async () => {
    const prisma = {
      $queryRaw: vi.fn().mockRejectedValue(new Error('connection refused')),
    } as unknown as PrismaService;
    await expect(new HealthController(prisma).check()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('names the release (APP_VERSION) on staging only, for the CI deploy check', async () => {
    vi.stubEnv('APP_VERSION', 'abc123def4567890');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_ENV', 'staging');
    await expect(new HealthController(okPrisma()).check()).resolves.toEqual({
      status: 'ok',
      db: 'up',
      release: 'abc123def4567890',
    });
    vi.stubEnv('APP_ENV', 'production');
    expect(await new HealthController(okPrisma()).check()).toEqual({ status: 'ok', db: 'up' });
    vi.stubEnv('APP_ENV', '');
    expect(await new HealthController(okPrisma()).check()).toEqual({ status: 'ok', db: 'up' });
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('APP_ENV', 'staging');
    expect(await new HealthController(okPrisma()).check()).toEqual({ status: 'ok', db: 'up' });
  });
});
