import { useId, useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import { createProxy, updateProxy } from '../../api/endpoints';
import type { Protocol, Proxy, ProxyInput, ScheduleOverride } from '../../api/types';
import { Dialog } from '../../components/Dialog';
import { splitInterval, toMinutes, type IntervalUnit } from '../../lib/format';

type Mode = 'inherit' | 'on' | 'off';

interface ScheduleState {
  mode: Mode;
  value: string;
  unit: IntervalUnit;
}

function scheduleFrom(s: ScheduleOverride | null, defaultMinutes: number): ScheduleState {
  if (!s) {
    const d = splitInterval(defaultMinutes);
    return { mode: 'inherit', value: String(d.value), unit: d.unit };
  }
  const d = splitInterval(s.interval_minutes);
  return { mode: s.enabled ? 'on' : 'off', value: String(d.value), unit: d.unit };
}

function scheduleToInput(s: ScheduleState): ScheduleOverride | null {
  if (s.mode === 'inherit') return null;
  return { enabled: s.mode === 'on', interval_minutes: toMinutes(Number(s.value), s.unit) };
}

function validInterval(s: ScheduleState): boolean {
  if (s.mode === 'inherit') return true;
  const n = Number(s.value);
  if (!Number.isInteger(n)) return false;
  const minutes = toMinutes(n, s.unit);
  return minutes >= 1 && minutes <= 10080;
}

interface Props {
  /** Present when editing. */
  proxy?: Proxy;
  onClose: () => void;
  onSaved: (saved: Proxy) => void;
}

export function ProxyDialog({ proxy, onClose, onSaved }: Props) {
  const editing = proxy !== undefined;
  const uid = useId();
  const [name, setName] = useState(proxy?.name ?? '');
  const [protocol, setProtocol] = useState<Protocol>(proxy?.protocol ?? 'socks5');
  const [address, setAddress] = useState('');
  const [host, setHost] = useState(proxy?.host ?? '');
  const [port, setPort] = useState(proxy ? String(proxy.port) : '');
  const [tags, setTags] = useState(proxy?.tags.join(', ') ?? '');
  const [auth, setAuth] = useState(proxy?.auth_enabled ?? false);
  const [username, setUsername] = useState(proxy?.username ?? '');
  const [password, setPassword] = useState('');
  const [emptyPassword, setEmptyPassword] = useState(false);
  const [availability, setAvailability] = useState(scheduleFrom(proxy?.availability_schedule ?? null, 5));
  const [speed, setSpeed] = useState(scheduleFrom(proxy?.speed_schedule ?? null, 360));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const validate = (): Record<string, string> => {
    const e: Record<string, string> = {};
    const rawAddress = !editing ? address.trim() : '';
    if (rawAddress === '') {
      if (host.trim() === '') e.host = '请输入代理主机。';
      const p = Number(port);
      if (port.trim() === '' || !Number.isInteger(p) || p < 1 || p > 65535) e.port = '请输入 1 到 65535 之间的端口。';
      if (auth && username.trim() === '') e.username = '请输入用户名。';
    }
    if (!validInterval(availability)) e.availability_schedule = '请输入 1 分钟到 7 天之间的间隔。';
    if (!validInterval(speed)) e.speed_schedule = '请输入 1 分钟到 7 天之间的间隔。';
    return e;
  };

  const buildInput = (): ProxyInput => {
    const input: ProxyInput = {
      tags: tags.split(',').map((t) => t.trim()).filter((t) => t !== ''),
      availability_schedule: scheduleToInput(availability),
      speed_schedule: scheduleToInput(speed),
    };
    if (!editing && address.trim() !== '') {
      input.address = address.trim();
    } else {
      input.protocol = protocol;
      input.host = host.trim();
      input.port = Number(port);
      input.auth_enabled = auth;
    }
    if (name.trim() !== '') input.name = name.trim();
    if (auth && (!editing && address.trim() === '' || editing)) {
      input.username = username.trim();
      const hadStoredPassword = proxy?.auth_enabled === true;
      if (emptyPassword) input.password = '';
      else if (password !== '' || !hadStoredPassword) input.password = password;
      // Otherwise the field is left out, which keeps the stored password.
    }
    return input;
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    const found = validate();
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0) return;
    setSaving(true);
    try {
      const saved = editing ? await updateProxy(proxy.id, buildInput()) : await createProxy(buildInput());
      onSaved(saved);
    } catch (err) {
      if (err instanceof ApiError && err.status === 422 && err.code === 'validation_failed' && Object.keys(err.fields).length > 0) {
        setErrors(err.fields);
      } else if (err instanceof ApiError && err.code === 'duplicate') {
        setFormError('相同地址和凭据的代理已存在。');
      } else if (err instanceof ApiError && err.code === 'record_limit') {
        setFormError('最多可保存 100 个代理，请先删除一个再添加。');
      } else {
        setFormError(err instanceof ApiError ? err.message : '操作失败，请重试。');
      }
    } finally {
      setSaving(false);
    }
  };

  const fieldId = (key: string) => `${uid}-${key}`;
  const errorFor = (key: string) =>
    errors[key] ? (
      <p id={`${fieldId(key)}-error`} className="field__error">
        {errors[key]}
      </p>
    ) : null;
  const describedBy = (key: string) => (errors[key] ? `${fieldId(key)}-error` : undefined);

  return (
    <Dialog title={editing ? '编辑代理' : '添加代理'} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} noValidate className="form">
        {formError ? (
          <p role="alert" className="notice notice--error">
            {formError}
          </p>
        ) : null}

        {!editing ? (
          <div className="field">
            <label htmlFor={fieldId('address')}>SOCKS5 地址（可选）</label>
            <input
              id={fieldId('address')}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="host|port|username|password|expiry 或 socks5://username:password@host:port"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={errors.address ? true : undefined}
              aria-describedby={describedBy('address')}
            />
            {errorFor('address')}
            <p className="hint">填写后会自动解析主机、端口和认证信息。也支持 host:port:username:password[:expiry] 与 socks5h:// 格式。</p>
          </div>
        ) : null}

        <div className="field">
          <label htmlFor={fieldId('name')}>名称</label>
          <input id={fieldId('name')} value={name} onChange={(e) => setName(e.target.value)} placeholder="默认使用主机:端口" autoComplete="off" aria-describedby={describedBy('name')} />
          {errorFor('name')}
        </div>

        <div className="field-row">
          <div className="field">
            <label htmlFor={fieldId('protocol')}>协议</label>
            <select id={fieldId('protocol')} value={protocol} onChange={(e) => setProtocol(e.target.value as Protocol)}>
              <option value="http">HTTP</option>
              <option value="https">HTTPS</option>
              <option value="socks5">SOCKS5</option>
            </select>
            {errorFor('protocol')}
          </div>
          <div className="field field--grow">
            <label htmlFor={fieldId('host')}>主机</label>
            <input id={fieldId('host')} value={host} onChange={(e) => setHost(e.target.value)} placeholder="10.0.0.5 或 proxy.example.com" autoComplete="off" spellCheck={false} aria-invalid={errors.host ? true : undefined} aria-describedby={describedBy('host')} data-autofocus />
            {errorFor('host')}
          </div>
          <div className="field field--port">
            <label htmlFor={fieldId('port')}>端口</label>
            <input id={fieldId('port')} value={port} onChange={(e) => setPort(e.target.value)} inputMode="numeric" autoComplete="off" aria-invalid={errors.port ? true : undefined} aria-describedby={describedBy('port')} />
            {errorFor('port')}
          </div>
        </div>

        <div className="field">
          <label htmlFor={fieldId('tags')}>标签</label>
          <input id={fieldId('tags')} value={tags} onChange={(e) => setTags(e.target.value)} placeholder="用逗号分隔" autoComplete="off" aria-describedby={describedBy('tags')} />
          {errorFor('tags')}
        </div>

        <fieldset className="fieldset">
          <legend>认证</legend>
          <label className="check">
            <input type="checkbox" checked={auth} onChange={(e) => setAuth(e.target.checked)} />
            使用认证
          </label>
          {auth ? (
            <>
              <div className="field-row">
                <div className="field field--grow">
                  <label htmlFor={fieldId('username')}>用户名</label>
                  <input id={fieldId('username')} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" spellCheck={false} aria-invalid={errors.username ? true : undefined} aria-describedby={describedBy('username')} />
                  {errorFor('username')}
                </div>
                <div className="field field--grow">
                  <label htmlFor={fieldId('password')}>密码</label>
                  <input id={fieldId('password')} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" disabled={emptyPassword} aria-describedby={`${fieldId('password-hint')} ${describedBy('password') ?? ''}`.trim()} />
                  {errorFor('password')}
                </div>
              </div>
              <p id={fieldId('password-hint')} className="hint">
                {proxy?.auth_enabled && proxy.has_password
                  ? '已保存密码。留空可保留原密码，输入新密码可替换。'
                  : '密码会加密保存，之后不会再次显示。'}
              </p>
              <label className="check">
                <input type="checkbox" checked={emptyPassword} onChange={(e) => { setEmptyPassword(e.target.checked); if (e.target.checked) setPassword(''); }} />
                使用空密码
              </label>
            </>
          ) : null}
        </fieldset>

        <fieldset className="fieldset">
          <legend>此代理的计划</legend>
          <ScheduleField idPrefix={fieldId('avail')} label="可用性检查" groupLabel="可用性计划" state={availability} onChange={setAvailability} error={errors.availability_schedule} />
          <ScheduleField idPrefix={fieldId('speed')} label="速度测试" groupLabel="测速计划" state={speed} onChange={setSpeed} error={errors.speed_schedule} />
        </fieldset>

        <div className="dialog__actions">
          <button type="button" className="button" onClick={onClose}>
            取消
          </button>
          <button type="submit" className="button button--primary" disabled={saving}>
            {editing ? '保存修改' : '添加代理'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function ScheduleField(props: {
  idPrefix: string;
  label: string;
  groupLabel: string;
  state: ScheduleState;
  onChange: (s: ScheduleState) => void;
  error?: string | undefined;
}) {
  const { idPrefix, label, groupLabel, state, onChange, error } = props;
  const errId = `${idPrefix}-error`;
  return (
    <div className="field">
      <label htmlFor={`${idPrefix}-mode`}>{label}</label>
      <select
        id={`${idPrefix}-mode`}
        value={state.mode}
        onChange={(e) => onChange({ ...state, mode: e.target.value as Mode })}
      >
        <option value="inherit">使用全局设置</option>
        <option value="on">此代理始终开启</option>
        <option value="off">此代理关闭</option>
      </select>
      {state.mode !== 'inherit' ? (
        <div role="group" aria-label={groupLabel} className="field-row field-row--tight">
          <div className="field field--port">
            <label htmlFor={`${idPrefix}-value`}>每隔</label>
            <input id={`${idPrefix}-value`} value={state.value} onChange={(e) => onChange({ ...state, value: e.target.value })} inputMode="numeric" aria-describedby={error ? errId : undefined} />
          </div>
          <div className="field">
            <label htmlFor={`${idPrefix}-unit`}>单位</label>
            <select id={`${idPrefix}-unit`} value={state.unit} onChange={(e) => onChange({ ...state, unit: e.target.value as IntervalUnit })}>
              <option value="minutes">分钟</option>
              <option value="hours">小时</option>
            </select>
          </div>
        </div>
      ) : null}
      {error ? (
        <p id={errId} className="field__error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
