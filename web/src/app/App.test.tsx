import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import pkg from '../../package.json';
import { ApiError, getCsrfToken, setCsrfToken } from '../api/client';
import * as endpoints from '../api/endpoints';
import { makeProxy, makeSettings } from '../test/fixtures';
import { App } from './App';
import { AuthProvider } from './auth';

vi.mock('../api/endpoints');

const e = vi.mocked(endpoints);

function mount(path = '/proxies') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe('authentication', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    setCsrfToken(null);
    e.listProxies.mockResolvedValue({ proxies: [makeProxy({ name: 'Visible after login' })], limit: 100, geo_configured: false });
    e.getSettings.mockResolvedValue(makeSettings());
    e.listEvents.mockResolvedValue({ events: [], next_cursor: null });
  });

  it('requires a login: protected pages show the sign-in form when there is no session', async () => {
    e.session.mockResolvedValue({ authenticated: false });
    mount('/settings');
    expect(await screen.findByRole('heading', { name: 'Socks5 Speed Lab' })).toBeInTheDocument();
    expect(screen.getByLabelText('密码')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '设置' })).not.toBeInTheDocument();
    expect(e.getSettings).not.toHaveBeenCalled();
    expect(e.listProxies).not.toHaveBeenCalled();
  });

  it('shows the app straight away when the session is valid and keeps the CSRF token for changes', async () => {
    e.session.mockResolvedValue({ authenticated: true, csrf_token: 'csrf-1' });
    mount();
    expect(await screen.findByText('Visible after login')).toBeInTheDocument();
    expect(getCsrfToken()).toBe('csrf-1');
    expect(screen.getByRole('navigation', { name: '主导航' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '事件' })).toBeInTheDocument();
  });

  it('shows the application version beside the brand', async () => {
    e.session.mockResolvedValue({ authenticated: true, csrf_token: 'csrf-version' });
    mount();
    const brand = await screen.findByText(/Socks5 Speed Lab/, { selector: '.brand' });
    expect(brand).toHaveTextContent(`Socks5 Speed Lab v${pkg.version}`);
  });

  it('opens settings in a dialog without leaving the current page', async () => {
    e.session.mockResolvedValue({ authenticated: true, csrf_token: 'csrf-settings' });
    mount();
    const user = userEvent.setup();
    await screen.findByText('Visible after login');
    await user.click(screen.getByRole('button', { name: '设置' }));
    expect(await screen.findByRole('dialog', { name: '设置' })).toBeInTheDocument();
    expect(screen.getByText('Visible after login')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: '监控' })).toBeInTheDocument();
  });

  it('closes the settings dialog with Escape and returns focus to the settings button', async () => {
    e.session.mockResolvedValue({ authenticated: true, csrf_token: 'csrf-escape' });
    mount();
    const user = userEvent.setup();
    await screen.findByText('Visible after login');
    const settingsButton = screen.getByRole('button', { name: '设置' });
    await user.click(settingsButton);
    await screen.findByRole('dialog', { name: '设置' });
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: '设置' })).not.toBeInTheDocument();
    expect(settingsButton).toHaveFocus();
  });

  it('closes the settings dialog from its close button and backdrop', async () => {
    e.session.mockResolvedValue({ authenticated: true, csrf_token: 'csrf-close' });
    mount();
    const user = userEvent.setup();
    await screen.findByText('Visible after login');
    await user.click(screen.getByRole('button', { name: '设置' }));
    await user.click(await screen.findByRole('button', { name: '关闭对话框' }));
    expect(screen.queryByRole('dialog', { name: '设置' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '设置' }));
    const dialog = await screen.findByRole('dialog', { name: '设置' });
    await user.click(dialog.parentElement!);
    expect(screen.queryByRole('dialog', { name: '设置' })).not.toBeInTheDocument();
  });

  it('redirects the legacy settings route to the proxies page', async () => {
    e.session.mockResolvedValue({ authenticated: true, csrf_token: 'csrf-legacy-settings' });
    mount('/settings');
    expect(await screen.findByText('Visible after login')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '设置' })).not.toBeInTheDocument();
    expect(e.getSettings).not.toHaveBeenCalled();
  });

  it('signs in with the password and then loads the proxies', async () => {
    e.session.mockResolvedValue({ authenticated: false });
    e.login.mockResolvedValue({ csrf_token: 'csrf-2' });
    mount();
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('密码'), 'correct horse');
    await user.click(screen.getByRole('button', { name: '登录' }));
    expect(await screen.findByText('Visible after login')).toBeInTheDocument();
    expect(e.login).toHaveBeenCalledWith('correct horse');
    expect(getCsrfToken()).toBe('csrf-2');
  });

  it('explains a wrong password, throttling and a missing administrator in plain words', async () => {
    e.session.mockResolvedValue({ authenticated: false });
    mount();
    const user = userEvent.setup();
    const submit = async (text: string) => {
      await user.clear(screen.getByLabelText('密码'));
      await user.type(screen.getByLabelText('密码'), text);
      await user.click(screen.getByRole('button', { name: '登录' }));
    };
    await screen.findByLabelText('密码');

    e.login.mockRejectedValueOnce(new ApiError(401, 'invalid_credentials', 'Invalid password.'));
    await submit('wrong');
    expect(await screen.findByRole('alert')).toHaveTextContent('密码不正确。');
    expect(screen.getByLabelText('密码')).toHaveValue('');

    e.login.mockRejectedValueOnce(new ApiError(429, 'rate_limited', 'Too many login attempts. Try again later.'));
    await submit('again');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('尝试次数过多'));

    e.login.mockRejectedValueOnce(new ApiError(503, 'not_initialized', 'x'));
    await submit('again');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('尚未设置管理员密码'));
  });

  it('offers first-run setup when no administrator exists and signs in after creating the password', async () => {
    e.session.mockResolvedValue({ authenticated: false, needs_setup: true });
    e.setupAdmin.mockResolvedValue({ csrf_token: 'csrf-setup' });
    mount();
    const user = userEvent.setup();
    expect(await screen.findByRole('heading', { name: '欢迎使用 Socks5 Speed Lab' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '登录' })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('新密码'), 'short');
    await user.type(screen.getByLabelText('再次输入密码'), 'short');
    await user.click(screen.getByRole('button', { name: '创建密码' }));
    expect(screen.getByRole('alert')).toHaveTextContent('密码至少需要 12 个字符');

    await user.clear(screen.getByLabelText('新密码'));
    await user.clear(screen.getByLabelText('再次输入密码'));
    await user.type(screen.getByLabelText('新密码'), 'a long enough password');
    await user.type(screen.getByLabelText('再次输入密码'), 'a different password');
    await user.click(screen.getByRole('button', { name: '创建密码' }));
    expect(screen.getByRole('alert')).toHaveTextContent('两次输入的密码不一致');
    expect(e.setupAdmin).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText('再次输入密码'));
    await user.type(screen.getByLabelText('再次输入密码'), 'a long enough password');
    await user.click(screen.getByRole('button', { name: '创建密码' }));
    expect(await screen.findByText('Visible after login')).toBeInTheDocument();
    expect(e.setupAdmin).toHaveBeenCalledWith('a long enough password');
    expect(getCsrfToken()).toBe('csrf-setup');
  });

  it('tells the user to sign in when someone else finished the setup first', async () => {
    e.session.mockResolvedValue({ authenticated: false, needs_setup: true });
    e.setupAdmin.mockRejectedValue(new ApiError(409, 'already_initialized', 'x'));
    mount();
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('新密码'), 'a long enough password');
    await user.type(screen.getByLabelText('再次输入密码'), 'a long enough password');
    await user.click(screen.getByRole('button', { name: '创建密码' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('请刷新页面并登录');
  });

  it('asks for a password instead of sending an empty one', async () => {
    e.session.mockResolvedValue({ authenticated: false });
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: '登录' }));
    expect(e.login).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('请输入管理员密码。');
  });

  it('returns to the sign-in form when the server ends the session', async () => {
    e.session.mockResolvedValue({ authenticated: true, csrf_token: 'csrf-3' });
    e.logout.mockResolvedValue(undefined);
    mount();
    const user = userEvent.setup();
    await screen.findByText('Visible after login');
    await user.click(screen.getByRole('button', { name: '设置' }));
    await user.click(await screen.findByRole('button', { name: '退出登录' }));
    expect(await screen.findByLabelText('密码')).toBeInTheDocument();
    expect(e.logout).toHaveBeenCalled();
    expect(getCsrfToken()).toBeNull();
  });

  it('treats an unreachable session check as signed out rather than hanging', async () => {
    e.session.mockRejectedValue(new ApiError(0, 'network', 'Cannot reach the server.'));
    mount();
    expect(await screen.findByLabelText('密码')).toBeInTheDocument();
  });

  it('lets the user choose the theme and remembers it', async () => {
    e.session.mockResolvedValue({ authenticated: true, csrf_token: 'c' });
    mount();
    const user = userEvent.setup();
    await screen.findByText('Visible after login');
    const topbar = within(screen.getByRole('banner'));
    expect(topbar.queryByLabelText('主题')).not.toBeInTheDocument();
    expect(topbar.queryByRole('button', { name: '退出登录' })).not.toBeInTheDocument();
    await user.click(topbar.getByRole('button', { name: '设置' }));
    const dialog = await screen.findByRole('dialog', { name: '设置' });
    expect(within(dialog).getByRole('heading', { name: '外观' })).toBeInTheDocument();
    await user.selectOptions(within(dialog).getByLabelText('主题'), 'dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(window.localStorage.getItem('proxyward.theme')).toBe('dark');
    await user.selectOptions(within(dialog).getByLabelText('主题'), 'system');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('signs out from the Settings dialog and returns to the login form', async () => {
    e.session.mockResolvedValue({ authenticated: true, csrf_token: 'csrf-signout' });
    e.logout.mockResolvedValue(undefined);
    mount();
    const user = userEvent.setup();
    await screen.findByText('Visible after login');
    const topbar = within(screen.getByRole('banner'));
    expect(topbar.queryByRole('button', { name: '退出登录' })).not.toBeInTheDocument();
    await user.click(topbar.getByRole('button', { name: '设置' }));
    const dialog = await screen.findByRole('dialog', { name: '设置' });
    expect(within(dialog).getByRole('heading', { name: '账户' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: '退出登录' }));
    expect(await screen.findByLabelText('密码')).toBeInTheDocument();
    expect(e.logout).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog', { name: '设置' })).not.toBeInTheDocument();
  });
});
