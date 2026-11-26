/** Mirror of the backend response shapes (in a bigger repo, generate these from /openapi.json). */
export type GroupBy = 'namespace' | 'cluster' | 'day';
export interface Token { accessToken: string; tenantId: string; userId: string; role: 'admin' | 'member' }
export interface Cluster { id: string; name: string; provider: 'aws' | 'gcp' | 'azure' | 'onprem'; region: string; createdAt: string }
export interface SummaryRow { key: string; label: string; costUsd: number; cpuCoreHours: number; memoryGbHours: number }
export interface Summary { from: string; to: string; groupBy: GroupBy; totalCostUsd: number; rows: SummaryRow[]; cached: boolean }
export interface TopNamespace { rank: number; namespace: string; costUsd: number; pctOfTotal: number }
export interface ApiErrorBody { error: { code: string; message: string; details?: unknown } }
