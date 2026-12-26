import type { Failure } from '../api/types';
import { formatMbps } from '../lib/format';

interface Props {
  mbps: number | null;
  lowConfidence?: boolean;
  failure?: Failure | null;
}

/**
 * A measured rate. A missing rate is a dash with the reason available, never
 * "0 Mbps": zero would claim a measurement that did not happen.
 */
export function SpeedValue({ mbps, lowConfidence = false, failure = null }: Props) {
  if (mbps === null) {
    return (
      <span className="speed speed--missing" title={failure?.message}>
        {formatMbps(null)}
        {failure ? <span className="visually-hidden"> 失败：{failure.message}</span> : null}
      </span>
    );
  }
  return (
    <span className="speed">
      {formatMbps(mbps)}
      {lowConfidence ? (
        <span className="speed__note" title="样本时长少于 250 毫秒，速率仅供参考。">
          {' '}
          可信度较低
        </span>
      ) : null}
    </span>
  );
}
