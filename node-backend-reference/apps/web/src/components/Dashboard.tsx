import { useState } from 'react';
import type { GroupBy } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { useAsync } from '../hooks/useAsync';
import { Clusters } from './Clusters';
import { CostBars, usd } from './CostBars';

const iso = (d: Date) => d.toISOString().slice(0, 10);

export function Dashboard() {
  const { api, setToken, token } = useAuth();
  const [from, setFrom] = useState(iso(new Date(Date.now() - 29 * 86_400_000)));
  const [to, setTo] = useState(iso(new Date()));
  const [groupBy, setGroupBy] = useState<GroupBy>('namespace');

  const summary = useAsync(() => api.summary(from, to, groupBy), [api, from, to, groupBy]);
  const top = useAsync(() => api.topNamespaces(from, to, 5), [api, from, to]);
  const clusters = useAsync(() => api.listClusters(), [api]);
  const refresh = () => { summary.reload(); top.reload(); clusters.reload(); };

  return (
    <main>
      <header>
        <h1>K8s Cost Tracker</h1>
        <span className="muted">{token?.role}</span>
        <button className="link" onClick={() => setToken(null)}>Sign out</button>
      </header>

      <section className="card filters">
        <label>From <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
        <label>Group by
          <select value={groupBy} onChange={(e) => setGroupBy(e.target.value as GroupBy)}>
            <option value="namespace">Namespace</option>
            <option value="cluster">Cluster</option>
            <option value="day">Day</option>
          </select>
        </label>
      </section>

      <div className="grid">
        <section className="card">
          <h2>
            Total {summary.data ? usd.format(summary.data.totalCostUsd) : '—'}
            {summary.data?.cached && <small className="badge">cached</small>}
          </h2>
          {summary.loading && <p className="muted">Loading…</p>}
          {summary.error && <p role="alert" className="error">{summary.error.message}</p>}
          {summary.data && <CostBars rows={summary.data.rows} />}
        </section>

        <section className="card">
          <h2>Top namespaces</h2>
          <ol className="top">
            {top.data?.map((t) => (
              <li key={t.namespace}>
                <strong>{t.namespace}</strong> {usd.format(t.costUsd)} <span className="muted">({t.pctOfTotal}%)</span>
              </li>
            ))}
          </ol>
        </section>
      </div>

      {clusters.data && <Clusters clusters={clusters.data} onChange={refresh} />}
    </main>
  );
}
