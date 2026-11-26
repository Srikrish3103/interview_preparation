import type { Cache } from '../../cache/cache.js';
import type { CostsRepository } from './costs.repository.js';
import type { GroupBy } from './costs.schemas.js';

export class CostsService {
  constructor(
    private readonly repo: CostsRepository,
    private readonly cache: Cache,
  ) {}

  async summary(tenantId: string, from: string, to: string, groupBy: GroupBy) {
    const { value: rows, hit } = await this.cache.getOrLoad(tenantId, `summary:${from}:${to}:${groupBy}`, () =>
      this.repo.summary(tenantId, from, to, groupBy),
    );
    const totalCostUsd = Math.round(rows.reduce((s, r) => s + r.costUsd, 0) * 1e4) / 1e4;
    return { from, to, groupBy, totalCostUsd, rows, cached: hit };
  }

  topNamespaces(tenantId: string, from: string, to: string, limit: number) {
    return this.repo.topNamespaces(tenantId, from, to, limit);
  }
}
