/** Pure presentational component: a horizontal bar chart drawn with CSS widths (no chart library). */
import type { SummaryRow } from '../api/types';

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export function CostBars({ rows }: { rows: SummaryRow[] }) {
  if (!rows.length) return <p className="muted">No cost data for this range.</p>;
  const max = Math.max(...rows.map((r) => r.costUsd));
  return (
    <ul className="bars">
      {rows.map((r) => (
        <li key={r.key}>
          <span className="bar-label">{r.label}</span>
          <span className="bar-track">
            <span className="bar-fill" style={{ width: `${max ? (r.costUsd / max) * 100 : 0}%` }} />
          </span>
          <span className="bar-value">{usd.format(r.costUsd)}</span>
        </li>
      ))}
    </ul>
  );
}
export { usd };
