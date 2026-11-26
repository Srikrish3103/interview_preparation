import { useState, type FormEvent } from 'react';
import { ApiError } from '../api/client';
import type { Cluster } from '../api/types';
import { useAuth } from '../auth/AuthContext';

export function Clusters({ clusters, onChange }: { clusters: Cluster[]; onChange: () => void }) {
  const { api, token } = useAuth();
  const [name, setName] = useState('');
  const [provider, setProvider] = useState<Cluster['provider']>('aws');
  const [region, setRegion] = useState('ap-south-1');
  const [msg, setMsg] = useState<string | null>(null);

  async function add(e: FormEvent) {
    e.preventDefault();
    try {
      await api.createCluster({ name, provider, region });
      setName('');
      onChange();
    } catch (err) {
      setMsg(err instanceof ApiError ? err.message : 'Failed');
    }
  }

  async function sendSample() {
    const today = new Date().toISOString().slice(0, 10);
    const records = clusters.flatMap((c) =>
      ['web', 'api', 'batch'].map((ns, i) => ({ clusterId: c.id, namespace: ns, usageDate: today, cpuCoreHours: 10 * (i + 1), memoryGbHours: 40 * (i + 1) })),
    );
    const r = await api.ingest(records);
    setMsg(`Queued ${r.accepted} usage records; refresh in a moment.`);
    setTimeout(onChange, 800);
  }

  return (
    <section className="card">
      <h2>Clusters</h2>
      <table>
        <thead><tr><th>Name</th><th>Provider</th><th>Region</th></tr></thead>
        <tbody>
          {clusters.map((c) => (
            <tr key={c.id}><td>{c.name}</td><td>{c.provider}</td><td>{c.region}</td></tr>
          ))}
        </tbody>
      </table>
      {token?.role === 'admin' && (
        <form className="inline" onSubmit={add}>
          <input placeholder="cluster-name" value={name} onChange={(e) => setName(e.target.value)} required pattern="[a-z0-9-]{2,63}" />
          <select value={provider} onChange={(e) => setProvider(e.target.value as Cluster['provider'])}>
            {['aws', 'gcp', 'azure', 'onprem'].map((p) => <option key={p}>{p}</option>)}
          </select>
          <input value={region} onChange={(e) => setRegion(e.target.value)} required />
          <button>Add</button>
        </form>
      )}
      {clusters.length > 0 && <button className="secondary" onClick={sendSample}>Send sample usage for today</button>}
      {msg && <p className="muted">{msg}</p>}
    </section>
  );
}
