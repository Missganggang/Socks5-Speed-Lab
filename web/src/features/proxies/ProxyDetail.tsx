import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { availabilityChart, deleteProxy, enqueueChecks, getProxy, speedChart } from '../../api/endpoints';
import type { AvailabilityPoint, Chart, CheckKind, Proxy, SpeedPoint } from '../../api/types';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Flag } from '../../components/Flag';
import { StatusBadge } from '../../components/StatusBadge';
import { formatDateTime, formatDuration, formatPercent, formatRelative } from '../../lib/format';
import { useVisiblePolling } from '../../lib/useVisiblePolling';
import { AvailabilityHistory, SpeedHistory } from '../history/HistoryTable';
import { LineChart, StateStrip } from '../history/charts';
import { ProxyDialog } from './ProxyDialog';

type Range = '24h' | '7d' | '30d';
type ChartLoadState<T> = { key: string; data: Chart<T> | null; error: boolean; loading: boolean };

const RANGES: Record<Range, { label: string; ms: number; points: number }> = {
  '24h': { label: '最近 24 小时', ms: 24 * 3600_000, points: 96 },
  '7d': { label: '最近 7 天', ms: 7 * 24 * 3600_000, points: 168 },
  '30d': { label: '最近 30 天', ms: 30 * 24 * 3600_000, points: 120 },
};

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function ProxyDetail() {
  const { id: idParam } = useParams();
  const id = Number(idParam);
  const navigate = useNavigate();
  const [proxy, setProxy] = useState<Proxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [range, setRange] = useState<Range>('24h');
  const [avail, setAvail] = useState<ChartLoadState<AvailabilityPoint> | null>(null);
  const [speed, setSpeed] = useState<ChartLoadState<SpeedPoint> | null>(null);
  const [availabilityRetry, setAvailabilityRetry] = useState(0);
  const [speedRetry, setSpeedRetry] = useState(0);
  const [tab, setTab] = useState<'availability' | 'speed'>('availability');
  const [dialog, setDialog] = useState<'edit' | 'delete' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      try {
        setProxy(await getProxy(id, signal));
        setError(null);
      } catch (err) {
        if (signal?.aborted) return;
        if (err instanceof ApiError && err.status === 404) setNotFound(true);
        else setError(err instanceof ApiError ? err.message : '无法加载代理。');
      }
    },
    [id],
  );
  useVisiblePolling(refresh, 5000, id);

  // Moving to another proxy must not show the previous one while loading.
  useEffect(() => {
    setProxy(null);
    setNotFound(false);
    setAvail(null);
    setSpeed(null);
  }, [id]);

  const refreshKey = `${proxy?.status.checked_at ?? ''}|${proxy?.speed?.checked_at ?? ''}`;
  const chartKey = `${id}|${range}`;
  const proxyLoaded = proxy !== null;

  useEffect(() => {
    if (!Number.isInteger(id) || id <= 0 || !proxyLoaded) return;
    const ctl = new AbortController();
    const to = new Date();
    const from = new Date(to.getTime() - RANGES[range].ms);
    const pts = RANGES[range].points;
    setAvail((prev) => ({ key: chartKey, data: prev?.key === chartKey ? prev.data : null, error: false, loading: true }));
    availabilityChart(id, from, to, pts, ctl.signal).then(
      (data) => { if (!ctl.signal.aborted) setAvail({ key: chartKey, data, error: false, loading: false }); },
      () => { if (!ctl.signal.aborted) setAvail((prev) => ({ key: chartKey, data: prev?.key === chartKey ? prev.data : null, error: true, loading: false })); },
    );
    return () => ctl.abort();
  }, [id, range, refreshKey, availabilityRetry, chartKey, proxyLoaded]);

  useEffect(() => {
    if (!Number.isInteger(id) || id <= 0 || !proxyLoaded) return;
    const ctl = new AbortController();
    const to = new Date();
    const from = new Date(to.getTime() - RANGES[range].ms);
    const pts = RANGES[range].points;
    setSpeed((prev) => ({ key: chartKey, data: prev?.key === chartKey ? prev.data : null, error: false, loading: true }));
    speedChart(id, from, to, pts, ctl.signal).then(
      (data) => { if (!ctl.signal.aborted) setSpeed({ key: chartKey, data, error: false, loading: false }); },
      () => { if (!ctl.signal.aborted) setSpeed((prev) => ({ key: chartKey, data: prev?.key === chartKey ? prev.data : null, error: true, loading: false })); },
    );
    return () => ctl.abort();
  }, [id, range, refreshKey, speedRetry, chartKey, proxyLoaded]);

  if (!Number.isInteger(id) || id <= 0 || notFound) {
    return (
      <section>
        <h1>未找到代理</h1>
        <p>该代理不存在，或已被删除。</p>
        <Link to="/proxies">返回代理列表</Link>
      </section>
    );
  }
  if (!proxy) {
    return error ? (
      <p role="alert" className="notice notice--error">
        {error}
      </p>
    ) : (
      <p className="loading" role="status">
        正在加载…
      </p>
    );
  }

  const busy = (kind: CheckKind) => proxy.active_jobs.find((j) => j.kind === kind);
  const run = async (kind: CheckKind) => {
    setNotice(null);
    try {
      await enqueueChecks(kind, { proxyIds: [proxy.id] });
      await refresh();
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : '无法将检查加入队列。');
    }
  };
  const g = proxy.geo;
  const place = g ? [g.city, g.country].filter((s) => s !== '').join(', ') : '';

  return (
    <section aria-labelledby="detail-title">
      <p>
        <Link className="back-link" to="/proxies">
          返回代理列表
        </Link>
      </p>
      <div className="page-head">
        <div>
          <p className="eyebrow">代理</p>
          <h1 id="detail-title">{proxy.name}</h1>
          <p className="mono muted">
            {proxy.protocol}://{proxy.host}:{proxy.port}
          </p>
          <StatusBadge state={proxy.status.state} />{' '}
          <span className="muted" title={formatDateTime(proxy.status.checked_at)}>
            {proxy.status.checked_at ? `${formatRelative(proxy.status.checked_at)} 已检查` : '从未检查'}
          </span>
          {proxy.status.failure ? <p className="failure">{proxy.status.failure.message}</p> : null}
        </div>
        <div className="page-actions">
          <button type="button" className="button" disabled={busy('availability') !== undefined} onClick={() => void run('availability')}>
            {busy('availability') ? (busy('availability')!.status === 'running' ? '检查中' : '已加入检查队列') : '检查可用性'}
          </button>
          <button type="button" className="button" disabled={busy('speed') !== undefined} onClick={() => void run('speed')}>
            {busy('speed') ? (busy('speed')!.status === 'running' ? '测速中' : '测速已排队') : '测试速度'}
          </button>
          <button type="button" className="button" onClick={() => setDialog('edit')}>
            编辑
          </button>
          <button type="button" className="button button--danger" onClick={() => setDialog('delete')}>
            删除
          </button>
        </div>
      </div>

      {notice ? (
        <p role="alert" className="notice notice--error">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="notice notice--error">
          当前显示上次加载的数据。{error}
        </p>
      ) : null}

      <dl className="facts">
        <Fact label="出口 IP">{proxy.status.exit_ip ? <span className="mono">{proxy.status.exit_ip}</span> : '—'}</Fact>
        <Fact label="位置">
          {g ? (
            <span className="location">
              {g.country_code ? <Flag code={g.country_code} /> : null}
              {place || '未知'}
              {g.stale ? <span className="chip chip--warn">数据较旧</span> : null}
            </span>
          ) : (
            <span className="muted">未知</span>
          )}
        </Fact>
        <Fact label="网络">{g && (g.asn !== null || g.organization) ? [g.asn !== null ? `AS${g.asn}` : '', g.organization].filter(Boolean).join(' ') : '—'}</Fact>
        <Fact label="延迟">{proxy.status.state === 'up' ? formatDuration(proxy.status.duration_ms) : '—'}</Fact>
        <Fact label="过去 24 小时在线率">
          {proxy.uptime.percent === null ? '—' : `${formatPercent(proxy.uptime.percent)}，共 ${proxy.uptime.samples} 次检查`}
        </Fact>
        <Fact label="下次可用性检查">{proxy.next_runs.availability ? formatDateTime(proxy.next_runs.availability) : '未安排'}</Fact>
        <Fact label="下次测速">{proxy.next_runs.speed ? formatDateTime(proxy.next_runs.speed) : '未安排'}</Fact>
        <Fact label="身份验证">{proxy.auth_enabled ? `用户 ${proxy.username}${proxy.has_password ? '，已设置密码' : '，未设置密码'}` : '无'}</Fact>
      </dl>

      <div className="range" role="group" aria-label="时间范围">
        {(Object.keys(RANGES) as Range[]).map((r) => (
          <button key={r} type="button" className={`button button--small${r === range ? ' button--selected' : ''}`} aria-pressed={r === range} onClick={() => setRange(r)}>
            {RANGES[r].label}
          </button>
        ))}
      </div>

      <div className="charts">
        <section role="region" aria-label="可用性图表">
          {avail?.key === chartKey && avail.error ? (
            <div className="notice notice--error">
              <p role="alert" aria-label="可用性图表不可用">可用性历史记录暂时不可用。{avail.data ? ' 当前显示上次加载的数据。' : ''}</p>
              <button type="button" className="button button--small" onClick={() => setAvailabilityRetry((n) => n + 1)}>重试可用性图表</button>
            </div>
          ) : null}
          {(!avail || avail.key !== chartKey || avail.loading) && !(avail?.key === chartKey && avail.error) ? <p role="status" aria-label="正在加载可用性图表">正在加载可用性历史记录…</p> : null}
        {avail?.key === chartKey && avail.data ? <StateStrip points={avail.data.points} /> : null}
        {avail?.key === chartKey && avail.data ? (
          <LineChart
            title="成功检查的延迟"
            unit="ms"
            times={avail.data.points.map((p) => p.t)}
            series={[{ name: '延迟', values: avail.data.points.map((p) => (p.avg_duration_ms === null ? null : p.avg_duration_ms)) }]}
          />
        ) : null}
        </section>
        <section role="region" aria-label="速度图表">
        {speed?.key === chartKey && speed.error ? (
          <div className="notice notice--error">
            <p role="alert" aria-label="速度图表不可用">速度历史记录暂时不可用。{speed.data ? ' 当前显示上次加载的数据。' : ''}</p>
            <button type="button" className="button button--small" onClick={() => setSpeedRetry((n) => n + 1)}>重试速度图表</button>
          </div>
        ) : null}
        {(!speed || speed.key !== chartKey || speed.loading) && !(speed?.key === chartKey && speed.error) ? <p role="status" aria-label="正在加载速度图表">正在加载速度历史记录…</p> : null}
        {speed?.key === chartKey && speed.data ? (
          <LineChart
            title="速度"
            unit="Mbps"
            times={speed.data.points.map((p) => p.t)}
            series={[
              { name: '下载', values: speed.data.points.map((p) => p.download_mbps) },
              { name: '上传', values: speed.data.points.map((p) => p.upload_mbps) },
            ]}
          />
        ) : null}
        </section>
      </div>

      <div className="tabs" role="tablist" aria-label="历史记录">
        <button type="button" role="tab" aria-selected={tab === 'availability'} className={tab === 'availability' ? 'tab tab--active' : 'tab'} onClick={() => setTab('availability')}>
          可用性历史
        </button>
        <button type="button" role="tab" aria-selected={tab === 'speed'} className={tab === 'speed' ? 'tab tab--active' : 'tab'} onClick={() => setTab('speed')}>
          速度历史
        </button>
      </div>
      <div role="tabpanel">
        {tab === 'availability' ? <AvailabilityHistory proxyId={proxy.id} refreshKey={refreshKey} /> : <SpeedHistory proxyId={proxy.id} refreshKey={refreshKey} />}
      </div>

      {dialog === 'edit' ? (
        <ProxyDialog
          proxy={proxy}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            void refresh();
          }}
        />
      ) : null}
      {dialog === 'delete' ? (
        <ConfirmDialog
          title="删除代理"
          message={`确定删除“${proxy.name}”吗？其历史记录和排队中的检查都会被移除，且无法撤销。`}
          confirmLabel="删除代理"
          danger
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await deleteProxy(proxy.id);
            navigate('/proxies');
          }}
        />
      ) : null}
    </section>
  );
}
