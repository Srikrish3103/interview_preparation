import { IsoDate, z } from '../../shared/zod.js';

export const UsageRecord = z
  .object({
    clusterId: z.string().uuid(),
    namespace: z.string().trim().min(1).max(63).openapi({ example: 'payments' }),
    usageDate: IsoDate,
    cpuCoreHours: z.number().nonnegative().max(1_000_000).openapi({ example: 48.5 }),
    memoryGbHours: z.number().nonnegative().max(10_000_000).openapi({ example: 192 }),
  })
  .openapi('UsageRecord');

export const IngestBody = z
  .object({
    source: z.string().max(100).default('k8s-agent'),
    records: z.array(UsageRecord).min(1).max(500),
  })
  .openapi('IngestBody');

export const IngestResponse = z
  .object({ accepted: z.number().int(), eventIds: z.array(z.string().uuid()) })
  .openapi('IngestResponse');

export type UsageRecordInput = z.infer<typeof UsageRecord>;
