/** Component tests with React Testing Library: test behaviour the user sees, not implementation. */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { ApiError, createApi, type Api } from './api/client';
import { AuthProvider } from './auth/AuthContext';
import { CostBars } from './components/CostBars';

function fakeApi(overrides: Partial<Api> = {}): Api {
  return {
    login: vi.fn(async () => ({ accessToken: 't', tenantId: 'x', userId: 'u', role: 'admin' as const })),
    signup: vi.fn(),
    listClusters: vi.fn(async () => [{ id: 'c1', name: 'prod-eks', provider: 'aws' as const, region: 'ap-south-1', createdAt: '' }]),
    createCluster: vi.fn(),
    summary: vi.fn(async () => ({
      from: '', to: '', groupBy: 'namespace' as const, totalCostUsd: 9.6, cached: true,
      rows: [{ key: 'payments', label: 'payments', costUsd: 9, cpuCoreHours: 150, memoryGbHours: 600 }, { key: 'search', label: 'search', costUsd: 0.6, cpuCoreHours: 10, memoryGbHours: 40 }],
    })),
    topNamespaces: vi.fn(async () => [{ rank: 1, namespace: 'payments', costUsd: 9, pctOfTotal: 93.75 }]),
    ingest: vi.fn(),
    ...overrides,
  } as Api;
}

describe('App', () => {
  it('logs in and shows the dashboard with totals and clusters', async () => {
    sessionStorage.clear();
    const api = fakeApi();
    render(<AuthProvider api={api}><App /></AuthProvider>);
    await userEvent.type(screen.getByLabelText('Password'), 'password123');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText(/Total \$9\.60/)).toBeInTheDocument();
    expect(screen.getByText('cached')).toBeInTheDocument();
    expect(await screen.findByText('prod-eks')).toBeInTheDocument();
    expect(api.login).toHaveBeenCalledWith('admin@demo.dev', 'password123');
  });

  it('shows the API error message on failed login', async () => {
    sessionStorage.clear();
    const api = fakeApi({ login: vi.fn(async () => { throw new ApiError(401, 'UNAUTHORIZED', 'Invalid email or password'); }) });
    render(<AuthProvider api={api}><App /></AuthProvider>);
    await userEvent.type(screen.getByLabelText('Password'), 'bad');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
  });
});

describe('CostBars', () => {
  it('scales bars relative to the largest value', () => {
    const { container } = render(<CostBars rows={[{ key: 'a', label: 'a', costUsd: 10, cpuCoreHours: 0, memoryGbHours: 0 }, { key: 'b', label: 'b', costUsd: 5, cpuCoreHours: 0, memoryGbHours: 0 }]} />);
    const fills = container.querySelectorAll<HTMLElement>('.bar-fill');
    expect([fills[0]!.style.width, fills[1]!.style.width]).toEqual(['100%', '50%']);
    expect(within(container).getByText('$5.00')).toBeInTheDocument();
  });
});

describe('api client', () => {
  it('sends bearer token + query string and maps error bodies to ApiError', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Rate limit exceeded' } }), { status: 429 }));
    const api = createApi(() => 'tok', 'http://x', fetchFn);
    await api.topNamespaces('2026-11-01', '2026-11-30', 3);
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe('http://x/v1/costs/top-namespaces?from=2026-11-01&to=2026-11-30&limit=3');
    expect(init.headers.Authorization).toBe('Bearer tok');
    await expect(api.listClusters()).rejects.toMatchObject({ status: 429, code: 'RATE_LIMITED' });
  });
});
