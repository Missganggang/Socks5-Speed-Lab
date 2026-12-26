import { Link } from 'react-router-dom';
import type { ActiveJob, CheckKind, Proxy } from '../../api/types';
import { Flag } from '../../components/Flag';
import { SpeedValue } from '../../components/SpeedValue';
import { StatusBadge } from '../../components/StatusBadge';
import { RowMenu } from './RowMenu';
import type { Sort, SortKey } from './sort';
import { formatDateTime, formatDuration, formatPercent, formatRelative } from '../../lib/format';

interface Props {
  proxies: Proxy[];
  /** False when location lookups are switched off in the settings; the location then reads "Off". */
  geoConfigured: boolean;
  sort: Sort;
  onSort: (key: SortKey) => void;
  selected: Set<number>;
  onToggle: (id: number, on: boolean) => void;
  onToggleAll: (on: boolean) => void;
  onCheck: (kind: CheckKind, id: number) => void;
  onEdit: (proxy: Proxy) => void;
  onDelete: (proxy: Proxy) => void;
  onToggleMonitoring: (proxy: Proxy) => void;
}

function jobFor(p: Proxy, kind: CheckKind): ActiveJob | undefined {
  return p.active_jobs.find((j) => j.kind === kind);
}

function Location({ proxy, geoConfigured }: { proxy: Proxy; geoConfigured: boolean }) {
  const g = proxy.geo;
  if (!g) {
    return <span className="muted">{geoConfigured ? '未知' : '已关闭'}</span>;
  }
  const place = [g.city, g.country].filter((s) => s !== '').join(', ');
  return (
    <span className="location">
      {g.country_code ? <Flag code={g.country_code} /> : null}
      <span>{place || '未知'}</span>
      {g.stale ? (
        <span className="chip chip--warn" title={`最近更新于 ${formatDateTime(g.fetched_at)}，暂时无法刷新。`}>
          数据较旧
        </span>
      ) : null}
    </span>
  );
}

function Network({ proxy }: { proxy: Proxy }) {
  const g = proxy.geo;
  if (!g) return <span className="muted">—</span>;
  const asn = g.asn !== null ? `AS${g.asn}` : '';
  const text = [asn, g.organization].filter((s) => s !== '').join(' ');
  return <span>{text || '未知'}</span>;
}

function CheckButton({ proxy, kind, onCheck }: { proxy: Proxy; kind: CheckKind; onCheck: Props['onCheck'] }) {
  const job = jobFor(proxy, kind);
  const verb = kind === 'availability' ? '检查可用性' : '测试速度';
  const short = kind === 'availability' ? '检查' : '测速';
  return (
    <button
      type="button"
      className="button button--small"
      disabled={job !== undefined}
      aria-label={`${verb}：${proxy.name}`}
      onClick={() => onCheck(kind, proxy.id)}
    >
      {job ? (job.status === 'running' ? '运行中' : '已排队') : short}
    </button>
  );
}

function SortHeader({ label, column, sort, onSort }: { label: string; column: SortKey; sort: Sort; onSort: (key: SortKey) => void }) {
  const active = sort.key === column;
  return (
    <th scope="col" aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button type="button" className="th-sort" onClick={() => onSort(column)}>
        {label}
        <span className="th-sort__mark" aria-hidden="true">
          {active ? (sort.dir === 'asc' ? '▲' : '▼') : ''}
        </span>
      </button>
    </th>
  );
}

