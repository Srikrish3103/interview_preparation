import { z } from '../../shared/zod.js';

export const CreateClusterBody = z
  .object({
    name: z.string().trim().min(2).max(63).regex(/^[a-z0-9-]+$/, 'lowercase letters, digits, hyphens').openapi({ example: 'prod-eks' }),
    provider: z.enum(['aws', 'gcp', 'azure', 'onprem']),
    region: z.string().trim().min(2).max(40).openapi({ example: 'ap-south-1' }),
  })
  .openapi('CreateClusterBody');

export const Cluster = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    provider: z.enum(['aws', 'gcp', 'azure', 'onprem']),
    region: z.string(),
    createdAt: z.string(),
  })
  .openapi('Cluster');

export const ClusterIdParams = z.object({ id: z.string().uuid() });
export type ClusterDto = z.infer<typeof Cluster>;
