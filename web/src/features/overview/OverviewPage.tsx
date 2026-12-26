import { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { listProxies } from '../../api/endpoints';
import type { Proxy, ProxyList, State } from '../../api/types';
import { Flag } from '../../components/Flag';
import { StatusBadge } from '../../components/StatusBadge';
import { formatDuration, formatPercent, formatRelative } from '../../lib/format';
import { useVisiblePolling } from '../../lib/useVisiblePolling';
import { QuickTestCard } from './QuickTestCard';

const DAY_MS = 24 * 3600_000;

function errorText(err: unknown): string {
  return err instanceof ApiError ? err.message : '操作失败，请重试。';
}

function placeOf(proxy: Proxy): string {
  const g = proxy.geo;
  if (!g) return '未知';
  return [g.city, g.country].filter((value) => value !== '').join(', ') || '未知';
}

function checkedWithinDay(proxy: Proxy): boolean {
  if (!proxy.status.checked_at) return false;
  return Date.now() - new Date(proxy.status.checked_at).getTime() <= DAY_MS;
}

function urgency(proxy: Proxy): number {
  if (proxy.status.state === 'down') return 0;
  if (proxy.status.state === 'indeterminate') return 1;
  if (proxy.status.state === 'unknown') return 2;
  return 3;
}

export function OverviewPage() {
  const [data, setData] = useState<ProxyList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      setData(await listProxies(signal));
      setLoadError(null);
    } catch (err) {
      if (signal?.aborted) return;
      setLoadError(errorText(err));
    }
  }, []);

  useVisiblePolling(refresh, 5000);

  const proxies = data?.proxies ?? [];
  const counts = useMemo(() => {
    const result: Record<State, number> = { up: 0, down: 0, indeterminate: 0, unknown: 0 };
    for (const proxy of proxies) result[proxy.status.state]++;
    return result;
  }, [proxies]);

  const paused = proxies.filter((proxy) => proxy.monitoring_paused).length;
  const queued = proxies.reduce((total, proxy) => total + proxy.active_jobs.length, 0);
  const checkedToday = proxies.filter(checkedWithinDay).length;
  const measured = proxies.filter((proxy) => proxy.uptime.percent !== null);
  const meanUptime =
    measured.length === 0 ? null : measured.reduce((total, proxy) => total + (proxy.uptime.percent ?? 0), 0) / measured.length;

  const attention = useMemo(
    () =>
      proxies
        .filter((proxy) => !proxy.monitoring_paused && (proxy.status.state === 'down' || proxy.status.state === 'indeterminate'))
        .sort((a, b) => urgency(a) - urgency(b) || a.name.localeCompare(b.name)),
    [proxies],
  );

  const coverage = useMemo(
    () => [...proxies].sort((a, b) => urgency(a) - urgency(b) || a.name.localeCompare(b.name)),
    [proxies],
  );

  return (
    <section aria-labelledby="overview-title">
      <div className="page-head overview__head">
        <div>
          <p className="eyebrow">运维工作台</p>
          <h1 id="overview-title">概览</h1>
          <p className="muted">
            {data
              ? `${proxies.length} 个代理 · 过去24小时已检查 ${checkedToday} 次`
              : '正在加载监控数据…'}
          </p>
        </div>
        <div className="page-actions">
          <Link className="button button--primary" to="/proxies">
            打开代理列表
          </Link>
        </div>
      </div>

      {loadError ? (
        <div role="alert" className="notice notice--error">
          <p>
            {data ? '显示上次加载的数据。' : ''}
            {loadError}
          </p>
          <button type="button" className="button button--small" onClick={() => void refresh()}>
            重试
          </button>
        </div>
      ) : null}

      {data === null ? (
        loadError ? null : (
          <p className="loading" role="status">
            正在加载概览…
          </p>
        )
      ) : (
        <>
          <QuickTestCard />
          <div className="health-band">
            <div className="stat stat--accent">
              <span className="stat__label">监控中</span>
              <span className="stat__value">{proxies.length}</span>
              <span className="stat__note">
                {proxies.length === 0 ? '暂时没有代理' : queued === 0 ? '没有排队检查' : `已有 ${queued} 项检查排队`}
              </span>
            </div>
            <div className="stat stat--up">
              <span className="stat__label">正常</span>
              <span className="stat__value">{counts.up}</span>
              <span className="stat__note">最近检查通过</span>
            </div>
            <div className="stat stat--down">
              <span className="stat__label">异常</span>
              <span className="stat__value">{counts.down}</span>
              <span className="stat__note">{counts.down === 0 ? '没有确认的故障' : '需要检查'}</span>
            </div>
            <div className="stat stat--warn">
              <span className="stat__label">未验证</span>
              <span className="stat__value">{counts.indeterminate + counts.unknown}</span>
              <span className="stat__note">
                {counts.indeterminate} 项结果待确认 · {counts.unknown} 项从未检查
              </span>
            </div>
            <div className="stat">
              <span className="stat__label">已暂停</span>
              <span className="stat__value">{paused}</span>
              <span className="stat__note">仅手动检查</span>
            </div>
          </div>

          <div className="overview-grid">
            <section className="panel" aria-labelledby="coverage-title">
              <div className="panel__head">
                <h2 id="coverage-title">监控覆盖率</h2>
                <span className="panel__meta">
                  {meanUptime === null ? '暂无可用性数据' : `平均 ${formatPercent(meanUptime)} · 已测 ${measured.length} 项`}
                </span>
              </div>
              <div className="panel__body">
                {coverage.length === 0 ? (
                  <p className="all-clear">暂时没有可监控的代理。</p>
                ) : (
                  coverage.map((proxy) => (
                    <div key={proxy.id} className="coverage-row">
                      <div className="coverage-row__identity">
                        <Link className="coverage-row__name" to={`/proxies/${proxy.id}`}>
                          {proxy.name}
                        </Link>
                        <span className="coverage-row__meta">
                          {proxy.monitoring_paused ? '监控已暂停' : proxy.status.checked_at ? formatRelative(proxy.status.checked_at) : '从未检查'}
                        </span>
                      </div>
                      <div
                        className="uptime-bar"
                        role="img"
                        aria-label={
                          proxy.uptime.percent === null
                            ? `${proxy.name}：暂无可用性数据`
                            : `${proxy.name}：${formatPercent(proxy.uptime.percent)}，共 ${proxy.uptime.samples} 次检查`
                        }
                      >
                        <div
                          className={`uptime-bar__fill${
                            proxy.uptime.percent === null
                              ? ' uptime-bar__fill--none'
                              : proxy.uptime.percent < 50
                                ? ' uptime-bar__fill--down'
                                : proxy.uptime.percent < 90
                                  ? ' uptime-bar__fill--warn'
                                  : ''
                          }`}
                          style={{ width: proxy.uptime.percent === null ? '100%' : `${Math.max(2, Math.min(100, proxy.uptime.percent))}%` }}
                        />
                      </div>
                      <span className="coverage-row__value">
                        {proxy.uptime.percent === null ? '暂无数据' : formatPercent(proxy.uptime.percent)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </section>

            <section className="panel" aria-labelledby="attention-title">
              <div className="panel__head">
                <h2 id="attention-title">需要关注</h2>
                <span className="panel__meta">
                  {attention.length === 0 ? '一切正常' : `${attention.length} 个代理`}
                </span>
              </div>
              {attention.length === 0 ? (
                <div className="all-clear">
                  <span className="all-clear__mark" aria-hidden="true">
                    ✓
                  </span>
                  <span>没有确认的故障或无法判定的检查。</span>
                </div>
              ) : (
                <ul className="problem-list">
                  {attention.map((proxy) => (
                    <li key={proxy.id} className="problem">
                      <div className="problem__body">
                        <div className="problem__title">
                          <Link to={`/proxies/${proxy.id}`}>{proxy.name}</Link>{' '}
                          <StatusBadge state={proxy.status.state} />
                        </div>
                        <div className="problem__message">
                          {proxy.status.failure?.message ?? '检查未完成，请检查代理。'}
                        </div>
                      </div>
                      <span className="problem__time">
                        {proxy.status.checked_at ? formatRelative(proxy.status.checked_at) : '从未'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <section className="panel" aria-labelledby="fleet-title">
            <div className="panel__head">
              <h2 id="fleet-title">代理列表</h2>
              <span className="panel__meta">每个代理的最新数据</span>
            </div>
            {proxies.length === 0 ? (
              <div className="all-clear">
                <span>暂时没有代理，请先添加一个开始收集数据。</span>
              </div>
            ) : (
              <div className="table-scroll" style={{ border: 0, borderRadius: 0, marginBottom: 0, boxShadow: 'none' }}>
                <table className="table overview-table">
                  <caption className="visually-hidden">代理概览</caption>
                  <thead>
                    <tr>
                      <th scope="col">代理</th>
                      <th scope="col">状态</th>
                      <th scope="col">位置</th>
                      <th scope="col">延迟</th>
                      <th scope="col">24小时可用率</th>
                      <th scope="col">最近检查</th>
                    </tr>
                  </thead>
                  <tbody>
                    {coverage.map((proxy) => (
                      <tr key={proxy.id}>
                        <td>
                          <Link to={`/proxies/${proxy.id}`} className="proxy-name">
                            {proxy.name}
                          </Link>
                          <div className="mono muted">
                            {proxy.protocol}://{proxy.host}:{proxy.port}
                          </div>
                        </td>
                        <td>
                          {proxy.monitoring_paused ? (
                            <span className="status status--unknown">已暂停</span>
                          ) : (
                            <StatusBadge state={proxy.status.state} />
                          )}
                        </td>
                        <td>
                          <span className="location">
                            {proxy.geo?.country_code ? <Flag code={proxy.geo.country_code} /> : null}
                            {placeOf(proxy)}
                          </span>
                        </td>
                        <td className="num">{proxy.status.state === 'up' ? formatDuration(proxy.status.duration_ms) : '—'}</td>
                        <td>
                          <div className="table-cell-stack">
                            <div className="mini-bar" aria-hidden="true">
                              <div
                                className={`mini-bar__fill${
                                  proxy.uptime.percent === null || proxy.uptime.percent >= 90
                                    ? ''
                                    : proxy.uptime.percent >= 50
                                      ? ' mini-bar__fill--warn'
                                      : ' mini-bar__fill--down'
                                }`}
                                style={{ width: proxy.uptime.percent === null ? '0%' : `${Math.max(3, Math.min(100, proxy.uptime.percent))}%` }}
                              />
                            </div>
                            <span className="muted">
                              {proxy.uptime.percent === null
                                ? '暂无数据'
                                : `${formatPercent(proxy.uptime.percent)}，共 ${proxy.uptime.samples} 次检查`}
                            </span>
                          </div>
                        </td>
                        <td className="num">{proxy.status.checked_at ? formatRelative(proxy.status.checked_at) : '从未'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </section>
  );
}
