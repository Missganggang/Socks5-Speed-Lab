import { useId, useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import { useAuth } from '../../app/auth';

function describe(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'invalid_credentials') return '密码不正确。';
    if (err.code === 'rate_limited') return '尝试次数过多，请等待一分钟后重试。';
    if (err.code === 'not_initialized') {
      return '尚未设置管理员密码，请刷新页面创建密码。';
    }
    return err.message;
  }
  return '登录失败，请重试。';
}

export function LoginPage() {
  const { signIn } = useAuth();
  const id = useId();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password === '') {
      setError('请输入管理员密码。');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await signIn(password);
    } catch (err) {
      setError(describe(err));
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login">
      <form className="login__card" onSubmit={(e) => void submit(e)} noValidate>
        <h1>Socks5 Speed Lab</h1>
        <p className="muted">登录后测试和监控 SOCKS5 代理。</p>
        {error ? (
          <p role="alert" className="notice notice--error">
            {error}
          </p>
        ) : null}
        <div className="field">
          <label htmlFor={`${id}-password`}>密码</label>
          <input
            id={`${id}-password`}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            autoFocus
          />
        </div>
        <button type="submit" className="button button--primary button--block" disabled={busy}>
          登录
        </button>
      </form>
    </main>
  );
}
