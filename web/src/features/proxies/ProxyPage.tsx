import { useCallback, useMemo, useState } from 'react';
import { ApiError } from '../../api/client';
import { deleteProxy, enqueueChecks, listProxies, setMonitoringPaused } from '../../api/endpoints';
import type { CheckKind, Proxy, ProxyList, State } from '../../api/types';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useVisiblePolling } from '../../lib/useVisiblePolling';
import { ImportDialog } from './ImportDialog';
import { ProxyDialog } from './ProxyDialog';
import { ProxyTable } from './ProxyTable';
import { compareProxies, nextSort, SORT_LABELS, type Sort, type SortKey } from './sort';

type Dialog = { type: 'add' } | { type: 'import' } | { type: 'edit'; proxy: Proxy } | { type: 'delete'; proxies: Proxy[] } | null;
type StateFilter = 'all' | State;
function matches(p: Proxy, q: string): boolean {
  if (q === '') return true;
  const hay = [p.name, p.host, p.tags.join(' '), p.status.exit_ip, p.geo?.country ?? '', p.geo?.city ?? '', p.geo?.organization ?? ''].join(' ').toLowerCase();
  return hay.includes(q);
}

function errorText(err: unknown): string {
  return err instanceof ApiError ? err.message : '操作失败，请重试。';
}

