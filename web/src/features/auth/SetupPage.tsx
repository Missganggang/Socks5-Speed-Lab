import { useId, useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import { useAuth } from '../../app/auth';

const MIN_LENGTH = 12;

function describe(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'already_initialized') {
      return '管理员密码刚刚被其他人创建，请刷新页面并登录。';
    }
    if (err.code === 'rate_limited') return '尝试次数过多，请等待一分钟后重试。';
    return err.message;
  }
  return '无法创建密码，请重试。';
}

export function SetupPage() {
  const { createAdmin } = useAuth();
  const id = useId();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if ([...password].length < MIN_LENGTH) {
      setError(`密码至少需要 ${MIN_LENGTH} 个字符。`);
      return;
    }
    if (password !== confirm) {
      setError('两次输入的密码不一致。');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await createAdmin(password);
    } catch (err) {
      setError(describe(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login">
      <form className="login__card" onSubmit={(e) => void submit(e)} noValidate>
        <h1>欢迎使用 Socks5 Speed Lab</h1>
        <p className="muted">创建管理员密码，之后使用该密码登录。</p>
        {error ? (
          <p role="alert" className="notice notice--error">
            {error}
          </p>
        ) : null}
        <div className="field">
          <label htmlFor={`${id}-password`}>新密码</label>
          <input
            id={`${id}-password`}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            autoFocus
          />
          <p className="hint">至少 {MIN_LENGTH} 个字符。</p>
        </div>
        <div className="field">
          <label htmlFor={`${id}-confirm`}>再次输入密码</label>
          <input
            id={`${id}-confirm`}
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            autoComplete="new-password"
          />
        </div>
        <button type="submit" className="button button--primary button--block" disabled={busy}>
          创建密码
        </button>
      </form>
    </main>
  );
}
