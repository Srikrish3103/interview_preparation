import { IsoDate, z } from '../../shared/zod.js';

const DateRange = z
  .object({ from: IsoDate, to: IsoDate })
  .refine((q) => q.from <= q.to, { message: '`from` must be <= `to`', path: ['from'] });

export const SummaryQuery = z
  .object({ from: IsoDate, to: IsoDate, groupBy: z.enum(['namespace', 'cluster', 'day']).default('namespace') })
  .refine((q) => q.from <= q.to, { message: '`from` must be <= `to`', path: ['from'] });

export const TopQuery = z
  .object({ from: IsoDate, to: IsoDate, limit: z.coerce.number().int().min(1).max(50).default(5) })
  .refine((q) => q.from <= q.to, { message: '`from` must be <= `to`', path: ['from'] });

export const SummaryRow = z.object({
  key: z.string(),
  label: z.string(),
  costUsd: z.number(),
  cpuCoreHours: z.number(),
  memoryGbHours: z.number(),
});

export const SummaryResponse = z
  .object({
    from: z.string(),
    to: z.string(),
    groupBy: z.enum(['namespace', 'cluster', 'day']),
    totalCostUsd: z.number(),
    rows: z.array(SummaryRow),
    cached: z.boolean(),
  })
  .openapi('CostSummary');

export const TopNamespace = z.object({
  rank: z.number().int(),
  namespace: z.string(),
  costUsd: z.number(),
  pctOfTotal: z.number(),
});

export { DateRange };
export type SummaryRowDto = z.infer<typeof SummaryRow>;
export type GroupBy = z.infer<typeof SummaryQuery>['groupBy'];
