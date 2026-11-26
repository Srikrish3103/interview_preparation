/** Builds a CSV cost report and stores it via ReportStorage (local disk or S3). */
import type { ReportStorage } from '../../storage/report-storage.js';
import type { CostsRepository } from '../costs/costs.repository.js';

const csvCell = (v: string | number) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));

export class ReportsService {
  constructor(
    private readonly costs: CostsRepository,
    private readonly storage: ReportStorage,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async generateCostReport(tenantId: string, from: string, to: string) {
    const rows = await this.costs.summary(tenantId, from, to, 'namespace');
    const lines = [
      ['namespace', 'cost_usd', 'cpu_core_hours', 'memory_gb_hours'].join(','),
      ...rows.map((r) => [r.label, r.costUsd, r.cpuCoreHours, r.memoryGbHours].map(csvCell).join(',')),
    ];
    const key = `${tenantId}/cost-report_${from}_${to}_${this.now().getTime()}.csv`;
    const location = await this.storage.put(key, lines.join('\n') + '\n', 'text/csv');
    return { location, rows: rows.length };
  }
}
