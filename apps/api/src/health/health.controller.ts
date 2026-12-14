import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import type { HealthStatus } from '@hg/models';
import { isStagingRuntime } from '../config/app-env.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * `release` (the build's `APP_VERSION`, a git sha) is added on staging only: the CI `staging-verify` job polls it to
   * see that a merge reached the home staging. Production and dev never name their version here.
   */
  @Get()
  async check(): Promise<HealthStatus> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      throw new ServiceUnavailableException({ status: 'error', db: 'down' } satisfies HealthStatus);
    }
    const release = isStagingRuntime(process.env) ? process.env['APP_VERSION']?.trim() : undefined;
    return release ? { status: 'ok', db: 'up', release } : { status: 'ok', db: 'up' };
  }
}
