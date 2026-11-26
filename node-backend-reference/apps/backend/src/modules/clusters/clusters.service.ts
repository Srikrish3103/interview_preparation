import { ConflictError, NotFoundError } from '../../shared/errors.js';
import type { ClustersRepository } from './clusters.repository.js';

export class ClustersService {
  constructor(private readonly repo: ClustersRepository) {}

  list(tenantId: string) {
    return this.repo.list(tenantId);
  }

  async get(tenantId: string, id: string) {
    const c = await this.repo.findById(tenantId, id);
    if (!c) throw new NotFoundError('Cluster');
    return c;
  }

  async create(tenantId: string, input: { name: string; provider: string; region: string }) {
    try {
      return await this.repo.create(tenantId, input);
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new ConflictError(`Cluster "${input.name}" already exists`);
      throw err;
    }
  }
}
