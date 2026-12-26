import { useId, useMemo, useState } from 'react';
import { ApiError } from '../../api/client';
import { importProxies, previewImport } from '../../api/endpoints';
import type { ImportPreview, ImportRow, Protocol } from '../../api/types';
import { Dialog } from '../../components/Dialog';
import { describeImportError } from '../../lib/format';

interface Props {
  onClose: () => void;
  /** Called with the number of imported proxies. */
  onImported: (count: number) => void;
}

function rowResult(r: ImportRow): string {
  if (r.valid && !r.duplicate) return '可以导入';
  if (r.valid) return '重复：代理已添加或在列表中重复。';
  return describeImportError(r.error_code);
}

function importable(r: ImportRow): boolean {
  return r.valid && !r.duplicate;
}

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'too_many_lines') return '列表超过 1000 行，请拆分后分批导入。';
    if (err.code === 'payload_too_large') return '列表超过 256 KiB，请拆分后分批导入。';
    return err.message;
  }
  return '操作失败，请重试。';
}

export function ImportDialog({ onClose, onImported }: Props) {
  const uid = useId();
  const [text, setText] = useState('');
  const [protocol, setProtocol] = useState<Protocol>('socks5');
  const [result, setResult] = useState<ImportPreview | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ready = useMemo(() => (result ? result.rows.filter(importable) : []), [result]);
  const over = result ? result.existing_count + selected.size > result.limit : false;

  const edit = (next: () => void) => {
    // Any change makes the preview stale: it must be generated again.
    next();
    setResult(null);
    setSelected(new Set());
    setError(null);
  };

  const runPreview = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await previewImport(text, protocol);
      setResult(out);
      setSelected(new Set(out.rows.filter(importable).map((r) => r.line)));
    } catch (err) {
      setResult(null);
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  };

  const runImport = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await importProxies(text, protocol, [...selected].sort((a, b) => a - b));
      onImported(out.imported);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  };

  const toggle = (line: number, on: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(line);
      else next.delete(line);
      return next;
    });
  };

  const allSelected = ready.length > 0 && ready.every((r) => selected.has(r.line));
  const count = selected.size;

  return (
    <Dialog title="导入列表" onClose={onClose} wide>
      <div className="form">
        <p className="hint">
          每行一个代理。默认协议为 SOCKS5，支持 <code>host|port|username|password|expiry</code>、<code>host:port:username:password[:expiry]</code>、<code>socks5://username:password@host:port</code>、<code>socks5h://username:password@host:port</code>，也支持普通的 <code>scheme://host:port</code>。凭据中的特殊字符需要编码，例如将 &quot;@&quot; 写成 %40。
        </p>
        <div className="field-row">
          <div className="field">
            <label htmlFor={`${uid}-protocol`}>默认协议</label>
            <select id={`${uid}-protocol`} value={protocol} onChange={(e) => edit(() => setProtocol(e.target.value as Protocol))}>
              <option value="http">HTTP</option>
              <option value="https">HTTPS</option>
              <option value="socks5">SOCKS5</option>
            </select>
          </div>
        </div>
        <div className="field">
          <label htmlFor={`${uid}-text`}>代理列表</label>
          <textarea
            id={`${uid}-text`}
            value={text}
            rows={7}
            onChange={(e) => edit(() => setText(e.target.value))}
            placeholder={'socks5://user:password@10.0.0.9:1080\n10.0.0.5:3128'}
            spellCheck={false}
            autoComplete="off"
            data-autofocus
          />
        </div>

        {error ? (
          <p role="alert" className="notice notice--error">
            {error}
          </p>
        ) : null}

        {result ? (
          <>
            <p className="summary">
              共 {result.rows.length} 行，可导入 {result.importable_count} 行，跳过 {result.rows.length - result.importable_count} 行。已使用 {result.existing_count}/{result.limit} 个代理。
            </p>
            {result.importable_count === 0 ? <p className="notice">列表中没有可导入的内容，请修正下方行后重新预览。</p> : null}
            {over ? (
              <p role="alert" className="notice notice--error">
                导入 {count} 个代理会超过 {result.limit} 个的上限，请取消选择部分行。
              </p>
            ) : null}
            <div className="table-scroll">
              <table className="table table--compact">
                <caption className="visually-hidden">导入预览</caption>
                <thead>
                  <tr>
                    <th scope="col">
                      <input
                        type="checkbox"
                        aria-label="选择所有可导入行"
                        checked={allSelected}
                        disabled={ready.length === 0}
                        onChange={(e) => setSelected(e.target.checked ? new Set(ready.map((r) => r.line)) : new Set())}
                      />
                    </th>
                    <th scope="col">行号</th>
                    <th scope="col">地址</th>
                    <th scope="col">结果</th>
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((r) => (
                    <tr key={r.line} className={importable(r) ? undefined : 'row--skipped'}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`导入第 ${r.line} 行`}
                          checked={selected.has(r.line)}
                          disabled={!importable(r)}
                          onChange={(e) => toggle(r.line, e.target.checked)}
                        />
                      </td>
                      <td className="num">{r.line}</td>
                      <td className="mono">{r.masked}</td>
                      <td>{rowResult(r)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : null}

        <div className="dialog__actions">
          <button type="button" className="button" onClick={onClose}>
            取消
          </button>
          {result ? (
            <button type="button" className="button button--primary" disabled={busy || count === 0 || over} onClick={() => void runImport()}>
              导入 {count} 个代理
            </button>
          ) : (
            <button type="button" className="button button--primary" disabled={busy || text.trim() === ''} onClick={() => void runPreview()}>
              预览
            </button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
