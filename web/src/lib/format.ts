// 页面格式化工具。日期使用浏览器本地时区，缺少数据统一显示短横线。

import type { State } from '../api/types';

const DASH = '—';

const oneDecimal = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const twoDecimals = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const integer = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

export function formatMbps(mbps: number | null | undefined): string {
  if (mbps === null || mbps === undefined) return DASH;
  return `${mbps < 10 ? twoDecimals.format(mbps) : oneDecimal.format(mbps)} Mbps`;
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return DASH;
  return `${integer.format(ms)} ms`;
}

export function formatBytes(bytes: number): string {
  const KiB = 1024;
  const MiB = KiB * 1024;
  if (bytes < KiB) return `${integer.format(bytes)} B`;
  if (bytes < MiB) return `${integer.format(bytes / KiB)} KiB`;
  return `${oneDecimal.format(bytes / MiB)} MiB`;
}

export function formatPercent(percent: number | null | undefined): string {
  if (percent === null || percent === undefined) return DASH;
  const rounded = Math.round(percent * 10) / 10;
  return `${Number.isInteger(rounded) ? integer.format(rounded) : oneDecimal.format(rounded)}%`;
}

const dateTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return DASH;
  return dateTime.format(new Date(iso));
}

export function formatRelative(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return '从未';
  const diff = new Date(iso).getTime() - now.getTime();
  const abs = Math.abs(diff);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (abs < minute) return '刚刚';
  let amount: string;
  if (abs < hour) amount = `${Math.round(abs / minute)} 分钟`;
  else if (abs < day) amount = `${Math.round(abs / hour)} 小时`;
  else amount = `${Math.round(abs / day)} 天`;
  return diff < 0 ? `${amount}前` : `${amount}后`;
}

export type IntervalUnit = 'minutes' | 'hours';

/** Chooses hours when the interval is a whole number of hours. */
export function splitInterval(minutes: number): { value: number; unit: IntervalUnit } {
  if (minutes >= 60 && minutes % 60 === 0) return { value: minutes / 60, unit: 'hours' };
  return { value: minutes, unit: 'minutes' };
}

export function toMinutes(value: number, unit: IntervalUnit): number {
  return unit === 'hours' ? value * 60 : value;
}

export function formatInterval(minutes: number): string {
  const { value, unit } = splitInterval(minutes);
  const noun = unit === 'hours' ? '小时' : '分钟';
  return `${integer.format(value)} ${noun}`;
}

const STATE_LABELS: Record<State, string> = {
  unknown: '未检查',
  up: '正常',
  down: '异常',
  indeterminate: '待确认',
};

export function stateLabel(state: State): string {
  return STATE_LABELS[state] ?? '未检查';
}

const IMPORT_ERRORS: Record<string, string> = {
  empty: '此行为空。',
  invalid_scheme: '协议不受支持，请使用 http、https 或 socks5。',
  invalid_format: '格式应为 scheme://host:port 或 host:port。账号密码请使用 scheme://user:password@host:port。',
  ambiguous_format: '格式有歧义，请使用 scheme://user:password@host:port 表示账号密码。',
  invalid_url: '地址包含不允许的字符，例如空格。',
  invalid_host: '主机名或 IP 地址无效。',
  invalid_port: '端口缺失，或不是 1 到 65535 之间的数字。',
  unexpected_path: '请删除端口后的路径。',
  unexpected_query: '请删除查询字符串（从“?”开始的部分）。',
  invalid_fragment_name: '请在“#”后添加有效的代理名称，长度为 1 到 100 个字符且不能含控制字符。',
  empty_username: '用户名为空，请删除凭据或填写用户名。',
  invalid_credentials_encoding: '凭据不是有效的百分号编码，请对特殊字符编码，例如将“@”写成 %40。',
};

export function describeImportError(code: string): string {
  if (code === '') return '';
  return IMPORT_ERRORS[code] ?? '此行格式无效。';
}
