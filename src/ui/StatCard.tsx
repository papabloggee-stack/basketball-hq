import { formatPct, isSmallSample, type Agg, type Trend } from '../domain/stats';

export function StatCard(props: { label: string; agg: Agg; threshold: number; trend?: Trend; testId?: string }) {
  const { agg, threshold, trend } = props;
  const none = agg.pct === null;
  const small = isSmallSample(agg, threshold);
  return (
    <div className={`stat-card ${none ? 'no-data' : ''} ${small ? 'small' : ''}`} data-testid={props.testId}>
      <div className="stat-label">{props.label}</div>
      <div className="stat-value num">{none ? '—' : formatPct(agg.pct)}</div>
      <div className="stat-sub num">
        {none ? 'No data' : `${agg.makes}/${agg.attempts}`}
        {small && <span className="tag">small sample</span>}
      </div>
      {trend && trend.kind !== 'insufficient' && (
        <div className={`trend ${trend.kind}`}>
          {trend.kind === 'up' ? '▲' : trend.kind === 'down' ? '▼' : '■'} {trend.deltaPts > 0 ? '+' : ''}
          {trend.deltaPts.toFixed(1)} pts
        </div>
      )}
      {trend && trend.kind === 'insufficient' && !none && <div className="trend muted">trend needs 50+ attempts in both periods</div>}
    </div>
  );
}
