import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import * as endpoints from '../../api/endpoints';
import type { Job } from '../../api/types';
import { makeProxy, makeUpProxy } from '../../test/fixtures';
import { ProxyPage } from './ProxyPage';

vi.mock('../../api/endpoints');
const e = vi.mocked(endpoints);

const job = (id: number, proxy_id: number): Job => ({
  id, proxy_id, kind: 'availability', status: 'pending', source: 'manual',
  due_at: '', created_at: '', started_at: null, finished_at: null,
});

function mount() {
  render(
    <MemoryRouter>
      <ProxyPage />
    </MemoryRouter>,
  );
  return userEvent.setup();
}

const proxies = () => [
  makeUpProxy({ id: 1, name: 'Alpha', host: 'alpha.lan' }),
  makeProxy({ id: 2, name: 'Bravo', host: 'bravo.lan', status: { state: 'down', checked_at: new Date().toISOString(), exit_ip: '', endpoint: 'ipify', duration_ms: 5, failure: { code: 'auth_failed', message: 'The proxy rejected the credentials.' } } }),
  makeProxy({ id: 3, name: 'Charlie', host: 'charlie.lan', tags: ['lab'] }),
];

describe('ProxyPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    e.listProxies.mockResolvedValue({ proxies: proxies(), limit: 100, geo_configured: true });
    e.enqueueChecks.mockResolvedValue({ new: [job(1, 1)], existing: [], missing_proxy_ids: [] });
  });

  it('lists proxies and summarizes their states in words', async () => {
    mount();
    expect(await screen.findByRole('link', { name: 'Alpha' })).toBeInTheDocument();
    expect(screen.getByText(/共 3\/100 个代理：1 正常，1 异常，0 待确认，1 未检查/)).toBeInTheDocument();
  });

  it('pauses and resumes a proxy while keeping manual checks available', async () => {
    const user = mount();
    await screen.findByRole('link', { name: 'Alpha' });
    await user.click(screen.getByRole('button', { name: '更多操作：Alpha' }));
    e.listProxies.mockResolvedValue({ proxies: [makeUpProxy({ name: 'Alpha', monitoring_paused: true })], limit: 100, geo_configured: true });
    await user.click(screen.getByRole('menuitem', { name: '暂停监控' }));
    expect(e.setMonitoringPaused).toHaveBeenCalledWith(1, true);
    const paused = await screen.findByText('已暂停');
    expect(paused.closest('tr')).toHaveClass('row--paused');
    expect(screen.getByRole('button', { name: '检查可用性：Alpha' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '测试速度：Alpha' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: '更多操作：Alpha' }));
    e.listProxies.mockResolvedValue({ proxies: [makeUpProxy({ name: 'Alpha' })], limit: 100, geo_configured: true });
    await user.click(screen.getByRole('menuitem', { name: '恢复监控' }));
    expect(e.setMonitoringPaused).toHaveBeenLastCalledWith(1, false);
    await waitFor(() => expect(screen.queryByText('已暂停')).not.toBeInTheDocument());
    expect(screen.getByRole('link', { name: 'Alpha' }).closest('tr')).not.toHaveClass('row--paused');
  });

  it('keeps the proxy active and explains a rejected pause request', async () => {
    e.setMonitoringPaused.mockRejectedValue(new ApiError(503, 'unavailable', 'Cannot pause monitoring.'));
    const user = mount();
    await screen.findByRole('link', { name: 'Alpha' });
    await user.click(screen.getByRole('button', { name: '更多操作：Alpha' }));
    await user.click(screen.getByRole('menuitem', { name: '暂停监控' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Cannot pause monitoring.');
    expect(screen.queryByText('已暂停')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Alpha' }).closest('tr')).not.toHaveClass('row--paused');
  });

  it('checks all proxies when nothing is selected', async () => {
    const user = mount();
    await screen.findByRole('link', { name: 'Alpha' });
    await user.click(screen.getByRole('button', { name: '检查全部代理' }));
    await waitFor(() => expect(e.enqueueChecks).toHaveBeenCalledWith('availability', { all: true }));
    expect(await screen.findByRole('status')).toHaveTextContent('已排队 1 项可用性检查。');
  });

  it('tests the speed of the selected proxies only', async () => {
    const user = mount();
    await screen.findByRole('link', { name: 'Alpha' });
    await user.click(screen.getByRole('checkbox', { name: '选择 Alpha' }));
    await user.click(screen.getByRole('checkbox', { name: '选择 Charlie' }));
    expect(screen.getByRole('button', { name: '检查选中（已选 2）' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '测速选中（已选 2）' }));
    await waitFor(() => expect(e.enqueueChecks).toHaveBeenCalledWith('speed', { proxyIds: expect.arrayContaining([1, 3]) }));
    expect(e.enqueueChecks.mock.calls[0]![1]).toEqual({ proxyIds: expect.not.arrayContaining([2]) });
  });

  it('says when checks were already queued', async () => {
    e.enqueueChecks.mockResolvedValue({ new: [job(9, 3)], existing: [job(1, 1), job(2, 2)], missing_proxy_ids: [] });
    const user = mount();
    await screen.findByRole('link', { name: 'Alpha' });
    await user.click(screen.getByRole('button', { name: '检查全部代理' }));
    expect(await screen.findByRole('status')).toHaveTextContent('已排队 1 项可用性检查。 已有 2 项正在排队或运行。');
  });

  it('shows why a check could not be queued', async () => {
    e.enqueueChecks.mockRejectedValue(new ApiError(503, 'unavailable', 'Checks are not available.'));
    const user = mount();
    await screen.findByRole('link', { name: 'Alpha' });
    await user.click(screen.getByRole('button', { name: '检查全部代理' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Checks are not available.');
  });

  it('searches and filters by state', async () => {
    const user = mount();
    await screen.findByRole('link', { name: 'Alpha' });
    await user.type(screen.getByRole('searchbox', { name: '搜索代理' }), 'lab');
    expect(screen.queryByRole('link', { name: 'Alpha' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Charlie' })).toBeInTheDocument();
    await user.clear(screen.getByRole('searchbox', { name: '搜索代理' }));
    await user.selectOptions(screen.getByLabelText('按状态筛选'), 'down');
    expect(screen.getByRole('link', { name: 'Bravo' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Alpha' })).not.toBeInTheDocument();
    await user.type(screen.getByRole('searchbox', { name: '搜索代理' }), 'zzz');
    expect(screen.getByText('没有代理符合当前筛选条件。')).toBeInTheDocument();
  });

  const names = () => screen.getAllByRole('link').filter((a) => a.className === 'proxy-name').map((a) => a.textContent);
  const header = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) });

  it('sorts by a column header, ascending first and descending on the second click', async () => {
    const user = mount();
    await screen.findByRole('link', { name: 'Alpha' });
    expect(names()).toEqual(['Alpha', 'Bravo', 'Charlie']);
    expect(header('代理').closest('th')).toHaveAttribute('aria-sort', 'ascending');
    await user.click(header('代理'));
    expect(names()).toEqual(['Charlie', 'Bravo', 'Alpha']);
    expect(header('代理').closest('th')).toHaveAttribute('aria-sort', 'descending');
    await user.click(header('状态'));
    expect(names()).toEqual(['Bravo', 'Charlie', 'Alpha']);
    expect(header('状态').closest('th')).toHaveAttribute('aria-sort', 'ascending');
    expect(header('代理').closest('th')).not.toHaveAttribute('aria-sort');
    await user.click(header('状态'));
    expect(names()).toEqual(['Alpha', 'Charlie', 'Bravo']);
  });

  it('offers the same sorting as a list and a direction button on narrow screens', async () => {
    const user = mount();
    await screen.findByRole('link', { name: 'Alpha' });
    await user.selectOptions(screen.getByLabelText('排序'), 'status');
    expect(names()).toEqual(['Bravo', 'Charlie', 'Alpha']);
    await user.click(screen.getByRole('button', { name: /升序/ }));
    expect(names()).toEqual(['Alpha', 'Charlie', 'Bravo']);
  });

  const menu = async (user: ReturnType<typeof mount>, proxy: string, item: '编辑' | '删除') => {
    await user.click(screen.getByRole('button', { name: `更多操作：${proxy}` }));
    await user.click(screen.getByRole('menuitem', { name: item }));
  };

  it('asks before deleting and then deletes', async () => {
    e.deleteProxy.mockResolvedValue(undefined);
    const user = mount();
    await screen.findByRole('link', { name: 'Alpha' });
    await menu(user, 'Bravo', '删除');
    const dialog = screen.getByRole('dialog', { name: '删除代理' });
    expect(dialog).toHaveTextContent('确定删除“Bravo”吗');
    expect(e.deleteProxy).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: '删除代理' }));
    await waitFor(() => expect(e.deleteProxy).toHaveBeenCalledWith(2));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('does not delete when the confirmation is cancelled', async () => {
    const user = mount();
    await screen.findByRole('link', { name: 'Alpha' });
    await menu(user, 'Bravo', '删除');
    await user.click(screen.getByRole('button', { name: '取消' }));
    expect(e.deleteProxy).not.toHaveBeenCalled();
  });

  it('deletes several selected proxies after one confirmation', async () => {
    e.deleteProxy.mockResolvedValue(undefined);
    const user = mount();
    await screen.findByRole('link', { name: 'Alpha' });
    await user.click(screen.getByRole('checkbox', { name: '选择全部代理' }));
    await user.click(screen.getByRole('button', { name: '删除选中项（3）' }));
    await user.click(screen.getByRole('button', { name: '删除 3 个代理' }));
    await waitFor(() => expect(e.deleteProxy).toHaveBeenCalledTimes(3));
  });

  it('keeps showing the last data when a refresh fails, and says so', async () => {
    e.listProxies.mockResolvedValueOnce({ proxies: proxies(), limit: 100, geo_configured: true });
    e.listProxies.mockRejectedValue(new ApiError(0, 'network', 'Cannot reach the server. Check your connection and try again.'));
    const user = mount();
    await screen.findByRole('link', { name: 'Alpha' });
    // Any action refreshes the list; the failure must not blank the table.
    await user.click(screen.getByRole('button', { name: '检查全部代理' }));
    expect(await screen.findByText(/显示上次加载的数据/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Alpha' })).toBeInTheDocument();
  });

  it('blocks adding when the limit is reached', async () => {
    e.listProxies.mockResolvedValue({ proxies: proxies(), limit: 3, geo_configured: true });
    mount();
    await screen.findByRole('link', { name: 'Alpha' });
    expect(screen.getByRole('button', { name: '添加代理' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '导入列表' })).toBeDisabled();
    expect(screen.getByText(/已达到 3 个代理的上限/)).toBeInTheDocument();
  });

  it('opens the add, edit and import dialogs', async () => {
    const user = mount();
    await screen.findByRole('link', { name: 'Alpha' });
    await user.click(screen.getByRole('button', { name: '添加代理' }));
    expect(screen.getByRole('dialog', { name: '添加代理' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await menu(user, 'Alpha', '编辑');
    expect(screen.getByRole('dialog', { name: '编辑代理' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: '导入列表' }));
    expect(screen.getByRole('dialog', { name: '导入列表' })).toBeInTheDocument();
  });
});
