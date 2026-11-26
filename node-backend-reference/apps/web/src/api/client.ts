/**
 * Typed fetch wrapper: adds the bearer token, parses JSON, turns non-2xx into ApiError.
 * One place for cross-cutting HTTP concerns (DRY) — components never call fetch directly.
 */
import type { ApiErrorBody, Cluster, GroupBy, Summary, Token, TopNamespace } from './types';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export function createApi(getToken: () => string | null, baseUrl = '', fetchFn: typeof fetch = (...a) => fetch(...a)) {
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const token = getToken();
    const res = await fetchFn(`${baseUrl}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = res.status === 204 ? undefined : await res.json().catch(() => undefined);
    if (!res.ok) {
      const err = (data as ApiErrorBody | undefined)?.error;
      throw new ApiError(res.status, err?.code ?? 'HTTP_ERROR', err?.message ?? res.statusText);
    }
    return data as T;
  }
  const qs = (o: Record<string, string | number>) => new URLSearchParams(Object.entries(o).map(([k, v]) => [k, String(v)])).toString();

  return {
    login: (email: string, password: string) => call<Token>('POST', '/v1/auth/login', { email, password }),
    signup: (tenantName: string, email: string, password: string) => call<Token>('POST', '/v1/auth/signup', { tenantName, email, password }),
    listClusters: () => call<{ items: Cluster[] }>('GET', '/v1/clusters').then((r) => r.items),
    createCluster: (c: Pick<Cluster, 'name' | 'provider' | 'region'>) => call<Cluster>('POST', '/v1/clusters', c),
    summary: (from: string, to: string, groupBy: GroupBy) => call<Summary>('GET', `/v1/costs/summary?${qs({ from, to, groupBy })}`),
    topNamespaces: (from: string, to: string, limit = 5) =>
      call<{ items: TopNamespace[] }>('GET', `/v1/costs/top-namespaces?${qs({ from, to, limit })}`).then((r) => r.items),
    ingest: (records: unknown[]) => call<{ accepted: number }>('POST', '/v1/metrics', { source: 'web-ui', records }),
  };
}
export type Api = ReturnType<typeof createApi>;
