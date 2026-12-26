import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import { exportData } from '../../api/endpoints';
import { Dialog } from '../../components/Dialog';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Formats a date for a datetime-local input, in this computer's time zone. */
function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function saveFile(blob: Blob): void {
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = 'proxyward-export.json';
    link.rel = 'noopener';
    document.body.append(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}

interface Props {
  proxies: Array<{ id: number; name: string }>;
  proxyError: string | null;
  onRetryProxies: () => void;
  onClose: () => void;
}

/**
 * Downloads one JSON file with the selected events and check results. The
 * browser chooses where to save it; nothing is written by the server.
 */
export function ExportDialog({ proxies, proxyError, onRetryProxies, onClose }: Props) {
  const uid = useId();
  const [from, setFrom] = useState(() => toLocalInput(new Date(Date.now() - DAY_MS)));
  // Round the default end up to the next whole second so a check recorded just
  // before the dialog opened is inside the period, not a fraction outside it.
  const [to, setTo] = useState(() => toLocalInput(new Date(Math.ceil(Date.now() / 1000) * 1000)));
  const [selected, setSelected] = useState<Set<number>>(() => new Set(proxies.map((p) => p.id)));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const selectAll = useRef<HTMLInputElement>(null);
  const pending = useRef<AbortController | null>(null);
  const openedWithProxies = useRef(proxies.length > 0);

  // The list can arrive after the dialog opened (for example after a retry).
  useEffect(() => {
    if (openedWithProxies.current || proxies.length === 0) return;
    openedWithProxies.current = true;
    setSelected(new Set(proxies.map((p) => p.id)));
  }, [proxies]);

  useEffect(
    () => () => {
      pending.current?.abort();
    },
    [],
  );

  const allSelected = proxies.length > 0 && selected.size === proxies.length;
  useEffect(() => {
    if (selectAll.current) selectAll.current.indeterminate = selected.size > 0 && !allSelected;
  }, [selected, allSelected]);

  const toggle = (id: number, on: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    const start = new Date(from);
    const end = new Date(to);
    if (from === '' || to === '' || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      setError('请输入开始和结束时间。');
      return;
    }
    if (end.getTime() <= start.getTime()) {
      setError('结束时间必须晚于开始时间。');
      return;
    }
    if (selected.size === 0) {
      setError('请至少选择一个代理。');
      return;
    }
    setBusy(true);
    setError(null);
    const ctl = new AbortController();
    pending.current = ctl;
    try {
      const blob = await exportData(
        { from: start.toISOString(), to: end.toISOString(), proxyIds: proxies.filter((p) => selected.has(p.id)).map((p) => p.id) },
        ctl.signal,
      );
      saveFile(blob);
      onClose();
    } catch (err) {
      if (ctl.signal.aborted) return;
      setError(err instanceof ApiError ? err.message : '无法创建导出文件。');
    } finally {
      if (!ctl.signal.aborted) setBusy(false);
    }
  };

  const fieldId = (key: string) => `${uid}-${key}`;

  return (
    <Dialog title="导出事件和检查记录" onClose={onClose} wide>
      <form onSubmit={(e) => void submit(e)} noValidate className="form">
        {proxyError ? (
          <div role="alert" className="notice notice--error">
            <p>{proxyError}</p>
            <button type="button" className="button" onClick={onRetryProxies}>
              重试
            </button>
          </div>
        ) : error ? (
          <p role="alert" className="notice notice--error">
            {error}
          </p>
        ) : null}

        <div className="field-row">
          <div className="field field--grow">
            <label htmlFor={fieldId('from')}>开始时间</label>
            <input id={fieldId('from')} type="datetime-local" step="1" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="field field--grow">
            <label htmlFor={fieldId('to')}>结束时间</label>
            <input id={fieldId('to')} type="datetime-local" step="1" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>
        <p className="hint">时间使用本机时区，发送到服务器时会转换为 UTC。</p>

        <fieldset className="fieldset">
          <legend>代理</legend>
          <label className="check">
            <input
              ref={selectAll}
              type="checkbox"
              checked={allSelected}
              disabled={proxies.length === 0}
              onChange={(e) => setSelected(e.target.checked ? new Set(proxies.map((p) => p.id)) : new Set())}
            />
            选择所有代理
          </label>
          {proxies.map((p) => (
            <label key={p.id} className="check">
              <input type="checkbox" checked={selected.has(p.id)} onChange={(e) => toggle(p.id, e.target.checked)} />
              {p.name}
            </label>
          ))}
          {proxies.length === 0 && !proxyError ? <p className="hint">没有可导出的代理。</p> : null}
        </fieldset>

        <div className="notice">
          <p>文件包含代理名称、地址和出口 IP。代理名称由用户填写，分享前请先检查文件内容。</p>
          <p>仅导出 Socks5 Speed Lab 当前保留的历史记录，过期结果会按保留设置删除。</p>
          <p>已删除代理的事件不会导出，因为无法再关联到代理。</p>
          <p>浏览器会决定文件保存位置，可能会要求你选择目录。</p>
        </div>

        <div className="dialog__actions">
          <button type="button" className="button" onClick={onClose}>
            取消
          </button>
          <button type="submit" className="button button--primary" disabled={busy || proxyError !== null || proxies.length === 0}>
            {busy ? '正在准备…' : '下载导出文件'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
