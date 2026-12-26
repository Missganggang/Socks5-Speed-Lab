import { useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import { quickTest } from '../../api/endpoints';
import type { QuickTestResult } from '../../api/types';

type Benchmark = QuickTestResult['benchmark'];

function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    const first = Object.values(err.fields)[0];
    return first ? `${err.message} ${first}` : err.message;
  }
  return '测速失败，请检查地址后重试。';
}

export function QuickTestCard() {
  const [proxy, setProxy] = useState('');
  const [region, setRegion] = useState<'china' | 'global'>('china');
  const [benchmark, setBenchmark] = useState<Benchmark>('china');
  const [result, setResult] = useState<QuickTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await quickTest(proxy, region, benchmark));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel quick-test" aria-labelledby="quick-test-title">
      <div className="panel__head">
        <div>
          <h2 id="quick-test-title">快速 SOCKS5 测速</h2>
          <p className="muted quick-test__subtitle">粘贴一个代理地址，查看出口 IP、延迟和下载速度。</p>
        </div>
        <span className="panel__meta">默认：中国版</span>
      </div>
      <form className="quick-test__form" onSubmit={(event) => void submit(event)} noValidate>
        <label className="field quick-test__proxy">
          <span>SOCKS5 地址</span>
          <input
            value={proxy}
            onChange={(event) => setProxy(event.target.value)}
            placeholder="支持 socks5://user:password@host:1080、host:port:user:password 或 host|port|user|password"
            autoComplete="off"
            spellCheck={false}
            required
          />
        </label>
        <div className="quick-test__region" role="group" aria-label="测速区域">
          <button
            type="button"
            className={`button button--small${region === 'china' ? ' button--selected' : ''}`}
            onClick={() => {
              setRegion('china');
              setBenchmark('china');
            }}
          >
            中国版
          </button>
          <button
            type="button"
            className={`button button--small${region === 'global' ? ' button--selected' : ''}`}
            onClick={() => {
              setRegion('global');
              setBenchmark('cloudflare');
            }}
          >
            海外版
          </button>
        </div>
        <label className="field quick-test__benchmark">
          <span>下载测速基准</span>
          <select value={benchmark} onChange={(event) => setBenchmark(event.target.value as Benchmark)}>
            <option value="china">中国综合（阿里云、腾讯云、百度）</option>
            <option value="aliyun">阿里云</option>
            <option value="tencent">腾讯云</option>
            <option value="baidu">百度</option>
            <option value="cloudflare">Cloudflare</option>
          </select>
        </label>
        <button type="submit" className="button button--primary" disabled={busy || proxy.trim() === ''}>
          {busy ? '测速中…' : '开始测速'}
        </button>
      </form>
      {error ? <p className="notice notice--error" role="alert">{error}</p> : null}
      {result ? (
        <div className="quick-test__result" aria-live="polite">
          <div className="quick-test__metrics">
            <div>
              <span>出口 IP</span>
              <strong>{result.exit_ip || '未获取'}</strong>
              {!result.exit_ip && result.exit_ip_error ? <small className="muted">{result.exit_ip_error}</small> : null}
            </div>
            <div><span>平均延迟</span><strong>{result.average_ms ? `${result.average_ms.toFixed(1)} ms` : '—'}</strong></div>
            <div><span>下载速度</span><strong>{result.download_mbps ? `${result.download_mbps.toFixed(2)} Mbps` : '—'}</strong></div>
          </div>
          <ul className="quick-test__checks">
            {result.checks.map((check) => (
              <li key={check.name}>
                <span className={check.error ? 'quick-test__dot quick-test__dot--bad' : 'quick-test__dot'} aria-hidden="true" />
                <span>{check.name}</span>
                <span className="muted">
                  {check.error ?? (check.kind === 'download' ? `${(check.speed_mbps ?? 0).toFixed(2)} Mbps` : `${(check.latency_ms ?? 0).toFixed(1)} ms`)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
