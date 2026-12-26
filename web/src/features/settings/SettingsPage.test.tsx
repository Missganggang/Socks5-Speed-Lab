import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, setCsrfToken } from '../../api/client';
import * as endpoints from '../../api/endpoints';
import type { SettingsView } from '../../api/types';
import { AuthProvider } from '../../app/auth';
import { makeSettings } from '../../test/fixtures';
import { SettingsPage } from './SettingsPage';

vi.mock('../../api/endpoints');
const e = vi.mocked(endpoints);

function mount() {
  render(
    <MemoryRouter>
      <AuthProvider>
        <SettingsPage />
      </AuthProvider>
    </MemoryRouter>,
  );
  return userEvent.setup();
}

const card = (name: string) => screen.getByRole('region', { name });

describe('SettingsPage', () => {
  let current: SettingsView;

  beforeEach(() => {
    vi.resetAllMocks();
    setCsrfToken('t');
    current = makeSettings();
    e.session.mockResolvedValue({ authenticated: true, csrf_token: 't' });
    e.getSettings.mockImplementation(async () => current);
    e.putSettings.mockImplementation(async () => current);
  });

  it('shows the current monitoring settings with hours where the interval is whole hours', async () => {
    current = makeSettings({ monitoring: { ...makeSettings().monitoring, speed: { enabled: true, interval_minutes: 360 } } });
    mount();
    const c = within(await screen.findByRole('region', { name: '监控' }));
    expect(c.getByLabelText('测速间隔')).toHaveValue('6');
    expect(c.getAllByLabelText('单位')[1]).toHaveValue('hours');
    expect(c.getByLabelText('检查间隔')).toHaveValue('5');
    expect(c.getByLabelText('按计划测试速度')).toBeChecked();
    expect(c.getByLabelText('按计划检查可用性')).not.toBeChecked();
  });

  it('offers retry when the initial settings request fails', async () => {
    e.getSettings.mockRejectedValueOnce(new ApiError(500, 'server_error', 'Settings are unavailable.'));
    const user = mount();

    expect(await screen.findByRole('alert')).toHaveTextContent('Settings are unavailable.');
    await user.click(screen.getByRole('button', { name: '重试设置' }));
    expect(await screen.findByRole('region', { name: '监控' })).toBeInTheDocument();
  });

  it('retains settings edits after a polling failure and can recover', async () => {
    const user = mount();
    const c = within(await screen.findByRole('region', { name: '监控' }));
    await user.clear(c.getByLabelText('代理判定异常前的失败次数'));
    await user.type(c.getByLabelText('代理判定异常前的失败次数'), '4');
    e.getSettings.mockRejectedValueOnce(new ApiError(500, 'server_error', 'Settings are temporarily unavailable.'));
    document.dispatchEvent(new Event('visibilitychange'));

    expect(await screen.findByRole('alert')).toHaveTextContent('Settings are temporarily unavailable.');
    expect(c.getByLabelText('代理判定异常前的失败次数')).toHaveValue('4');
    await user.click(screen.getByRole('button', { name: '重试设置' }));
    expect(await screen.findByRole('button', { name: '保存监控设置' })).toBeEnabled();
    expect(c.getByLabelText('代理判定异常前的失败次数')).toHaveValue('4');
  });

  it('saves monitoring settings, converting hours to minutes', async () => {
    const user = mount();
    const c = within(await screen.findByRole('region', { name: '监控' }));
    await user.click(c.getByLabelText('按计划检查可用性'));
    await user.clear(c.getByLabelText('检查间隔'));
    await user.type(c.getByLabelText('检查间隔'), '2');
    await user.selectOptions(c.getAllByLabelText('单位')[0]!, 'hours');
    await user.clear(c.getByLabelText('代理判定异常前的失败次数'));
    await user.type(c.getByLabelText('代理判定异常前的失败次数'), '4');
    await user.click(c.getByRole('button', { name: '保存监控设置' }));
    await waitFor(() => expect(e.putSettings).toHaveBeenCalledTimes(1));
    const body = e.putSettings.mock.calls[0]![0];
    expect(body.monitoring?.availability).toEqual({ enabled: true, interval_minutes: 120 });
    expect(body.monitoring?.speed).toEqual({ enabled: false, interval_minutes: 360 });
    expect(body.monitoring?.down_threshold).toBe(4);
    expect(body).not.toHaveProperty('telegram');
    expect(body).not.toHaveProperty('geo');
    expect(await screen.findByText('监控设置已保存。')).toBeInTheDocument();
  });

  it('rejects non-numeric values before calling the server and shows server validation text', async () => {
    const user = mount();
    const c = within(await screen.findByRole('region', { name: '监控' }));
    await user.clear(c.getByLabelText('并行可用性检查数'));
    await user.type(c.getByLabelText('并行可用性检查数'), 'many');
    await user.click(c.getByRole('button', { name: '保存监控设置' }));
    expect(e.putSettings).not.toHaveBeenCalled();
    expect(await c.findByRole('alert')).toHaveTextContent('所有字段请输入整数。');

    await user.clear(c.getByLabelText('并行可用性检查数'));
    await user.type(c.getByLabelText('并行可用性检查数'), '99');
    e.putSettings.mockRejectedValueOnce(new ApiError(422, 'validation_failed', 'Some fields are not valid.', { availability_concurrency: 'Must be between 1 and 20.' }));
    await user.click(c.getByRole('button', { name: '保存监控设置' }));
    expect(await c.findByRole('alert')).toHaveTextContent('Must be between 1 and 20.');
  });

  it('never shows or prefills secrets and only sends what was typed', async () => {
    current = makeSettings({
      telegram: { ...makeSettings().telegram, has_token: true, chat_id: '-1001', configured: true },
    });
    const user = mount();
    const tg = within(await screen.findByRole('region', { name: 'Telegram 通知' }));
    expect(tg.getByLabelText('机器人令牌')).toHaveValue('');
    expect(tg.getByLabelText('机器人令牌')).toHaveAttribute('placeholder', expect.stringMatching(/已保存令牌/));
    expect(tg.getByLabelText('聊天 ID')).toHaveValue('-1001');

    // Saving only the chat ID leaves the token alone.
    await user.clear(tg.getByLabelText('聊天 ID'));
    await user.type(tg.getByLabelText('聊天 ID'), '@alerts_channel');
    await user.click(tg.getByRole('button', { name: '保存 Telegram 设置' }));
    await waitFor(() => expect(e.putSettings).toHaveBeenCalled());
    expect(e.putSettings.mock.calls[0]![0]).toEqual({ telegram: { chat_id: '@alerts_channel' } });

    // A typed token replaces the saved one.
    await user.type(tg.getByLabelText('机器人令牌'), '123456789:AAH_test-TOKEN-value-1234567890abcd');
    await user.click(tg.getByRole('button', { name: '保存 Telegram 设置' }));
    await waitFor(() => expect(e.putSettings).toHaveBeenCalledTimes(2));
    expect(e.putSettings.mock.calls[1]![0].telegram?.bot_token).toBe('123456789:AAH_test-TOKEN-value-1234567890abcd');
    await waitFor(() => expect(tg.getByLabelText('机器人令牌')).toHaveValue(''));
  });

  it('removes the token with an explicit empty value', async () => {
    current = makeSettings({
      telegram: { ...makeSettings().telegram, has_token: true, chat_id: '-1', configured: true },
    });
    const user = mount();
    await user.click(await screen.findByRole('button', { name: '删除机器人令牌' }));
    await waitFor(() => expect(e.putSettings).toHaveBeenCalledWith({ telegram: { bot_token: '' } }));
  });

  it('lets the user pick the location source and says nothing about keys or accounts being needed', async () => {
    current = makeSettings();
    const user = mount();
    const g = within(await screen.findByRole('region', { name: '位置查询' }));
    expect(g.getByLabelText('来源')).toHaveValue('auto');
    expect(g.getByText(/而不是你的地址/)).toBeInTheDocument();
    expect(g.getByText(/无需账号或密钥/)).toBeInTheDocument();
    expect(g.queryByLabelText(/api key/i)).not.toBeInTheDocument();
    expect(g.getByRole('link', { name: 'GeoJS' })).toHaveAttribute('href', 'https://www.geojs.io/');
    expect(g.getByRole('option', { name: 'GeoJS' })).toBeInTheDocument();
    expect(g.getByRole('option', { name: 'ipwho.is' })).toBeInTheDocument();

    await user.selectOptions(g.getByLabelText('来源'), 'ipwhois');
    current = makeSettings({ geo: { ...makeSettings().geo, source: 'ipwhois' } });
    await user.click(g.getByRole('button', { name: '保存位置来源' }));
    await waitFor(() => expect(e.putSettings).toHaveBeenCalledWith({ geo: { source: 'ipwhois' } }));
    expect(await g.findByText('位置查询来源已保存。')).toBeInTheDocument();

    await user.selectOptions(g.getByLabelText('来源'), 'off');
    await user.click(g.getByRole('button', { name: '保存位置来源' }));
    await waitFor(() => expect(e.putSettings).toHaveBeenLastCalledWith({ geo: { source: 'off' } }));
  });

  it('shows the server message when the source cannot be saved', async () => {
    current = makeSettings();
    e.putSettings.mockRejectedValueOnce(new ApiError(422, 'validation_failed', 'Some fields are not valid.', { geo_source: 'Choose auto, off or one of the listed sources.' }));
    const user = mount();
    const g = within(await screen.findByRole('region', { name: '位置查询' }));
    await user.click(g.getByRole('button', { name: '保存位置来源' }));
    expect(await g.findByRole('alert')).toHaveTextContent(/Choose auto, off/);
  });

  it('queues a test message without claiming it was delivered', async () => {
    current = makeSettings({ telegram: { ...makeSettings().telegram, has_token: true, chat_id: '-1', configured: true } });
    e.testTelegram.mockResolvedValue({ message_id: 4, status: 'queued' });
    const user = mount();
    await user.click(await screen.findByRole('button', { name: '发送测试消息' }));
    const tg = within(card('Telegram 通知'));
    expect(await tg.findByRole('status')).toHaveTextContent('测试消息已排队');
    expect(tg.getByRole('status')).not.toHaveTextContent(/delivered|sent successfully/i);
  });

  it('disables the test message until Telegram is configured', async () => {
    mount();
    expect(await screen.findByRole('button', { name: '发送测试消息' })).toBeDisabled();
  });

  it('shows delivery problems in the open', async () => {
    current = makeSettings({
      telegram: { has_token: true, chat_id: '-1', configured: true, delivery: { pending: 2, failed: 1, last_delivered_at: null, last_error: 'rate_limited' } },
    });
    mount();
    expect(await screen.findByText(/2 条等待发送，1 条发送失败/)).toBeInTheDocument();
    expect(screen.getByText(/尚未发送消息/)).toBeInTheDocument();
    expect(screen.getByText(/上次问题：rate limited/)).toBeInTheDocument();
  });

  it('offers to resume paused speed tests', async () => {
    current = makeSettings({ speed_provider: { name: 'cloudflare', paused: true, reason: 'forbidden', until: null } });
    e.resumeSpeed.mockImplementation(async () => {
      current = makeSettings();
    });
    const user = mount();
    expect(await screen.findByText(/速度测试已暂停/)).toBeInTheDocument();
    expect(screen.getByText(/测速服务拒绝了请求/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '恢复速度测试' }));
    expect(await screen.findByText('速度测试已恢复。')).toBeInTheDocument();
    expect(e.resumeSpeed).toHaveBeenCalled();
  });

  it('checks the new password locally and then signs the user out after the change', async () => {
    e.changePassword.mockResolvedValue(undefined);
    const user = mount();
    const a = within(await screen.findByRole('region', { name: '管理员密码' }));
    await user.type(a.getByLabelText('当前密码'), 'old password value');
    await user.type(a.getByLabelText('新密码'), 'short');
    await user.type(a.getByLabelText('再次输入新密码'), 'short');
    await user.click(a.getByRole('button', { name: '修改密码' }));
    expect(a.getByRole('alert')).toHaveTextContent('新密码至少需要 12 个字符');
    await user.clear(a.getByLabelText('新密码'));
    await user.type(a.getByLabelText('新密码'), 'a long enough password');
    await user.click(a.getByRole('button', { name: '修改密码' }));
    expect(a.getByRole('alert')).toHaveTextContent('两次输入的新密码不一致');
    expect(e.changePassword).not.toHaveBeenCalled();
    await user.clear(a.getByLabelText('再次输入新密码'));
    await user.type(a.getByLabelText('再次输入新密码'), 'a long enough password');
    await user.click(a.getByRole('button', { name: '修改密码' }));
    await waitFor(() => expect(e.changePassword).toHaveBeenCalledWith('old password value', 'a long enough password'));
  });

  it('explains a wrong current password', async () => {
    e.changePassword.mockRejectedValue(new ApiError(401, 'invalid_credentials', 'Current password is incorrect.'));
    const user = mount();
    const a = within(await screen.findByRole('region', { name: '管理员密码' }));
    await user.type(a.getByLabelText('当前密码'), 'nope');
    await user.type(a.getByLabelText('新密码'), 'a long enough password');
    await user.type(a.getByLabelText('再次输入新密码'), 'a long enough password');
    await user.click(a.getByRole('button', { name: '修改密码' }));
    expect(await a.findByRole('alert')).toHaveTextContent('当前密码不正确。');
  });

  it('credits the bundled flag icons', async () => {
    mount();
    expect(await screen.findByText(/flag-icons 软件包/)).toBeInTheDocument();
  });
});
