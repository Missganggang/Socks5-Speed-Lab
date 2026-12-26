import { useCallback, useId, useState, type FormEvent, type ReactNode } from 'react';
import { ApiError } from '../../api/client';
import { changePassword, getSettings, putSettings, resumeSpeed, testTelegram } from '../../api/endpoints';
import type { SettingsUpdate, SettingsView } from '../../api/types';
import { useAuth } from '../../app/auth';
import { useTheme, type ThemeChoice } from '../../app/theme';
import { formatDateTime, splitInterval, toMinutes, type IntervalUnit } from '../../lib/format';
import { useVisiblePolling } from '../../lib/useVisiblePolling';

type Message = { kind: 'ok' | 'error'; text: string } | null;

function Msg({ message }: { message: Message }) {
  if (!message) return null;
  return (
    <p role={message.kind === 'error' ? 'alert' : 'status'} className={`notice${message.kind === 'error' ? ' notice--error' : ' notice--ok'}`}>
      {message.text}
    </p>
  );
}

function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    const first = Object.values(err.fields)[0];
    return first ? `${err.message} ${first}` : err.message;
  }
  return '操作失败，请重试。';
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="card" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  );
}

function IntervalInput(props: { label: string; minutes: number; onChange: (minutes: number) => void }) {
  const id = useId();
  const initial = splitInterval(props.minutes);
  const [value, setValue] = useState(String(initial.value));
  const [unit, setUnit] = useState<IntervalUnit>(initial.unit);
  const push = (v: string, u: IntervalUnit) => {
    const n = Number(v);
    props.onChange(Number.isFinite(n) ? toMinutes(n, u) : NaN);
  };
  return (
    <div className="field-row field-row--tight">
      <div className="field field--port">
        <label htmlFor={`${id}-v`}>{props.label}</label>
        <input id={`${id}-v`} value={value} inputMode="numeric" onChange={(e) => { setValue(e.target.value); push(e.target.value, unit); }} />
      </div>
      <div className="field">
        <label htmlFor={`${id}-u`}>单位</label>
        <select id={`${id}-u`} value={unit} onChange={(e) => { const u = e.target.value as IntervalUnit; setUnit(u); push(value, u); }}>
          <option value="minutes">分钟</option>
          <option value="hours">小时</option>
        </select>
      </div>
    </div>
  );
}

export function SettingsPage() {
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      setSettings(await getSettings(signal));
      setLoadError(null);
    } catch (err) {
      if (signal?.aborted) return;
      setLoadError(errorText(err));
    }
  }, []);

  // Only the delivery and quota figures change by themselves, so polling
  // replaces just those parts and never the forms being edited.
  const [live, setLive] = useState<SettingsView | null>(null);
  useVisiblePolling(
    useCallback(
      async (signal: AbortSignal) => {
        try {
          const s = await getSettings(signal);
          setLive(s);
          setSettings((prev) => prev ?? s);
          setLoadError(null);
        } catch (err) {
          if (!signal.aborted) setLoadError(errorText(err));
        }
      },
      [],
    ),
    5000,
  );

  if (!settings) {
    return loadError ? (
      <div className="notice notice--error">
          <p role="alert">{loadError}</p>
        <button type="button" className="button button--small" onClick={() => void refresh()}>
          重试设置
        </button>
      </div>
    ) : (
      <p className="loading" role="status">
        正在加载…
      </p>
    );
  }
  const current = live ?? settings;

  return (
    <section aria-label="设置选项">
      {loadError ? (
        <div className="notice notice--error">
          <p role="alert">显示上次加载的数据。{loadError}</p>
          <button type="button" className="button button--small" onClick={() => void refresh()}>
          重试设置
          </button>
        </div>
      ) : null}
      <div className="cards">
        <AppearanceCard />
        <MonitoringCard settings={settings} live={current} onSaved={setSettings} refresh={refresh} />
        <GeoCard settings={current} onSaved={setSettings} />
        <TelegramCard settings={current} onSaved={setSettings} />
        <SignOutCard />
        <AccountCard />
        <Card title="关于">
          <p className="muted">国家旗帜来自 flag-icons 软件包（MIT 许可证），已随应用一起打包。</p>
        </Card>
      </div>
    </section>
  );
}