export function ProxyPage() {
  const [data, setData] = useState<ProxyList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [search, setSearch] = useState('');
  const [stateFilter, setStateFilter] = useState<StateFilter>('all');
  const [sort, setSort] = useState<Sort>({ key: 'name', dir: 'asc' });
  const [dialog, setDialog] = useState<Dialog>(null);
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const list = await listProxies(signal);
      setData(list);
      setLoadError(null);
      // Forget selections of proxies that no longer exist.
      setSelected((prev) => {
        const ids = new Set(list.proxies.map((p) => p.id));
        const next = new Set([...prev].filter((id) => ids.has(id)));
        return next.size === prev.size ? prev : next;
      });
    } catch (err) {
      if (signal?.aborted) return;
      setLoadError(errorText(err));
    }
  }, []);

  useVisiblePolling(refresh, 5000);

  const proxies = data?.proxies ?? [];
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return proxies
      .filter((p) => (stateFilter === 'all' || p.status.state === stateFilter) && matches(p, q))
      .sort((a, b) => compareProxies(a, b, sort));
  }, [proxies, search, stateFilter, sort]);

  const counts = useMemo(() => {
    const c: Record<State, number> = { up: 0, down: 0, indeterminate: 0, unknown: 0 };
    for (const p of proxies) c[p.status.state]++;
    return c;
  }, [proxies]);

  const toggle = (id: number, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const toggleAll = (on: boolean) => setSelected(on ? new Set(visible.map((p) => p.id)) : new Set());

  const run = async (kind: CheckKind, ids: number[] | 'all') => {
    setNotice(null);
    try {
      const out = await enqueueChecks(kind, ids === 'all' ? { all: true } : { proxyIds: ids });
      const n = out.new.length;
      const what = kind === 'availability' ? '可用性检查' : '速度测试';
      const parts: string[] = [];
      if (n > 0) parts.push(`已排队 ${n} 项${what}。`);
      if (out.existing.length > 0) parts.push(`已有 ${out.existing.length} 项正在排队或运行。`);
      if (parts.length === 0) parts.push('没有需要排队的任务。');
      setNotice({ kind: 'info', text: parts.join(' ') });
      await refresh();
    } catch (err) {
      setNotice({ kind: 'error', text: errorText(err) });
    }
  };

  const selectedProxies = proxies.filter((p) => selected.has(p.id));
  const toggleMonitoring = async (proxy: Proxy) => {
    setNotice(null);
    try {
      await setMonitoringPaused(proxy.id, !proxy.monitoring_paused);
      await refresh();
    } catch (err) {
      setNotice({ kind: 'error', text: errorText(err) });
    }
  };
  const target: number[] | 'all' = selected.size > 0 ? [...selected] : 'all';
  const label = (verb: string, all: string) => (selected.size > 0 ? `${verb}（已选 ${selected.size}）` : all);
  const atLimit = data !== null && proxies.length >= data.limit;

  return (
    <section aria-labelledby="proxies-title">
      <div className="page-head">
        <div>
          <p className="eyebrow">代理管理</p>
          <h1 id="proxies-title">代理列表</h1>
          <p className="muted" aria-live="polite">
            {data
              ? `共 ${proxies.length}/${data.limit} 个代理：${counts.up} 正常，${counts.down} 异常，${counts.indeterminate} 待确认，${counts.unknown} 未检查`
              : '正在加载…'}
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="button" onClick={() => setDialog({ type: 'import' })} disabled={atLimit}>
            导入列表
          </button>
          <button type="button" className="button button--primary" onClick={() => setDialog({ type: 'add' })} disabled={atLimit}>
            添加代理
          </button>
        </div>
      </div>

      {atLimit ? <p className="notice">已达到 {data?.limit} 个代理的上限，请删除后再添加。</p> : null}
      {loadError ? (
        <p role="alert" className="notice notice--error">
          {data ? '显示上次加载的数据。' : ''}
          {loadError}
        </p>
      ) : null}
      {notice ? (
        <p role={notice.kind === 'error' ? 'alert' : 'status'} className={`notice${notice.kind === 'error' ? ' notice--error' : ''}`}>
          {notice.text}
        </p>
      ) : null}

      <div className="filter-chips" role="group" aria-label="快速状态筛选">
        {(['up', 'down', 'indeterminate', 'unknown'] as const).map((state) => (
          <button
            key={state}
            type="button"
            className={`filter-chip filter-chip--${state}`}
            aria-pressed={stateFilter === state}
            onClick={() => setStateFilter((current) => (current === state ? 'all' : state))}
          >
            <span className="filter-chip__dot" aria-hidden="true" />
            {{ up: '正常', down: '异常', indeterminate: '待确认', unknown: '未检查' }[state]} {counts[state]}
          </button>
        ))}
      </div>

      <div className="toolbar">
        <div className="field field--grow">
          <label htmlFor="proxy-search" className="visually-hidden">
            搜索代理
          </label>
          <input id="proxy-search" type="search" placeholder="搜索名称、主机、标签、IP 或国家" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="proxy-state" className="visually-hidden">
           按状态筛选
          </label>
          <select id="proxy-state" value={stateFilter} onChange={(e) => setStateFilter(e.target.value as StateFilter)}>
            <option value="all">全部状态</option>
            <option value="up">正常</option>
            <option value="down">异常</option>
            <option value="indeterminate">待确认</option>
            <option value="unknown">未检查</option>
          </select>
        </div>
        <div className="field field--sort">
          <label htmlFor="proxy-sort" className="visually-hidden">
            排序
          </label>
          <select id="proxy-sort" value={sort.key} onChange={(e) => setSort({ key: e.target.value as SortKey, dir: sort.dir })}>
            {(Object.keys(SORT_LABELS) as SortKey[]).map((k) => (
              <option key={k} value={k}>
                按 {SORT_LABELS[k].toLowerCase()} 排序
              </option>
            ))}
          </select>
          <button
            type="button"
            className="button"
            aria-label={sort.dir === 'asc' ? '升序，切换为降序' : '降序，切换为升序'}
            onClick={() => setSort({ key: sort.key, dir: sort.dir === 'asc' ? 'desc' : 'asc' })}
          >
            <span aria-hidden="true">{sort.dir === 'asc' ? '▲' : '▼'}</span>
          </button>
        </div>
      </div>

      <div className="bulk" role="group" aria-label="批量检查">
        <button type="button" className="button" disabled={proxies.length === 0} onClick={() => void run('availability', target)}>
          {label('检查选中', '检查全部代理')}
        </button>
        <button type="button" className="button" disabled={proxies.length === 0} onClick={() => void run('speed', target)}>
          {label('测速选中', '测试全部代理速度')}
        </button>
        {selected.size > 0 ? (
          <>
            <button type="button" className="button button--danger" onClick={() => setDialog({ type: 'delete', proxies: selectedProxies })}>
              删除选中项（{selected.size}）
            </button>
            <button type="button" className="button button--quiet" onClick={() => setSelected(new Set())}>
              清除选择
            </button>
          </>
        ) : null}
      </div>

      {data === null && !loadError ? null : (
        <ProxyTable
          proxies={visible}
          geoConfigured={data?.geo_configured ?? false}
          sort={sort}
          onSort={(key) => setSort((cur) => nextSort(cur, key))}
          selected={selected}
          onToggle={toggle}
          onToggleAll={toggleAll}
          onCheck={(kind, id) => void run(kind, [id])}
          onEdit={(proxy) => setDialog({ type: 'edit', proxy })}
          onDelete={(proxy) => setDialog({ type: 'delete', proxies: [proxy] })}
          onToggleMonitoring={(proxy) => void toggleMonitoring(proxy)}
        />
      )}
      {proxies.length > 0 && visible.length === 0 ? <p className="empty__title">没有代理符合当前筛选条件。</p> : null}

      {dialog?.type === 'add' ? (
        <ProxyDialog
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            void refresh();
          }}
        />
      ) : null}
      {dialog?.type === 'edit' ? (
        <ProxyDialog
          proxy={dialog.proxy}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            void refresh();
          }}
        />
      ) : null}
      {dialog?.type === 'import' ? (
        <ImportDialog
          onClose={() => setDialog(null)}
          onImported={(count) => {
            setDialog(null);
            setNotice({ kind: 'info', text: `已导入 ${count} 个代理。` });
            void refresh();
          }}
        />
      ) : null}
      {dialog?.type === 'delete' ? (
        <ConfirmDialog
          title={dialog.proxies.length === 1 ? '删除代理' : '删除代理'}
          message={
            dialog.proxies.length === 1
              ? `确定删除“${dialog.proxies[0]!.name}”吗？其历史记录和排队任务都会删除，且无法撤销。`
              : `确定删除 ${dialog.proxies.length} 个代理吗？其历史记录和排队任务都会删除，且无法撤销。`
          }
          confirmLabel={dialog.proxies.length === 1 ? '删除代理' : `删除 ${dialog.proxies.length} 个代理`}
          danger
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const ids = dialog.proxies.map((p) => p.id);
            for (const id of ids) await deleteProxy(id);
            setSelected((prev) => new Set([...prev].filter((id) => !ids.includes(id))));
            setDialog(null);
            await refresh();
          }}
        />
      ) : null}
    </section>
  );
}
