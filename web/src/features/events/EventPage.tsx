import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { listEvents, listProxies } from '../../api/endpoints';
import type { AppEvent } from '../../api/types';
import { formatDateTime, formatRelative } from '../../lib/format';
import { useVisiblePolling } from '../../lib/useVisiblePolling';
import { ExportDialog } from './ExportDialog';

const TELEGRAM_REASONS: Record<string, string> = {
  timeout: 'Telegram 响应超时',
  network: '无法连接 Telegram',
  rate_limited: 'Telegram 要求降低发送频率',
  forbidden: '机器人已被屏蔽，或无法在该聊天中发言',
  unauthorized: '机器人令牌无效',
  not_found: '无法识别机器人令牌',
  bad_request: 'Telegram 拒绝了消息或聊天 ID',
  server_error: 'Telegram 服务端错误',
  rejected: 'Telegram 拒绝了消息',
  invalid_response: 'Telegram 返回了意外响应',
  canceled: '发送被中断',
};

export function describeDelivery(d: AppEvent['delivery']): string {
  const reason = d.last_error ? (TELEGRAM_REASONS[d.last_error] ?? '发送失败') : '';
  switch (d.status) {
    case 'delivered':
      return `已发送到 Telegram ${formatRelative(d.delivered_at)}`;
    case 'failed':
      return `${d.attempts} 次尝试后仍未发送${reason ? `：${reason}` : ''}`;
    case 'pending':
      return d.attempts > 0 ? `等待重试，已尝试 ${d.attempts} 次${reason ? `：${reason}` : ''}` : '等待发送';
    default:
      return '未发送通知';
  }
}

type KindFilter = 'all' | 'proxy_down' | 'proxy_recovered';

function uniqueEvents(events: AppEvent[]): AppEvent[] {
  const seen = new Set<number>();
  return events.filter((event) => {
    if (seen.has(event.id)) return false;
    seen.add(event.id);
    return true;
  });
}