export function ProxyTable({ proxies, geoConfigured, sort, onSort, selected, onToggle, onToggleAll, onCheck, onEdit, onDelete, onToggleMonitoring }: Props) {
  if (proxies.length === 0) {
    return (
      <div className="empty">
        <p className="empty__title">还没有代理</p>
        <p>添加代理或导入列表后即可开始检查。</p>
      </div>
    );
  }
  const all = proxies.every((p) => selected.has(p.id));
  return (
    <div className="table-scroll">
      <table className="table proxy-table">
        <caption className="visually-hidden">代理</caption>
        <thead>
          <tr>
            <th scope="col" className="col-select">
              <input type="checkbox" aria-label="选择全部代理" checked={all} onChange={(e) => onToggleAll(e.target.checked)} />
            </th>
            <SortHeader label="代理" column="name" sort={sort} onSort={onSort} />
            <SortHeader label="状态" column="status" sort={sort} onSort={onSort} />
            <SortHeader label="出口 IP" column="exit_ip" sort={sort} onSort={onSort} />
            <SortHeader label="位置" column="location" sort={sort} onSort={onSort} />
            <SortHeader label="网络" column="network" sort={sort} onSort={onSort} />
            <SortHeader label="延迟" column="latency" sort={sort} onSort={onSort} />
            <SortHeader label="速度" column="speed" sort={sort} onSort={onSort} />
            <SortHeader label="在线率（24 小时）" column="uptime" sort={sort} onSort={onSort} />
            <th scope="col" className="col-actions">
              操作
            </th>
          </tr>
        </thead>
        <tbody>
          {proxies.map((p) => (
            <tr key={p.id} className={[selected.has(p.id) ? 'row--selected' : '', p.monitoring_paused ? 'row--paused' : ''].filter(Boolean).join(' ') || undefined}>
              <td className="col-select" data-label="">
                <input type="checkbox" aria-label={`选择 ${p.name}`} checked={selected.has(p.id)} onChange={(e) => onToggle(p.id, e.target.checked)} />
              </td>
              <td data-label="代理" className="cell-proxy">
                <Link to={`/proxies/${p.id}`} className="proxy-name">
                  {p.name}
                </Link>
                <div className="mono muted">
                  {p.protocol}://{p.host}:{p.port}
                </div>
                {p.auth_enabled ? (
                  <div className="muted">
                    用户 {p.username}
                    {p.has_password ? '，已设置密码' : '，未设置密码'}
                    <span className="visually-hidden">。密码状态：{p.has_password ? '已设置' : '未设置'}</span>
                  </div>
                ) : null}
                {p.tags.length > 0 ? (
                  <ul className="tags" aria-label="标签">
                    {p.tags.map((t) => (
                      <li key={t} className="chip">
                        {t}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </td>
              <td data-label="状态">
                {p.monitoring_paused ? <span className="status" title="自动监控已暂停，仍可手动检查。">已暂停</span> : <StatusBadge state={p.status.state} />}
                <div className="muted" title={p.status.checked_at ? formatDateTime(p.status.checked_at) : undefined}>
                  {p.status.checked_at ? formatRelative(p.status.checked_at) : '从未检查'}
                </div>
                {p.status.failure ? <div className="failure">{p.status.failure.message}</div> : null}
              </td>
              <td data-label="出口 IP" aria-label="出口 IP" title="互联网通过此代理访问时看到的公共地址">
                {p.status.exit_ip ? <span className="mono">{p.status.exit_ip}</span> : '—'}
              </td>
              <td data-label="位置">
                <Location proxy={p} geoConfigured={geoConfigured} />
              </td>
              <td data-label="网络" aria-label="网络">
                <Network proxy={p} />
              </td>
              <td data-label="延迟" className="num">
                {p.status.state === 'up' ? formatDuration(p.status.duration_ms) : '—'}
              </td>
              <td data-label="速度">
                <div aria-label="下载速度">
                  <span className="muted">下载 </span>
                  <SpeedValue mbps={p.speed?.download.mbps ?? null} lowConfidence={p.speed?.download.low_confidence ?? false} failure={p.speed?.download.failure ?? null} />
                </div>
                <div aria-label="上传速度">
                  <span className="muted">上传 </span>
                  <SpeedValue mbps={p.speed?.upload.mbps ?? null} lowConfidence={p.speed?.upload.low_confidence ?? false} failure={p.speed?.upload.failure ?? null} />
                </div>
              </td>
              <td data-label="在线率（24 小时）">
                {p.uptime.percent === null ? (
                  <span className="muted">—</span>
                ) : (
                  <div className="table-cell-stack" title="过去 24 小时内已确定检查结果（正常或异常）的占比">
                    <div className="mini-bar" aria-hidden="true">
                      <div
                        className={`mini-bar__fill${
                          p.uptime.percent >= 90 ? '' : p.uptime.percent >= 50 ? ' mini-bar__fill--warn' : ' mini-bar__fill--down'
                        }`}
                        style={{ width: `${Math.max(3, Math.min(100, p.uptime.percent))}%` }}
                      />
                    </div>
                    <span>
                      {formatPercent(p.uptime.percent)}，共 {p.uptime.samples} 次检查
                    </span>
                  </div>
                )}
              </td>
              <td data-label="操作" className="col-actions">
                <div className="actions">
                  <CheckButton proxy={p} kind="availability" onCheck={onCheck} />
                  <CheckButton proxy={p} kind="speed" onCheck={onCheck} />
                   <RowMenu name={p.name} paused={p.monitoring_paused} onToggleMonitoring={() => onToggleMonitoring(p)} onEdit={() => onEdit(p)} onDelete={() => onDelete(p)} />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
