import { describe, expect, it, vi } from 'vitest';
import { InMemoryCacheStore } from '../cache/cache-store.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PromotionsService } from './promotions.service.js';

const row = (id: number, o: Record<string, unknown> = {}) => ({
  id,
  value: 20,
  target: 'CATEGORIES',
  targetIds: [1],
  startsAt: null,
  endsAt: null,
  ...o,
});

describe('PromotionsService.saleRules', () => {
  it('loads once on its own client for concurrent callers (the cache shares the in-flight load)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const findMany = vi.fn(async () => {
      await gate;
      return [row(1)];
    });
    const prisma = { promotion: { findMany } } as unknown as PrismaService;
    const service = new PromotionsService(prisma, new InMemoryCacheStore());

    const both = Promise.all([service.saleRules(), service.saleRules()]);
    release();
    const [a, b] = await both;

    expect(findMany).toHaveBeenCalledTimes(1);
    expect(a).toEqual(b);
    expect(a.map((r) => r.id)).toEqual([1]);
    // Takes no database argument: a caller cannot hand its transaction to the shared load.
    expect(service.saleRules.length).toBe(0);
  });

  it('applies the date window per call on the cached rows', async () => {
    const startsAt = new Date('2026-12-20T00:00:00Z');
    const prisma = {
      promotion: { findMany: vi.fn(async () => [row(2, { startsAt })]) },
    } as unknown as PrismaService;
    const service = new PromotionsService(prisma, new InMemoryCacheStore());
    expect(await service.saleRules(new Date('2026-12-19T00:00:00Z'))).toEqual([]);
    expect((await service.saleRules(new Date('2026-12-21T00:00:00Z'))).map((r) => r.id)).toEqual([2]);
  });
});