export function EventPage() {
  const [kind, setKind] = useState<KindFilter>('all');
  const [proxyId, setProxyId] = useState<number | null>(null);
  const [proxies, setProxies] = useState<Array<{ id: number; name: string }>>([]);
  const [proxyError, setProxyError] = useState<string | null>(null);
  const [proxyReload, setProxyReload] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [head, setHead] = useState<AppEvent[]>([]);
  const [tail, setTail] = useState<AppEvent[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const loadMoreEpoch = useRef(0);
  const loadMoreController = useRef<AbortController | null>(null);
  const headRef = useRef(head);
  const tailRef = useRef(tail);
  headRef.current = head;
  tailRef.current = tail;

  const invalidateLoadMore = () => {
    loadMoreEpoch.current += 1;
    loadMoreController.current?.abort();
    loadMoreController.current = null;
    setMore(false);
  };

  const filters = useMemo(() => ({ kinds: kind === 'all' ? undefined : [kind], proxyId }), [kind, proxyId]);

  useEffect(() => {
    const ctl = new AbortController();
    setProxyError(null);
    listProxies(ctl.signal).then(
      (l) => setProxies(l.proxies.map((p) => ({ id: p.id, name: p.name }))),
      () => {
        if (!ctl.signal.aborted) setProxyError('无法加载代理列表。');
      },
    );
    return () => ctl.abort();
  }, [proxyReload]);

  // Changing a filter starts the list over.
  useEffect(() => {
    invalidateLoadMore();
    setHead([]);
    setTail([]);
    setCursor(null);
    setLoaded(false);
    setMore(false);
  }, [filters]);

  useEffect(
    () => () => {
      loadMoreController.current?.abort();
    },
    [],
  );

  const refresh = useCallback(
    async (signal: AbortSignal) => {
      try {
        const page = await listEvents({ ...filters, cursor: null }, signal);
        if (signal.aborted) return;
        if (tailRef.current.length > 0) {
          const freshIDs = new Set(page.events.map((event) => event.id));
          const displaced = headRef.current.filter((event) => !freshIDs.has(event.id));
          setTail((previous) => uniqueEvents([...displaced, ...previous]).filter((event) => !freshIDs.has(event.id)));
        }
        setHead(page.events);
        setCursor((prev) => (tailRef.current.length === 0 ? page.next_cursor : prev));
        setLoaded(true);
        setError(null);
      } catch (err) {
        if (signal.aborted) return;
        setError(err instanceof ApiError ? err.message : '无法加载事件。');
      }
    },
    [filters],
  );
  useVisiblePolling(refresh, 5000, filters);

  const loadMore = async () => {
    if (cursor === null || loadMoreController.current !== null) return;
    const epoch = loadMoreEpoch.current;
    const controller = new AbortController();
    loadMoreController.current = controller;
    setMore(true);
    try {
      const page = await listEvents({ ...filters, cursor }, controller.signal);
      if (controller.signal.aborted || epoch !== loadMoreEpoch.current) return;
      setTail((prev) => uniqueEvents([...prev, ...page.events]));
      setCursor(page.next_cursor);
    } catch (err) {
      if (!controller.signal.aborted && epoch === loadMoreEpoch.current) {
        setError(err instanceof ApiError ? err.message : '无法加载更多事件。');
      }
    } finally {
      if (loadMoreController.current === controller) {
        loadMoreController.current = null;
        if (epoch === loadMoreEpoch.current) setMore(false);
      }
    }
  };

  const events = useMemo(() => {
    const seen = new Set(head.map((e) => e.id));
    return [...head, ...tail.filter((e) => !seen.has(e.id))];
  }, [head, tail]);

  return (
    <section aria-labelledby="events-title">
      <div className="page-head">
        <div>
          <p className="eyebrow">活动记录</p>
          <h1 id="events-title">事件</h1>
          <p className="muted">记录代理异常、恢复以及 Telegram 消息发送状态。</p>
        </div>
        <button type="button" className="button" onClick={() => setExporting(true)}>
          导出数据
        </button>
      </div>

      <div className="toolbar">
        <div className="field">
          <label htmlFor="event-kind">事件类型</label>
          <select id="event-kind" value={kind} onChange={(e) => { invalidateLoadMore(); setKind(e.target.value as KindFilter); }}>
            <option value="all">全部事件</option>
            <option value="proxy_down">发生异常</option>
            <option value="proxy_recovered">已恢复</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="event-proxy">代理</label>
          <select id="event-proxy" value={proxyId ?? ''} onChange={(e) => { invalidateLoadMore(); setProxyId(e.target.value === '' ? null : Number(e.target.value)); }}>
            <option value="">全部代理</option>
            {proxies.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error ? (
        <p role="alert" className="notice notice--error">
          {error}
        </p>
      ) : null}

      {loaded && events.length === 0 ? (
        <div className="empty">
          <p className="empty__title">暂无事件</p>
          <p>代理异常或恢复后，事件会显示在这里。</p>
        </div>
      ) : null}

      {events.length > 0 ? (
        <div className="table-scroll">
          <table className="table">
            <caption className="visually-hidden">事件</caption>
            <thead>
              <tr>
                <th scope="col">时间</th>
                <th scope="col">事件</th>
                <th scope="col">代理</th>
                <th scope="col">Telegram</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id}>
                  <td data-label="时间" title={formatDateTime(e.created_at)}>
                    {formatDateTime(e.created_at)}
                  </td>
                  <td data-label="事件">
                    <span className={`chip ${e.kind === 'proxy_down' ? 'chip--down' : 'chip--up'}`}>{e.kind === 'proxy_down' ? '已异常' : e.kind === 'proxy_recovered' ? '已恢复' : e.kind}</span>
                    <div>{e.message}</div>
                  </td>
                  <td data-label="代理">
                    {e.proxy_id !== null && e.proxy_name ? <Link to={`/proxies/${e.proxy_id}`}>{e.proxy_name}</Link> : <span className="muted">代理已删除</span>}
                  </td>
                  <td data-label="Telegram" className={`delivery delivery--${e.delivery.status}`}>
                    {describeDelivery(e.delivery)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {cursor !== null ? (
        <button type="button" className="button" disabled={more} onClick={() => void loadMore()}>
          加载更多
        </button>
      ) : null}

      {exporting ? (
        <ExportDialog
          proxies={proxies}
          proxyError={proxyError}
          onRetryProxies={() => setProxyReload((n) => n + 1)}
          onClose={() => setExporting(false)}
        />
      ) : null}
    </section>
  );
}