function AppearanceCard() {
  const [theme, setTheme] = useTheme();
  return (
    <Card title="外观">
      <label className="theme">
        <span>主题</span>
        <select value={theme} onChange={(e) => setTheme(e.target.value as ThemeChoice)} aria-label="主题">
          <option value="system">跟随系统</option>
          <option value="light">浅色</option>
          <option value="dark">深色</option>
        </select>
      </label>
    </Card>
  );
}

function SignOutCard() {
  const { signOut } = useAuth();
  return (
    <Card title="账户">
      <p className="muted">退出当前管理员会话。</p>
      <button type="button" className="button button--small" onClick={() => void signOut()}>
        退出登录
      </button>
    </Card>
  );
}

function MonitoringCard({ settings, live, onSaved, refresh }: { settings: SettingsView; live: SettingsView; onSaved: (s: SettingsView) => void; refresh: () => Promise<void> }) {
  const m = settings.monitoring;
  const id = useId();
  const [availOn, setAvailOn] = useState(m.availability.enabled);
  const [availMin, setAvailMin] = useState(m.availability.interval_minutes);
  const [speedOn, setSpeedOn] = useState(m.speed.enabled);
  const [speedMin, setSpeedMin] = useState(m.speed.interval_minutes);
  const [conc, setConc] = useState(String(m.availability_concurrency));
  const [timeout, setTimeoutS] = useState(String(m.availability_timeout_seconds));
  const [sample, setSample] = useState(String(m.speed_sample_mib));
  const [dirTimeout, setDirTimeout] = useState(String(m.speed_direction_timeout_seconds));
  const [threshold, setThreshold] = useState(String(m.down_threshold));
  const [retention, setRetention] = useState(String(m.retention_days));
  const [msg, setMsg] = useState<Message>(null);
  const [resumeMsg, setResumeMsg] = useState<Message>(null);
  const [busy, setBusy] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const nums = [availMin, speedMin, Number(conc), Number(timeout), Number(sample), Number(dirTimeout), Number(threshold), Number(retention)];
    if (nums.some((n) => !Number.isInteger(n))) {
      setMsg({ kind: 'error', text: '所有字段请输入整数。' });
      return;
    }
    const body: SettingsUpdate = {
      monitoring: {
        availability: { enabled: availOn, interval_minutes: availMin },
        speed: { enabled: speedOn, interval_minutes: speedMin },
        availability_concurrency: Number(conc),
        availability_timeout_seconds: Number(timeout),
        speed_sample_mib: Number(sample),
        speed_direction_timeout_seconds: Number(dirTimeout),
        down_threshold: Number(threshold),
        retention_days: Number(retention),
      },
    };
    setBusy(true);
    setMsg(null);
    try {
      onSaved(await putSettings(body));
      setMsg({ kind: 'ok', text: '监控设置已保存。' });
    } catch (err) {
      setMsg({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  const sp = live.speed_provider;
  return (
    <Card title="监控">
      {sp.paused ? (
        <div className="notice notice--warn" role="status">
          <p>
            速度测试已暂停。{' '}
            {sp.reason === 'forbidden'
              ? '测速服务拒绝了请求，恢复前不会发送任何请求。'
              : `测速服务要求降低频率${sp.until ? `，将在 ${formatDateTime(sp.until)} 后继续` : ''}。`}
          </p>
          <button
            type="button"
            className="button button--small"
            onClick={() => {
              setResumeMsg(null);
              resumeSpeed().then(
                () => { setResumeMsg({ kind: 'ok', text: '速度测试已恢复。' }); void refresh(); },
                (err: unknown) => setResumeMsg({ kind: 'error', text: errorText(err) }),
              );
            }}
          >
            恢复速度测试
          </button>
        </div>
      ) : null}
      <Msg message={resumeMsg} />
      <form onSubmit={(e) => void save(e)} noValidate className="form">
        <fieldset className="fieldset">
          <legend>可用性检查</legend>
          <label className="check">
            <input type="checkbox" checked={availOn} onChange={(e) => setAvailOn(e.target.checked)} />
            按计划检查可用性
          </label>
          <IntervalInput label="检查间隔" minutes={availMin} onChange={setAvailMin} />
        </fieldset>
        <fieldset className="fieldset">
          <legend>速度测试</legend>
          <label className="check">
            <input type="checkbox" checked={speedOn} onChange={(e) => setSpeedOn(e.target.checked)} />
            按计划测试速度
          </label>
          <IntervalInput label="测速间隔" minutes={speedMin} onChange={setSpeedMin} />
          <p className="hint">每次测试都会通过代理下载和上传一个样本，会消耗流量，请设置较长间隔。</p>
        </fieldset>
        <div className="field-grid">
          <Num id={`${id}-c`} label="并行可用性检查数" hint="1 到 20" value={conc} onChange={setConc} />
          <Num id={`${id}-t`} label="可用性超时（秒）" hint="1 到 60" value={timeout} onChange={setTimeoutS} />
          <Num id={`${id}-s`} label="测速样本大小（MiB）" hint="1 到 64" value={sample} onChange={setSample} />
          <Num id={`${id}-d`} label="单向测速超时（秒）" hint="1 到 120" value={dirTimeout} onChange={setDirTimeout} />
          <Num id={`${id}-th`} label="代理判定异常前的失败次数" hint="1 到 10" value={threshold} onChange={setThreshold} />
          <Num id={`${id}-r`} label="历史保留天数" hint="1 到 365" value={retention} onChange={setRetention} />
        </div>
        <p className="hint">并行检查数将在服务器重启后生效。</p>
        <Msg message={msg} />
        <div className="form__actions">
          <button type="submit" className="button button--primary" disabled={busy}>
            保存监控设置
          </button>
        </div>
      </form>
    </Card>
  );
}

function Num({ id, label, hint, value, onChange }: { id: string; label: string; hint: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} value={value} inputMode="numeric" onChange={(e) => onChange(e.target.value)} aria-describedby={`${id}-hint`} />
      <p id={`${id}-hint`} className="hint">
        {hint}
      </p>
    </div>
  );
}

function GeoCard({ settings, onSaved }: { settings: SettingsView; onSaved: (s: SettingsView) => void }) {
  const id = useId();
  const g = settings.geo;
  const [source, setSource] = useState(g.source);
  const [msg, setMsg] = useState<Message>(null);
  const [busy, setBusy] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      onSaved(await putSettings({ geo: { source } }));
      setMsg({ kind: 'ok', text: '位置查询来源已保存。' });
    } catch (err) {
      setMsg({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="位置查询">
      <p>
        每个出口地址的国家、城市和网络信息来自公共服务。Socks5 Speed Lab 会通过代理请求该服务，因此服务看到的是代理地址，而不是你的地址，无需账号或密钥。
      </p>
      <form className="form" noValidate onSubmit={(e) => void save(e)}>
        <div className="field">
          <label htmlFor={`${id}-source`}>来源</label>
          <select id={`${id}-source`} value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="auto">自动：依次尝试各来源</option>
            {g.sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
            <option value="off">关闭：不查询位置</option>
          </select>
          <p className="hint">
            自动模式会在来源失败时尝试下一个来源。选择单个来源时只请求该来源。结果会保留 24 小时。
          </p>
        </div>
        <p className="muted">
          来源：{' '}
          {g.sources.map((s, i) => (
            <span key={s.id}>
              {i > 0 ? ', ' : ''}
              <a href={s.site} target="_blank" rel="noopener noreferrer">
                {s.name}
              </a>
            </span>
          ))}
          .
        </p>
        <Msg message={msg} />
        <div className="form__actions">
          <button type="submit" className="button button--primary" disabled={busy}>
            保存位置来源
          </button>
        </div>
      </form>
    </Card>
  );
}

function TelegramCard({ settings, onSaved }: { settings: SettingsView; onSaved: (s: SettingsView) => void }) {
  const id = useId();
  const t = settings.telegram;
  const [token, setToken] = useState('');
  const [chat, setChat] = useState(t.chat_id);
  const [msg, setMsg] = useState<Message>(null);
  const [testMsg, setTestMsg] = useState<Message>(null);
  const [busy, setBusy] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const update: NonNullable<SettingsUpdate['telegram']> = { chat_id: chat.trim() };
    if (token.trim() !== '') update.bot_token = token.trim();
    setBusy(true);
    setMsg(null);
    try {
      onSaved(await putSettings({ telegram: update }));
      setToken('');
      setMsg({ kind: 'ok', text: 'Telegram 设置已保存。' });
    } catch (err) {
      setMsg({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  const removeToken = async () => {
    setBusy(true);
    setMsg(null);
    try {
      onSaved(await putSettings({ telegram: { bot_token: '' } }));
      setMsg({ kind: 'ok', text: '机器人令牌已删除。' });
    } catch (err) {
      setMsg({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  const sendTest = async () => {
    setTestMsg(null);
    try {
      await testTelegram();
      setTestMsg({ kind: 'ok', text: '测试消息已排队，发送后会在下方显示结果。' });
    } catch (err) {
      setTestMsg({ kind: 'error', text: errorText(err) });
    }
  };

  const d = t.delivery;
  return (
    <Card title="Telegram 通知">
      <form onSubmit={(e) => void save(e)} noValidate className="form">
        <div className="field">
          <label htmlFor={`${id}-token`}>机器人令牌</label>
          <input id={`${id}-token`} type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" placeholder={t.has_token ? '已保存令牌，粘贴新令牌可替换。' : '粘贴 @BotFather 提供的令牌'} />
        </div>
        <div className="field">
          <label htmlFor={`${id}-chat`}>聊天 ID</label>
          <input id={`${id}-chat`} value={chat} onChange={(e) => setChat(e.target.value)} autoComplete="off" spellCheck={false} placeholder="例如 -1001234567890 或 @channel" />
        </div>
        <Msg message={msg} />
        <div className="form__actions">
          <button type="submit" className="button button--primary" disabled={busy}>
            保存 Telegram 设置
          </button>
          {t.has_token ? (
            <button type="button" className="button button--danger" disabled={busy} onClick={() => void removeToken()}>
              删除机器人令牌
            </button>
          ) : null}
        </div>
      </form>
      <div className="form">
        <button type="button" className="button" disabled={!t.configured} onClick={() => void sendTest()}>
          发送测试消息
        </button>
        {!t.configured ? <p className="hint">保存机器人令牌和聊天 ID 后才能发送测试消息。</p> : null}
        <Msg message={testMsg} />
        <p className="muted" aria-live="polite">
          {d.pending} 条等待发送，{d.failed} 条发送失败。
          {d.last_delivered_at ? ` 上条消息发送于 ${formatDateTime(d.last_delivered_at)}。` : ' 尚未发送消息。'}
          {d.last_error ? ` 上次问题：${d.last_error.replace(/_/g, ' ')}。` : ''}
        </p>
      </div>
    </Card>
  );
}

function AccountCard() {
  const id = useId();
  const { expire } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [msg, setMsg] = useState<Message>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (next.length < 12) {
      setMsg({ kind: 'error', text: '新密码至少需要 12 个字符。' });
      return;
    }
    if (next !== again) {
      setMsg({ kind: 'error', text: '两次输入的新密码不一致。' });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      await changePassword(current, next);
      expire(); // every session, including this one, was signed out
    } catch (err) {
      setMsg({ kind: 'error', text: err instanceof ApiError && err.code === 'invalid_credentials' ? '当前密码不正确。' : errorText(err) });
      setBusy(false);
    }
  };

  return (
    <Card title="管理员密码">
      <form onSubmit={(e) => void submit(e)} noValidate className="form">
        <div className="field">
          <label htmlFor={`${id}-cur`}>当前密码</label>
          <input id={`${id}-cur`} type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
        </div>
        <div className="field">
          <label htmlFor={`${id}-new`}>新密码</label>
          <input id={`${id}-new`} type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
          <p className="hint">至少 12 个字符，修改后所有会话都会退出登录。</p>
        </div>
        <div className="field">
          <label htmlFor={`${id}-again`}>再次输入新密码</label>
          <input id={`${id}-again`} type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" />
        </div>
        <Msg message={msg} />
        <div className="form__actions">
          <button type="submit" className="button button--primary" disabled={busy}>
            修改密码
          </button>
        </div>
      </form>
    </Card>
  );
}
