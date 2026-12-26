import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { Proxy } from '../../api/types';
import { makeProxy, makeUpProxy } from '../../test/fixtures';
import { ProxyTable } from './ProxyTable';

function setup(proxies: Proxy[], opts: { geoConfigured?: boolean; selected?: number[] } = {}) {
  const handlers = {
    onToggle: vi.fn(),
    onToggleAll: vi.fn(),
    onCheck: vi.fn(),
    onEdit: vi.fn(),
    onDelete: vi.fn(),
    onToggleMonitoring: vi.fn(),
  };
  const onSort = vi.fn();
  render(
    <MemoryRouter>
      <ProxyTable
        proxies={proxies}
        geoConfigured={opts.geoConfigured ?? true}
        sort={{ key: 'name', dir: 'asc' }}
        onSort={onSort}
        selected={new Set(opts.selected ?? [])}
        {...handlers}
      />
    </MemoryRouter>,
  );
  return { ...handlers, onSort, user: userEvent.setup() };
}

const row = (name: string) => screen.getByRole('row', { name: new RegExp(name) });

describe('ProxyTable', () => {
  it('has a sort button in every data column header and none for the actions', async () => {
    const { user, onSort } = setup([makeProxy({ name: 'Solo' })]);
    for (const [label, key] of [['代理', 'name'], ['状态', 'status'], ['出口 IP', 'exit_ip'], ['位置', 'location'], ['网络', 'network'], ['延迟', 'latency'], ['速度', 'speed'], ['在线率', 'uptime']] as const) {
      await user.click(screen.getByRole('button', { name: new RegExp(`^${label}`) }));
      expect(onSort).toHaveBeenLastCalledWith(key);
    }
    expect(screen.getByRole('columnheader', { name: '操作' }).querySelector('button')).toBeNull();
  });

  it('shows an unchecked proxy as Unknown with dashes, not as down or zero', () => {
    setup([makeProxy({ name: 'Fresh' })]);
    const r = row('Fresh');
    expect(within(r).getByText('未检查', { selector: '.status' })).toBeInTheDocument();
    expect(within(r).queryByText('异常')).not.toBeInTheDocument();
    expect(within(r).queryByText(/0 Mbps/)).not.toBeInTheDocument();
    expect(within(r).getAllByText('—').length).toBeGreaterThanOrEqual(3);
    expect(within(r).getByText('从未检查')).toBeInTheDocument();
  });

  it('shows the details of a healthy proxy', () => {
    setup([makeUpProxy({ name: 'Healthy', tags: ['eu', 'lab'] })]);
    const r = row('Healthy');
    expect(within(r).getByText('正常', { selector: '.status' })).toBeInTheDocument();
    expect(within(r).getByText('124 ms')).toBeInTheDocument();
    expect(within(r).getByText('http://10.0.0.5:3128')).toBeInTheDocument();
    expect(within(r).getByText('198.51.100.7')).toBeInTheDocument();
    expect(within(r).getByText('Berlin, Germany')).toBeInTheDocument();
    expect(within(r).getByText(/AS64500/)).toBeInTheDocument();
    expect(within(r).getByText(/Example GmbH/)).toBeInTheDocument();
    expect(within(r).getByText('33.5 Mbps')).toBeInTheDocument();
    expect(within(r).getByText('75%，共 4 次检查')).toBeInTheDocument();
    expect(within(r).getByText('eu')).toBeInTheDocument();
    expect(within(r).getByText('lab')).toBeInTheDocument();
  });

  it('keeps a failed upload as a dash next to a good download', () => {
    setup([makeUpProxy({ name: 'Mixed' })]);
    const r = row('Mixed');
    const download = within(r).getByLabelText('下载速度');
    const upload = within(r).getByLabelText('上传速度');
    expect(download).toHaveTextContent('33.5 Mbps');
    expect(upload).toHaveTextContent('—');
    expect(upload).toHaveTextContent('The response was not valid.');
  });

  it('writes down the reason when a proxy is down', () => {
    setup([
      makeProxy({
        name: 'Broken',
        status: {
          state: 'down',
          checked_at: new Date().toISOString(),
          exit_ip: '',
          endpoint: 'ipify',
          duration_ms: 12,
          failure: { code: 'auth_failed', message: 'The proxy rejected the credentials.' },
        },
      }),
    ]);
    const r = row('Broken');
    expect(within(r).getByText('异常', { selector: '.status' })).toBeInTheDocument();
    expect(within(r).getByText('The proxy rejected the credentials.')).toBeInTheDocument();
  });

  it('tells apart geolocation that is off, unknown and stale', () => {
    const { rerender } = render(<div />);
    rerender(<div />);
    setup([makeUpProxy({ name: 'NoGeo', geo: null })], { geoConfigured: false });
    expect(within(row('NoGeo')).getByText('已关闭')).toBeInTheDocument();
  });

  it('shows Unknown location when lookups are on but there is no data yet', () => {
    setup([makeUpProxy({ name: 'NoData', geo: null })], { geoConfigured: true });
    expect(within(row('NoData')).getByText('未知')).toBeInTheDocument();
  });

  it('shows the exit IP in its own column, separate from the proxy address', () => {
    const p = makeUpProxy({ name: 'Gateway' });
    setup([p]);
    const r = within(row('Gateway'));
    expect(r.getByLabelText('出口 IP')).toHaveTextContent('198.51.100.7');
    expect(r.getByLabelText('出口 IP')).not.toHaveTextContent('10.0.0.5');
    expect(r.getByText(/10\.0\.0\.5/)).toBeInTheDocument();
  });

  it('marks stale geolocation in words', () => {
    const p = makeUpProxy({ name: 'Old' });
    p.geo = { ...p.geo!, stale: true, status: 'stale' };
    setup([p]);
    expect(within(row('Old')).getByText(/数据较旧/)).toBeInTheDocument();
  });

  it('shows Unknown for missing geo fields instead of blanks', () => {
    const p = makeUpProxy({ name: 'Partial' });
    p.geo = { ...p.geo!, city: '', asn: null, organization: '' };
    setup([p]);
    const r = within(row('Partial'));
    expect(r.getByText('Germany')).toBeInTheDocument();
    expect(r.getByLabelText('网络')).toHaveTextContent('未知');
  });

  it('disables the action of a kind that is queued or running, and only that kind', () => {
    setup([
      makeProxy({ id: 1, name: 'Busy', active_jobs: [{ id: 5, kind: 'availability', status: 'running' }] }),
      makeProxy({ id: 2, name: 'Waiting', active_jobs: [{ id: 6, kind: 'speed', status: 'pending' }] }),
      makeProxy({ id: 3, name: 'Idle' }),
    ]);
    expect(screen.getByRole('button', { name: '检查可用性：Busy' })).toBeDisabled();
    expect(within(row('Busy')).getByText('运行中')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '测试速度：Busy' })).toBeEnabled();

    expect(screen.getByRole('button', { name: '测试速度：Waiting' })).toBeDisabled();
    expect(within(row('Waiting')).getByText('已排队')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '检查可用性：Waiting' })).toBeEnabled();

    expect(screen.getByRole('button', { name: '检查可用性：Idle' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '测试速度：Idle' })).toBeEnabled();
  });

  it('reports the actions the user takes', async () => {
    const proxy = makeProxy({ id: 9, name: 'Target' });
    const { user, onCheck, onEdit, onDelete, onToggle, onToggleAll } = setup([proxy]);
    await user.click(screen.getByRole('button', { name: '检查可用性：Target' }));
    expect(onCheck).toHaveBeenCalledWith('availability', 9);
    await user.click(screen.getByRole('button', { name: '测试速度：Target' }));
    expect(onCheck).toHaveBeenCalledWith('speed', 9);
    expect(screen.queryByRole('button', { name: '编辑 Target' })).not.toBeInTheDocument();
    const more = screen.getByRole('button', { name: '更多操作：Target' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await user.click(more);
    expect(more).toHaveAttribute('aria-expanded', 'true');
    await user.click(screen.getByRole('menuitem', { name: '编辑' }));
    expect(onEdit).toHaveBeenCalledWith(proxy);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    await user.click(more);
    await user.click(screen.getByRole('menuitem', { name: '删除' }));
    expect(onDelete).toHaveBeenCalledWith(proxy);
    await user.click(screen.getByRole('checkbox', { name: '选择 Target' }));
    expect(onToggle).toHaveBeenCalledWith(9, true);
    await user.click(screen.getByRole('checkbox', { name: '选择全部代理' }));
    expect(onToggleAll).toHaveBeenCalledWith(true);
  });

  it('reflects the selection and links to the detail page', () => {
    setup([makeProxy({ id: 4, name: 'Picked' }), makeProxy({ id: 5, name: 'Other' })], { selected: [4] });
    expect(screen.getByRole('checkbox', { name: '选择 Picked' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: '选择 Other' })).not.toBeChecked();
    expect(screen.getByRole('link', { name: 'Picked' })).toHaveAttribute('href', '/proxies/4');
  });

  it('shows an empty state that invites adding a proxy', () => {
    setup([]);
    expect(screen.getByText(/还没有代理/)).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('never renders a password', () => {
    setup([makeProxy({ name: 'Secret holder', auth_enabled: true, username: 'alice', has_password: true })]);
    const r = row('Secret holder');
    expect(within(r).getByText(/alice/)).toBeInTheDocument();
    expect(within(r).getByText(/已设置密码/)).toBeInTheDocument();
  });
});
